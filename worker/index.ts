import * as adminHandler from '../functions/api/admin.js';
import * as telegramAuthHandler from '../functions/api/auth/telegram.js';
import * as coverHandler from '../functions/api/cover.js';
import * as healthHandler from '../functions/api/health.js';
import * as lyricsHandler from '../functions/api/lyrics.js';
import * as newTracksHandler from '../functions/api/new-tracks.js';
import * as sendTrackHandler from '../functions/api/send-track.js';
import * as streamHandler from '../functions/api/stream.js';
import * as userSyncHandler from '../functions/api/user/sync.js';
import * as webhookHandler from '../functions/api/webhook.js';
import * as dropOgHandler from '../functions/d/og.js';
import * as dropTrackHandler from '../functions/d/t/[id].js';

interface PagesFunctionContext {
  request: Request;
  env: Env;
  params: Record<string, string>;
  waitUntil: (promise: Promise<unknown>) => void;
}

interface PagesFunctionModule {
  onRequest?: (context: PagesFunctionContext) => Response | Promise<Response>;
  onRequestGet?: (context: PagesFunctionContext) => Response | Promise<Response>;
  onRequestPost?: (context: PagesFunctionContext) => Response | Promise<Response>;
  onRequestPut?: (context: PagesFunctionContext) => Response | Promise<Response>;
  onRequestDelete?: (context: PagesFunctionContext) => Response | Promise<Response>;
  onRequestOptions?: (context: PagesFunctionContext) => Response | Promise<Response>;
  onRequestHead?: (context: PagesFunctionContext) => Response | Promise<Response>;
}

interface Env {
  ASSETS: { fetch: (input: Request | URL | string) => Promise<Response> };
  SONGDROP_KV?: unknown;
  [key: string]: unknown;
}

const API_ROUTES: Record<string, PagesFunctionModule> = {
  '/api/admin': adminHandler,
  '/api/auth/telegram': telegramAuthHandler,
  '/api/cover': coverHandler,
  '/api/health': healthHandler,
  '/api/lyrics': lyricsHandler,
  '/api/new-tracks': newTracksHandler,
  '/api/send-track': sendTrackHandler,
  '/api/stream': streamHandler,
  '/api/user/sync': userSyncHandler,
  '/api/webhook': webhookHandler,
};

const RATE_LIMIT_MAP = new Map<string, { count: number; resetAt: number }>();

const RATE_LIMIT_RULES: Record<string, { max: number; windowMs: number }> = {
  '/api/admin': { max: 30, windowMs: 60_000 },
  '/api/auth/telegram': { max: 25, windowMs: 60_000 },
  '/api/send-track': { max: 20, windowMs: 60_000 },
  '/api/user/sync': { max: 60, windowMs: 60_000 },
  '/api/cover': { max: 600, windowMs: 60_000 },
  '/api/new-tracks': { max: 60, windowMs: 60_000 },
  '/api/health': { max: 60, windowMs: 60_000 },
  '/api/lyrics': { max: 60, windowMs: 60_000 },
  '/api/stream': { max: 120, windowMs: 60_000 },
  '/api/webhook': { max: 120, windowMs: 60_000 },
};
const DROP_RATE_LIMIT = { max: 90, windowMs: 60_000 };

function checkRateLimit(ip: string, bucket: string, max: number, windowMs: number): boolean {
  const now = Date.now();
  if (RATE_LIMIT_MAP.size > 4000) {
    for (const [k, v] of RATE_LIMIT_MAP) {
      if (v.resetAt <= now) RATE_LIMIT_MAP.delete(k);
    }
    if (RATE_LIMIT_MAP.size > 4000) {
      let toEvict = RATE_LIMIT_MAP.size - 3500;
      for (const k of RATE_LIMIT_MAP.keys()) {
        RATE_LIMIT_MAP.delete(k);
        toEvict -= 1;
        if (toEvict <= 0) break;
      }
    }
  }
  const key = `${bucket}:${ip}`;
  const entry = RATE_LIMIT_MAP.get(key);
  if (!entry || entry.resetAt <= now) {
    RATE_LIMIT_MAP.set(key, { count: 1, resetAt: now + windowMs });
    return true;
  }
  entry.count += 1;
  return entry.count <= max;
}

function withSecurityHeaders(res: Response): Response {
  const headers = new Headers(res.headers);
  headers.set('X-Content-Type-Options', 'nosniff');
  headers.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  headers.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  headers.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=()');
  headers.set(
    'Content-Security-Policy',
    "frame-ancestors 'self' https://web.telegram.org https://*.telegram.org; object-src 'none'; base-uri 'self'",
  );
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

async function dispatchHandler(
  mod: PagesFunctionModule,
  context: PagesFunctionContext,
): Promise<Response> {
  const method = context.request.method.toUpperCase();
  if (method === 'GET' && mod.onRequestGet) return mod.onRequestGet(context);
  const headHandler = mod.onRequestHead ?? mod.onRequestGet;
  if (method === 'HEAD' && headHandler) return headHandler(context);
  if (method === 'POST' && mod.onRequestPost) return mod.onRequestPost(context);
  if (method === 'PUT' && mod.onRequestPut) return mod.onRequestPut(context);
  if (method === 'DELETE' && mod.onRequestDelete) return mod.onRequestDelete(context);
  if (method === 'OPTIONS' && mod.onRequestOptions) return mod.onRequestOptions(context);
  if (mod.onRequest) return mod.onRequest(context);
  return new Response('Method Not Allowed', { status: 405 });
}

export default {
  async fetch(
    request: Request,
    env: Env,
    ctx: { waitUntil: (promise: Promise<unknown>) => void },
  ): Promise<Response> {
    const url = new URL(request.url);
    const pathname = url.pathname.length > 1 ? url.pathname.replace(/\/+$/, '') : url.pathname;
    const waitUntil = (promise: Promise<unknown>) => ctx.waitUntil(promise);

    try {
      const isLocalhost = url.hostname === '127.0.0.1' || url.hostname === 'localhost';
      const rateBucket = pathname.startsWith('/d/') ? '/d/*' : pathname;
      const rule = pathname.startsWith('/d/') ? DROP_RATE_LIMIT : RATE_LIMIT_RULES[pathname];
      if (rule && !isLocalhost && request.method.toUpperCase() !== 'OPTIONS') {
        const ip = request.headers.get('CF-Connecting-IP') || 'unknown';
        if (!checkRateLimit(ip, rateBucket, rule.max, rule.windowMs)) {
          return withSecurityHeaders(
            new Response(JSON.stringify({ ok: false, error: 'Too Many Requests' }), {
              status: 429,
              headers: {
                'Content-Type': 'application/json; charset=utf-8',
                'Retry-After': '60',
              },
            }),
          );
        }
      }

      const apiMod = API_ROUTES[pathname];
      if (apiMod) {
        return withSecurityHeaders(
          await dispatchHandler(apiMod, { request, env, params: {}, waitUntil }),
        );
      }

      if (pathname.startsWith('/d/t/')) {
        const id = pathname.slice('/d/t/'.length);
        if (id && !id.includes('/')) {
          return withSecurityHeaders(
            await dispatchHandler(dropTrackHandler, {
              request,
              env,
              params: { id },
              waitUntil,
            }),
          );
        }
      }

      if (pathname.startsWith('/d/p/') || pathname.startsWith('/d/a/')) {
        const kind = pathname.startsWith('/d/a/') ? 'artist' : 'playlist';
        const name = pathname.slice('/d/p/'.length);
        if (name && !name.includes('/')) {
          return withSecurityHeaders(
            await dispatchHandler(dropOgHandler, {
              request,
              env,
              params: { kind, name },
              waitUntil,
            }),
          );
        }
      }

      return await env.ASSETS.fetch(request);
    } catch (err) {
      console.error('[worker] unhandled error:', pathname, err);
      return withSecurityHeaders(
        new Response(JSON.stringify({ ok: false, error: 'Internal server error' }), {
          status: 500,
          headers: { 'Content-Type': 'application/json; charset=utf-8' },
        }),
      );
    }
  },
};
