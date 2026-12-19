export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type"
    }
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;

  if (!env.BOT_TOKEN) {
    return jsonResp({ ok: false, error: "BOT_TOKEN not configured" }, 500);
  }

  try {
    const body = await request.json();
    const { msg_id, initData } = body;

    if (!msg_id || !/^(?:v_)?\d+$/.test(String(msg_id))) {
      return jsonResp({ ok: false, error: "Invalid msg_id" }, 400);
    }

    const user = await verifyInitData(initData, env.BOT_TOKEN);
    if (!user || !user.id) {
      return jsonResp({ ok: false, error: "Please open this app inside Telegram to send files directly to your chat." }, 401);
    }

    const strId = String(msg_id);
    const isVaultTrack = strId.startsWith("v_");
    if (isVaultTrack && !env.VAULT_CHAT_ID) {
      return jsonResp({ ok: false, error: "VAULT_CHAT_ID not configured" }, 500);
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
      return jsonResp({
        ok: false,
        error: copyData.description || "Could not send message. Please start the bot in Telegram first."
      }, 400);
    }

    return jsonResp({ ok: true, message: "Full track sent to your Telegram chat!" });

  } catch (_) {
    return jsonResp({ ok: false, error: "Failed to deliver track to Telegram" }, 500);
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

function jsonResp(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*"
    }
  });
}
