import { getAllowedOrigin, verifyInitData } from "../_shared/auth.js";
import { formatTelegramTrackCaption, getCatalogIndex } from "../_shared/catalogMemo.js";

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
    const reqUrl = new URL(request.url);
    const baseUrl = String(env.APP_URL || `${reqUrl.protocol}//${reqUrl.host}`).replace(/\/+$/, "");

    let trackMeta = null;
    try {
      const index = await getCatalogIndex(env, baseUrl);
      trackMeta = index?.tracksByMsgId?.get(strId) || index?.tracksById?.get(`track_${strId}`) || null;
    } catch {
      // ignore catalog lookup failure
    }
    if (!trackMeta && env.SONGDROP_KV) {
      try {
        const rawNew = await env.SONGDROP_KV.get("new_tracks_list");
        if (rawNew) {
          const list = JSON.parse(rawNew);
          if (Array.isArray(list)) {
            trackMeta = list.find((t) => t && String(t.message_id) === strId) || null;
          }
        }
      } catch {
        // ignore KV lookup failure
      }
    }

    const copyPayload = {
      chat_id: user.id,
      from_chat_id: sourceChatId,
      message_id: numericMsgId
    };
    if (trackMeta) {
      const trackId = trackMeta.id || `track_${strId}`;
      copyPayload.caption = formatTelegramTrackCaption(trackMeta, baseUrl);
      copyPayload.parse_mode = "HTML";
      copyPayload.reply_markup = {
        inline_keyboard: [[
          {
            text: "▶️ Open in The Song Drop",
            web_app: { url: `${baseUrl}/?track=${encodeURIComponent(trackId)}` }
          }
        ]]
      };
    }

    const copyRes = await fetch(`${tgApiBase}/copyMessage`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(copyPayload)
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

function jsonResp(obj, status = 200, request = null, env = null, extraHeaders = {}) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Cache-Control": "no-store",
      "Access-Control-Allow-Origin": getAllowedOrigin(request, env),
      "Vary": "Origin",
      ...extraHeaders
    }
  });
}
