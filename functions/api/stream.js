export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const msgId = url.searchParams.get("msg_id");

  if (!msgId || !/^\d+$/.test(msgId)) {
    return jsonError("Invalid or missing msg_id", 400);
  }

  if (!env.BOT_TOKEN || !env.VAULT_CHAT_ID) {
    return jsonError("Server configuration incomplete (BOT_TOKEN or VAULT_CHAT_ID missing)", 500);
  }

  const channelId = env.CHANNEL_ID || "@PicturesOfABrokenMind";
  const tgApiBase = `https://api.telegram.org/bot${env.BOT_TOKEN}`;

  try {
    let filePath = null;

    // 1. Check short-lived file_path cache in KV (45 mins)
    if (env.POABM_KV) {
      const cachedStatus = await env.POABM_KV.get(`fpath_${msgId}`);
      if (cachedStatus === "__TOO_LARGE__") {
        return jsonError("FILE_TOO_LARGE", 413);
      }
      if (cachedStatus) {
        filePath = cachedStatus;
      }
    }

    // 2. If file_path not cached, resolve file_id and call getFile
    if (!filePath) {
      let fileId = env.POABM_KV ? await env.POABM_KV.get(`fid_${msgId}`) : null;

      if (fileId === "__TOO_LARGE__") {
        return jsonError("FILE_TOO_LARGE", 413);
      }

      if (!fileId) {
        // Forward message temporarily to Vault channel to retrieve file_id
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
          return jsonError(fwdData.description || "Failed to retrieve message from channel", 404);
        }

        const msg = fwdData.result;
        // Clean up temp message asynchronously
        context.waitUntil(
          fetch(`${tgApiBase}/deleteMessage`, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({
              chat_id: env.VAULT_CHAT_ID,
              message_id: msg.message_id
            })
          }).catch(() => {})
        );

        const media = msg.audio || msg.document || msg.voice;
        if (!media || !media.file_id) {
          return jsonError("No audio file found in this message", 404);
        }

        // Standard Bot API getFile limit is 20MB (20 * 1024 * 1024)
        if (media.file_size && media.file_size > 20 * 1024 * 1024) {
          if (env.POABM_KV) {
            await env.POABM_KV.put(`fid_${msgId}`, "__TOO_LARGE__", { expirationTtl: 86400 * 30 });
          }
          return jsonError("FILE_TOO_LARGE", 413);
        }

        fileId = media.file_id;
        if (env.POABM_KV) {
          await env.POABM_KV.put(`fid_${msgId}`, fileId);
        }
      }

      // Call getFile
      const gfRes = await fetch(`${tgApiBase}/getFile?file_id=${encodeURIComponent(fileId)}`);
      const gfData = await gfRes.json();

      if (!gfData.ok || !gfData.result?.file_path) {
        if (gfData.description && gfData.description.toLowerCase().includes("too big")) {
          if (env.POABM_KV) {
            await env.POABM_KV.put(`fid_${msgId}`, "__TOO_LARGE__", { expirationTtl: 86400 * 30 });
          }
          return jsonError("FILE_TOO_LARGE", 413);
        }
        return jsonError(gfData.description || "Failed to get file path", 502);
      }

      filePath = gfData.result.file_path;
      if (env.POABM_KV) {
        await env.POABM_KV.put(`fpath_${msgId}`, filePath, { expirationTtl: 2700 });
      }
    }

    // 3. Stream directly from Telegram File CDN with HTTP Range support (Critical for iOS Safari / Seeking)
    const tgFileUrl = `https://api.telegram.org/file/bot${env.BOT_TOKEN}/${filePath}`;
    const fetchHeaders = {};
    const rangeHeader = request.headers.get("Range");
    if (rangeHeader) {
      fetchHeaders["Range"] = rangeHeader;
    }

    const upstream = await fetch(tgFileUrl, { headers: fetchHeaders });

    if (!upstream.ok && upstream.status !== 206) {
      // If cached path expired early, clear fpath cache
      if (env.POABM_KV && upstream.status === 404) {
        await env.POABM_KV.delete(`fpath_${msgId}`);
      }
      return jsonError("Upstream audio fetch failed", upstream.status);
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
    return jsonError("Stream error: " + err.message, 500);
  }
}

function jsonError(msg, status = 400) {
  return new Response(JSON.stringify({ ok: false, error: msg }), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*"
    }
  });
}
