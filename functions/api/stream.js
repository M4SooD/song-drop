export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const msgId = url.searchParams.get("msg_id");
  const isWarm = url.searchParams.get("warm") === "1";

  if (!msgId || !/^\d+$/.test(msgId)) {
    return jsonResp({ ok: false, error: "Invalid or missing msg_id" }, 400);
  }

  if (!env.BOT_TOKEN || !env.VAULT_CHAT_ID) {
    return jsonResp({ ok: false, error: "Server configuration incomplete" }, 500);
  }

  const channelId = env.CHANNEL_ID || "@PicturesOfABrokenMind";
  const tgApiBase = `https://api.telegram.org/bot${env.BOT_TOKEN}`;
  const now = Date.now();

  try {
    let meta = null;
    if (env.POABM_KV) {
      const raw = await env.POABM_KV.get(`meta_${msgId}`);
      if (raw) {
        try { meta = JSON.parse(raw); } catch (e) {}
      }
    }

    if (meta && meta.tooLarge) {
      return jsonResp({ ok: false, error: "FILE_TOO_LARGE" }, 413);
    }

    let fileId = meta ? meta.fileId : null;
    let filePath = (meta && meta.filePath && meta.expiresAt > now) ? meta.filePath : null;
    let needsKvWrite = false;

    // 1. Resolve file_id if not cached yet
    if (!fileId) {
      const fwdRes = await fetch(`${tgApiBase}/forwardMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: env.VAULT_CHAT_ID,
          from_chat_id: channelId,
          message_id: Number(msgId),
          disable_notification: true
        })
      });
      const fwdData = await fwdRes.json();

      if (!fwdData.ok || !fwdData.result) {
        return jsonResp({ ok: false, error: fwdData.description || "Message not found" }, 404);
      }

      const msg = fwdData.result;
      context.waitUntil(
        fetch(`${tgApiBase}/deleteMessage`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ chat_id: env.VAULT_CHAT_ID, message_id: msg.message_id })
        }).catch(() => {})
      );

      const media = msg.audio || msg.document || msg.voice;
      if (!media || !media.file_id) {
        return jsonResp({ ok: false, error: "No audio in message" }, 404);
      }

      if (media.file_size && media.file_size > 20 * 1024 * 1024) {
        if (env.POABM_KV) {
          context.waitUntil(
            env.POABM_KV.put(`meta_${msgId}`, JSON.stringify({ tooLarge: true }), { expirationTtl: 86400 * 30 })
          );
        }
        return jsonResp({ ok: false, error: "FILE_TOO_LARGE" }, 413);
      }

      fileId = media.file_id;
      needsKvWrite = true;
    }

    // 2. Resolve file_path if missing or expired
    if (!filePath) {
      const gfRes = await fetch(`${tgApiBase}/getFile?file_id=${encodeURIComponent(fileId)}`);
      const gfData = await gfRes.json();

      if (!gfData.ok || !gfData.result?.file_path) {
        if (gfData.description && gfData.description.toLowerCase().includes("too big")) {
          if (env.POABM_KV) {
            context.waitUntil(
              env.POABM_KV.put(`meta_${msgId}`, JSON.stringify({ tooLarge: true }), { expirationTtl: 86400 * 30 })
            );
          }
          return jsonResp({ ok: false, error: "FILE_TOO_LARGE" }, 413);
        }
        return jsonResp({ ok: false, error: gfData.description || "Failed to get file path" }, 502);
      }

      filePath = gfData.result.file_path;
      needsKvWrite = true;
    }

    // Save asynchronously so we never block streaming start!
    if (needsKvWrite && env.POABM_KV) {
      const newMeta = {
        fileId,
        filePath,
        expiresAt: now + 45 * 60 * 1000 // 45 minutes
      };
      context.waitUntil(env.POABM_KV.put(`meta_${msgId}`, JSON.stringify(newMeta)));
    }

    // If background pre-warm request, stop here (0 KB audio downloaded!)
    if (isWarm) {
      return jsonResp({ ok: true, warmed: true });
    }

    // 3. Stream from Telegram File CDN with Range support & Edge Caching
    const tgFileUrl = `https://api.telegram.org/file/bot${env.BOT_TOKEN}/${filePath}`;
    const fetchHeaders = {};
    const rangeHeader = request.headers.get("Range");
    if (rangeHeader) {
      fetchHeaders["Range"] = rangeHeader;
    }

    const upstream = await fetch(tgFileUrl, {
      method: request.method === "HEAD" ? "HEAD" : "GET",
      headers: fetchHeaders,
      cf: {
        cacheEverything: true,
        cacheTtl: 3600
      }
    });

    if (!upstream.ok && upstream.status !== 206) {
      if (env.POABM_KV && upstream.status === 404) {
        context.waitUntil(
          env.POABM_KV.put(`meta_${msgId}`, JSON.stringify({ fileId, filePath: null, expiresAt: 0 }))
        );
      }
      return jsonResp({ ok: false, error: "Upstream audio fetch failed" }, upstream.status);
    }

    const respHeaders = new Headers();
    respHeaders.set("Content-Type", upstream.headers.get("Content-Type") || "audio/mpeg");
    respHeaders.set("Accept-Ranges", "bytes");
    respHeaders.set("Cache-Control", "public, max-age=3600");
    respHeaders.set("Access-Control-Allow-Origin", "*");

    const contentLength = upstream.headers.get("Content-Length");
    if (contentLength) respHeaders.set("Content-Length", contentLength);

    const contentRange = upstream.headers.get("Content-Range");
    if (contentRange) respHeaders.set("Content-Range", contentRange);

    return new Response(request.method === "HEAD" ? null : upstream.body, {
      status: upstream.status,
      headers: respHeaders
    });

  } catch (err) {
    return jsonResp({ ok: false, error: "Stream error: " + err.message }, 500);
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
