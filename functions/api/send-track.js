function getAllowedOrigin(request, env) {
  const origin = request ? (request.headers.get("Origin") || "") : "";
  const reqOrigin = request ? (() => { try { return new URL(request.url).origin; } catch { return ""; } })() : "";
  const envOrigin = env && env.APP_URL ? String(env.APP_URL).replace(/\/+$/, "") : "";
  const fallback = envOrigin || reqOrigin || "https://the-song-drop.masdood123.workers.dev";
  if (!origin) return fallback;
  if (
    (envOrigin && origin === envOrigin) ||
    (reqOrigin && origin === reqOrigin) ||
    origin === "https://the-song-drop.masdood123.workers.dev" ||
    /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)
  ) {
    return origin;
  }
  return fallback;
}

export async function onRequestOptions({ request, env }) {
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": getAllowedOrigin(request, env),
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, X-Telegram-Init-Data, Authorization",
      "Vary": "Origin"
    }
  });
}

async function resolveAuthenticatedUser(request, body, env) {
  const initData = body?.initData || request.headers.get("X-Telegram-Init-Data") || "";
  if (initData) {
    const user = await verifyInitData(initData, env.BOT_TOKEN);
    if (user?.id) return user;
  }
  const authHeader = request.headers.get("Authorization") || "";
  if (authHeader.startsWith("Bearer ") && env.SONGDROP_KV) {
    const token = authHeader.slice(7).trim();
    if (token.length >= 16) {
      const raw = await env.SONGDROP_KV.get(`user_session:${token}`);
      if (raw) {
        try {
          const parsed = JSON.parse(raw);
          const uid = parsed?.user_id ?? parsed?.user?.id;
          if (uid) return { id: uid };
        } catch {
          // ignore malformed session
        }
      }
    }
  }
  return null;
}

export async function onRequestPost(context) {
  const { request, env } = context;

  if (!env.BOT_TOKEN) {
    return jsonResp({ ok: false, error: "BOT_TOKEN not configured" }, 500, request, env);
  }

  try {
    const body = await request.json();
    const { msg_id } = body;

    if (!msg_id || !/^(?:v_)?\d+$/.test(String(msg_id))) {
      return jsonResp({ ok: false, error: "Invalid msg_id" }, 400, request, env);
    }

    const user = await resolveAuthenticatedUser(request, body, env);
    if (!user || !user.id) {
      return jsonResp({ ok: false, error: "Please sign in with Telegram to send tracks directly to your chat." }, 401, request, env);
    }

    const strId = String(msg_id);
    const isVaultTrack = strId.startsWith("v_");
    if (isVaultTrack && !env.VAULT_CHAT_ID) {
      return jsonResp({ ok: false, error: "VAULT_CHAT_ID not configured" }, 500, request, env);
    }
    const sourceChatId = isVaultTrack ? env.VAULT_CHAT_ID : (env.CHANNEL_ID || "@PicturesOfABrokenMind");
    const numericMsgId = Number(isVaultTrack ? strId.slice(2) : strId);
    const tgServer = (env.TG_BOT_API_URL || "https://api.telegram.org").replace(/\/+$/, "");
    const tgApiBase = `${tgServer}/bot${env.BOT_TOKEN}`;

    const copyRes = await fetch(`${tgApiBase}/copyMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        chat_id: user.id,
        from_chat_id: sourceChatId,
        message_id: numericMsgId
      })
    });
    const copyData = await copyRes.json();

    if (!copyData.ok) {
      if (copyData.error_code === 429 || copyRes.status === 429) {
        return jsonResp(
          { ok: false, error: "Telegram rate limit — please retry shortly." },
          503,
          request,
          env,
          { "Retry-After": String(copyData?.parameters?.retry_after || 5) }
        );
      }
      return jsonResp({
        ok: false,
        error: copyData.description || "Could not send message. Please start the bot in Telegram first."
      }, 400, request, env);
    }

    return jsonResp({ ok: true, message: "Full track sent to your Telegram chat!" }, 200, request, env);

  } catch (_) {
    return jsonResp({ ok: false, error: "Failed to deliver track to Telegram" }, 500, request, env);
  }
}

function timingSafeEqualStr(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function verifyInitData(initData, botToken) {
  if (!initData) return null;
  try {
    const params = new URLSearchParams(initData);
    const hash = params.get("hash");
    if (!hash) return null;

    params.delete("hash");
    const keys = Array.from(params.keys()).sort();
    const dataCheckString = keys.map(k => `${k}=${params.get(k)}`).join("\n");

    const enc = new TextEncoder();
    const secretKey = await crypto.subtle.importKey(
      "raw",
      enc.encode("WebAppData"),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const secretHash = await crypto.subtle.sign("HMAC", secretKey, enc.encode(botToken));

    const dataKey = await crypto.subtle.importKey(
      "raw",
      secretHash,
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const signature = await crypto.subtle.sign("HMAC", dataKey, enc.encode(dataCheckString));

    const computedHex = Array.from(new Uint8Array(signature))
      .map(b => b.toString(16).padStart(2, "0"))
      .join("");

    if (!timingSafeEqualStr(computedHex, hash)) return null;

    const authDate = Number(params.get("auth_date") || 0);
    if (!authDate || Math.abs(Math.floor(Date.now() / 1000) - authDate) > 86400) {
      return null;
    }

    const userJson = params.get("user");
    return userJson ? JSON.parse(userJson) : null;
  } catch (e) {
    return null;
  }
}

function jsonResp(obj, status = 200, request = null, env = null, extraHeaders = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": getAllowedOrigin(request, env),
      "Vary": "Origin",
      ...extraHeaders
    }
  });
}
