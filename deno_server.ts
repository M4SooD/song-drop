import { serveDir, serveFile } from "jsr:@std/http@1/file-server";

import * as adminHandler from "./functions/api/admin.js";
import * as coverHandler from "./functions/api/cover.js";
import * as healthHandler from "./functions/api/health.js";
import * as lyricsHandler from "./functions/api/lyrics.js";
import * as newTracksHandler from "./functions/api/new-tracks.js";
import * as sendTrackHandler from "./functions/api/send-track.js";
import * as streamHandler from "./functions/api/stream.js";
import * as webhookHandler from "./functions/api/webhook.js";

// 1. Polyfill Cloudflare's `caches.default` using Deno's native Web Cache API
if (typeof globalThis.caches !== "undefined" && !("default" in globalThis.caches)) {
  try {
    const edgeCache = await globalThis.caches.open("songdrop-edge-v1");
    Object.defineProperty(globalThis.caches, "default", {
      value: edgeCache,
      configurable: true,
      enumerable: true
    });
  } catch (err) {
    console.warn("Edge Cache init skipped:", err);
  }
}

// 2. Wrap Deno KV + In-Memory Hot LRU Cache as `POABM_KV`
let kvStore: Deno.Kv | null = null;
try {
  kvStore = await Deno.openKv();
} catch (err) {
  console.warn("Deno KV unavailable, using memory-only fallback:", err);
}

const hotMemKv = new Map<string, string>();
function setHotMem(key: string, val: string) {
  if (hotMemKv.size >= 1500) {
    const oldestKey = hotMemKv.keys().next().value;
    if (oldestKey !== undefined) hotMemKv.delete(oldestKey);
  }
  hotMemKv.set(key, val);
}

const kvAdapter = {
  async get(key: string): Promise<string | null> {
    if (hotMemKv.has(key)) return hotMemKv.get(key)!;
    if (!kvStore) return null;
    try {
      const res = await kvStore.get<string>(["poabm_kv", key]);
      if (typeof res.value === "string") {
        setHotMem(key, res.value);
        return res.value;
      }
    } catch (_) {}
    return null;
  },
  async put(key: string, value: string): Promise<void> {
    setHotMem(key, value);
    if (!kvStore) return;
    try {
      await kvStore.set(["poabm_kv", key], value);
    } catch (_) {}
  },
  async delete(key: string): Promise<void> {
    hotMemKv.delete(key);
    if (!kvStore) return;
    try {
      await kvStore.delete(["poabm_kv", key]);
    } catch (_) {}
  }
};

type RouteModule = {
  onRequest?: (ctx: any) => Promise<Response> | Response;
  onRequestGet?: (ctx: any) => Promise<Response> | Response;
  onRequestPost?: (ctx: any) => Promise<Response> | Response;
  onRequestOptions?: (ctx: any) => Promise<Response> | Response;
};

const API_ROUTES: Record<string, RouteModule> = {
  "/api/admin": adminHandler,
  "/api/cover": coverHandler,
  "/api/health": healthHandler,
  "/api/lyrics": lyricsHandler,
  "/api/new-tracks": newTracksHandler,
  "/api/send-track": sendTrackHandler,
  "/api/stream": streamHandler,
  "/api/webhook": webhookHandler
};

function buildEnv() {
  return {
    ...Deno.env.toObject(),
    POABM_KV: kvAdapter
  };
}

function applyStaticCacheHeaders(pathname: string, res: Response): Response {
  const headers = new Headers(res.headers);
  headers.set("X-Content-Type-Options", "nosniff");

  if (pathname === "/" || pathname === "/index.html" || pathname === "/sw.js" || pathname === "/manifest.json") {
    headers.set("Cache-Control", "public, max-age=0, must-revalidate");
    if (pathname === "/manifest.json") {
      headers.set("Content-Type", "application/manifest+json; charset=utf-8");
    }
  } else if (pathname === "/data/catalog.json") {
    headers.set("Cache-Control", "public, max-age=300, s-maxage=3600, stale-while-revalidate=86400");
  } else if (pathname.startsWith("/assets/fonts/")) {
    headers.set("Cache-Control", "public, max-age=2592000, immutable");
  } else if (pathname.startsWith("/assets/") || pathname.endsWith(".png") || pathname.endsWith(".svg")) {
    headers.set("Cache-Control", "public, max-age=86400, s-maxage=604800, stale-while-revalidate=2592000");
  }

  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers
  });
}

const port = Number(Deno.env.get("PORT") || 8000);

Deno.serve({ port }, async (request: Request): Promise<Response> => {
  const url = new URL(request.url);
  const pathname = url.pathname;

  // API routing
  const mod = API_ROUTES[pathname];
  if (mod) {
    const bgTasks: Promise<unknown>[] = [];
    const waitUntil = (p: Promise<unknown>) => {
      bgTasks.push(Promise.resolve(p).catch(() => {}));
    };
    const context = {
      request,
      env: buildEnv(),
      waitUntil
    };

    const method = request.method.toUpperCase();
    let handler = mod.onRequest;
    if (method === "OPTIONS" && mod.onRequestOptions) handler = mod.onRequestOptions;
    else if (method === "GET" && mod.onRequestGet) handler = mod.onRequestGet;
    else if (method === "HEAD" && mod.onRequestGet) handler = mod.onRequestGet;
    else if (method === "POST" && mod.onRequestPost) handler = mod.onRequestPost;

    if (!handler) {
      return new Response("Method Not Allowed", { status: 405 });
    }

    try {
      const resp = await handler(context);
      return resp;
    } catch (err) {
      console.error(`API error on ${pathname}:`, err);
      return new Response(JSON.stringify({ ok: false, error: "Internal Server Error" }), {
        status: 500,
        headers: { "Content-Type": "application/json" }
      });
    }
  }

  // Static files from ./public
  const res = await serveDir(request, {
    fsRoot: "public",
    quiet: true
  });

  if (res.status === 404 && !pathname.startsWith("/api/") && !pathname.includes(".")) {
    const indexRes = await serveFile(request, "public/index.html");
    return applyStaticCacheHeaders("/", indexRes);
  }

  return applyStaticCacheHeaders(pathname, res);
});
