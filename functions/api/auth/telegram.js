// Official Telegram Login Widget verification endpoint for Web & PWA clients.
// GET  /api/auth/telegram -> returns { ok: true, bot_username } (auto-resolved via getMe & cached)
// POST /api/auth/telegram -> verifies Telegram Login Widget HMAC-SHA256 payload & returns sanitized user

function jsonResp(data, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      ...extraHeaders
    }
  });
}

async function resolveBotUsername(env) {
  if (env.BOT_USERNAME) return String(env.BOT_USERNAME).replace(/^@/, "").trim();
  if (env.SONGDROP_KV) {
    try {
      const cached = await env.SONGDROP_KV.get("bot_username_cache");
      if (cached) return cached;
    } catch (_) {}
  }
  if (!env.BOT_TOKEN) return "";
  try {
    const tgServer = (env.TG_BOT_API_URL || "https://api.telegram.org").replace(/\/+$/, "");
    const res = await fetch(`${tgServer}/bot${env.BOT_TOKEN}/getMe`, { signal: AbortSignal.timeout(5000) });
    const data = await res.json();
    const uname = data && data.ok && data.result && data.result.username ? String(data.result.username) : "";
    if (uname && env.SONGDROP_KV) {
      await env.SONGDROP_KV.put("bot_username_cache", uname, { expirationTtl: 86400 }).catch(() => {});
    }
    return uname;
  } catch (_) {
    return "";
  }
}

export async function verifyTelegramWidgetAuth(payload, botToken) {
  if (!payload || typeof payload !== "object" || !botToken) return null;
  const hash = String(payload.hash || "").toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(hash)) return null;

  const authDate = Number(payload.auth_date || 0);
  const nowSec = Math.floor(Date.now() / 1000);
  if (!authDate || Math.abs(nowSec - authDate) > 86400) return null;

  const allowedKeys = ["auth_date", "first_name", "id", "last_name", "photo_url", "username"];
  const checkLines = allowedKeys
    .filter((k) => payload[k] !== undefined && payload[k] !== null && payload[k] !== "")
    .sort()
    .map((k) => `${k}=${payload[k]}`);
  const dataCheckString = checkLines.join("\n");

  const enc = new TextEncoder();
  const secretKeyBytes = await crypto.subtle.digest("SHA-256", enc.encode(botToken));
  const hmacKey = await crypto.subtle.importKey(
    "raw",
    secretKeyBytes,
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", hmacKey, enc.encode(dataCheckString));
  const computed = Array.from(new Uint8Array(sig))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");

  // Constant-time comparison
  if (computed.length !== hash.length) return null;
  let diff = 0;
  for (let i = 0; i < computed.length; i++) {
    diff |= computed.charCodeAt(i) ^ hash.charCodeAt(i);
  }
  if (diff !== 0) return null;

  return {
    id: Number(payload.id),
    first_name: String(payload.first_name || "").slice(0, 64),
    last_name: String(payload.last_name || "").slice(0, 64),
    username: String(payload.username || "").slice(0, 64),
    photo_url: typeof payload.photo_url === "string" && payload.photo_url.startsWith("https://")
      ? payload.photo_url
      : "",
    auth_date: authDate
  };
}

export async function onRequestGet({ request, env, waitUntil }) {
  const url = request ? new URL(request.url) : null;
  const avatarUid = url ? (url.searchParams.get("avatar") || "").trim() : "";
  if (avatarUid) {
    if (!/^\d{4,20}$/.test(avatarUid) || !env || !env.BOT_TOKEN) {
      return new Response("", { status: 404 });
    }
    const edgeCache = (typeof caches !== "undefined" && caches.default) ? caches.default : null;
    const cacheReq = edgeCache ? new Request(`https://tg-avatar-cache.internal/v1/${avatarUid}`) : null;
    if (edgeCache && cacheReq) {
      try {
        const hit = await edgeCache.match(cacheReq);
        if (hit) return hit;
      } catch (_) {}
    }
    try {
      const tgServer = (env.TG_BOT_API_URL || "https://api.telegram.org").replace(/\/+$/, "");
      const photosRes = await fetch(`${tgServer}/bot${env.BOT_TOKEN}/getUserProfilePhotos?user_id=${avatarUid}&limit=1`, { signal: AbortSignal.timeout(5000) });
      const photosData = await photosRes.json();
      const firstSet = photosData && photosData.ok && photosData.result && Array.isArray(photosData.result.photos) ? photosData.result.photos[0] : null;
      const bestPhoto = Array.isArray(firstSet) && firstSet.length ? firstSet[Math.min(1, firstSet.length - 1)] : null;
      if (!bestPhoto || !bestPhoto.file_id) {
        return new Response("", { status: 404, headers: { "Cache-Control": "public, max-age=1800" } });
      }
      const fileRes = await fetch(`${tgServer}/bot${env.BOT_TOKEN}/getFile?file_id=${encodeURIComponent(bestPhoto.file_id)}`, { signal: AbortSignal.timeout(5000) });
      const fileData = await fileRes.json();
      const filePath = fileData && fileData.ok && fileData.result && fileData.result.file_path ? fileData.result.file_path.replace(/^\/+/, "") : "";
      if (!filePath) return new Response("", { status: 404 });
      const imgRes = await fetch(`${tgServer}/file/bot${env.BOT_TOKEN}/${filePath}`, { signal: AbortSignal.timeout(8000) });
      if (!imgRes.ok) return new Response("", { status: 404 });
      const outRes = new Response(imgRes.body, {
        status: 200,
        headers: {
          "Content-Type": imgRes.headers.get("Content-Type") || "image/jpeg",
          "Cache-Control": "public, max-age=86400"
        }
      });
      if (edgeCache && cacheReq && typeof waitUntil === "function") {
        waitUntil(edgeCache.put(cacheReq, outRes.clone()).catch(() => {}));
      }
      return outRes;
    } catch (_) {
      return new Response("", { status: 404 });
    }
  }

  const pollToken = url ? (url.searchParams.get("token") || "").trim() : "";
  if (pollToken) {
    if (!/^[a-f0-9]{16,64}$/.test(pollToken)) {
      return jsonResp({ ok: false, error: "Invalid token" }, 400);
    }
    if (!env || !env.SONGDROP_KV) {
      return jsonResp({ ok: false, error: "KV storage unavailable" }, 503);
    }
    const raw = await env.SONGDROP_KV.get(`auth_tok_${pollToken}`);
    if (!raw) return jsonResp({ ok: true, status: "expired" }, 200);
    try {
      const parsed = JSON.parse(raw);
      if (parsed.status === "ok" && parsed.user) {
        await env.SONGDROP_KV.delete(`auth_tok_${pollToken}`).catch(() => {});
        const randBytes = new Uint8Array(24);
        crypto.getRandomValues(randBytes);
        const sessionToken = Array.from(randBytes)
          .map((b) => b.toString(16).padStart(2, "0"))
          .join("");
        await env.SONGDROP_KV.put(
          `user_session:${sessionToken}`,
          JSON.stringify({ user_id: parsed.user.id, user: parsed.user, createdAt: Date.now() }),
          { expirationTtl: 2592000 }
        ).catch(() => {});
        return jsonResp(
          { ok: true, status: "ok", user: parsed.user, session_token: sessionToken },
          200
        );
      }
      return jsonResp({ ok: true, status: "pending" }, 200);
    } catch (_) {
      return jsonResp({ ok: true, status: "expired" }, 200);
    }
  }

  const botUsername = await resolveBotUsername(env || {});
  if (!botUsername) {
    return jsonResp({ ok: false, error: "Telegram bot username unavailable" }, 503);
  }
  return jsonResp({ ok: true, bot_username: botUsername }, 200, {
    "Cache-Control": "public, max-age=3600"
  });
}

export async function onRequestPost({ request, env }) {
  if (!env || !env.BOT_TOKEN) {
    return jsonResp({ ok: false, error: "Server auth not configured" }, 500);
  }
  try {
    const body = await request.json();
    // 1-Tap Bot Deep-Link Auth flow (zero phone number entry)
    if (body && body.action === "start") {
      if (!env.SONGDROP_KV) {
        return jsonResp({ ok: false, error: "KV storage unavailable" }, 503);
      }
      const botUsername = await resolveBotUsername(env);
      if (!botUsername) {
        return jsonResp({ ok: false, error: "Bot username unavailable" }, 503);
      }
      const bytes = new Uint8Array(16);
      crypto.getRandomValues(bytes);
      const token = Array.from(bytes).map((b) => b.toString(16).padStart(2, "0")).join("");
      await env.SONGDROP_KV.put(
        `auth_tok_${token}`,
        JSON.stringify({ status: "pending", createdAt: Date.now() }),
        { expirationTtl: 300 }
      );
      return jsonResp({
        ok: true,
        token,
        deep_link: `https://t.me/${botUsername}?start=auth_${token}`
      }, 200);
    }

    const user = await verifyTelegramWidgetAuth(body, env.BOT_TOKEN);
    if (!user) {
      return jsonResp({ ok: false, error: "Invalid or expired Telegram authentication" }, 401);
    }
    return jsonResp({ ok: true, user }, 200);
  } catch (_) {
    return jsonResp({ ok: false, error: "Malformed auth payload" }, 400);
  }
}
