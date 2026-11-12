const warmingInFlight = new Set();

export async function onRequest(context) {
  const { request, env } = context;
  const url = new URL(request.url);
  const msgId = url.searchParams.get("msg_id");
  const isWarm = url.searchParams.get("warm") === "1";

  if (!msgId || !/^(?:v_)?\d+$/.test(msgId)) {
    return jsonResp({ ok: false, error: "Invalid or missing msg_id" }, 400);
  }

  if (!env.BOT_TOKEN || !env.VAULT_CHAT_ID) {
    return jsonResp({ ok: false, error: "Server configuration incomplete" }, 500);
  }

  const cache = (typeof caches !== "undefined" && caches.default) ? caches.default : null;
  const isCustomHost = !url.hostname.endsWith(".pages.dev");
  const cacheUrl = `${url.origin}/api/stream?msg_id=${msgId}`;
  const rawRange = request.headers.get("Range");

  // Fast-path: Serve directly from Cloudflare Edge Cache (0 KV reads, 0 Telegram calls)
  if (cache && !isWarm) {
    try {
      const hit = await matchEdgeCache(cache, cacheUrl, rawRange);
      if (hit) {
        return formatCacheHit(hit, request.method);
      }
    } catch (e) {}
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
      const isVaultTrack = msgId.startsWith("v_");
      const rawMsgNum = Number(isVaultTrack ? msgId.slice(2) : msgId);
      const fromChatId = isVaultTrack ? env.VAULT_CHAT_ID : channelId;
      const fwdRes = await fetch(`${tgApiBase}/forwardMessage`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          chat_id: env.VAULT_CHAT_ID,
          from_chat_id: fromChatId,
          message_id: rawMsgNum,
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

    if (needsKvWrite && env.POABM_KV) {
      const newMeta = {
        fileId,
        filePath,
        expiresAt: now + 45 * 60 * 1000
      };
      context.waitUntil(env.POABM_KV.put(`meta_${msgId}`, JSON.stringify(newMeta)));
    }

    const audioMime = getAudioMime(filePath);
    const tgFileUrl = `https://api.telegram.org/file/bot${env.BOT_TOKEN}/${filePath}`;

    if (isWarm) {
      if (cache && isCustomHost) {
        triggerEdgeCacheFill(context, cache, cacheUrl, tgFileUrl, audioMime, msgId);
      }
      return jsonResp({ ok: true, warmed: true });
    }

    const respHeaders = new Headers();
    respHeaders.set("Content-Type", audioMime);
    respHeaders.set("Accept-Ranges", "bytes");
    respHeaders.set("Cache-Control", "public, max-age=604800");
    respHeaders.set("Access-Control-Allow-Origin", "*");
    respHeaders.set("Access-Control-Expose-Headers", "Content-Range, Content-Length, Accept-Ranges");
    respHeaders.set("X-Cache", "MISS");

    // Parse Range header
    if (rawRange) {
      const match = rawRange.match(/bytes=(\d+)-(\d*)/);
      if (match) {
        const start = parseInt(match[1], 10);
        const reqEnd = match[2] !== "" ? parseInt(match[2], 10) : null;

        if (reqEnd !== null && reqEnd < start) {
          return new Response("Invalid Range", { status: 416 });
        }

        // Background-fill edge cache on initial playback start (custom domains only)
        if (cache && isCustomHost && request.method === "GET" && start === 0 && (reqEnd === null || reqEnd > 1)) {
          triggerEdgeCacheFill(context, cache, cacheUrl, tgFileUrl, audioMime, msgId);
        }

        // Case A: Open-ended Range (e.g. Chrome bytes=0-) or small bounded Range (<= 1MB)
        const INTERNAL_CHUNK = 1048576; // 1 MB
        const CHROME_CAP = 524288; // 512 KB

        if (reqEnd === null) {
          const cappedEnd = start + CHROME_CAP - 1;
          const upstream = await fetch(tgFileUrl, {
            method: request.method === "HEAD" ? "HEAD" : "GET",
            headers: { "Range": `bytes=${start}-${cappedEnd}` }
          });
          if (!upstream.ok && upstream.status !== 206) {
            return handleUpstreamError(upstream.status, env, msgId, fileId);
          }
          copyRangeHeaders(upstream.headers, respHeaders);
          return new Response(request.method === "HEAD" ? null : upstream.body, {
            status: upstream.status,
            headers: respHeaders
          });
        }

        // Case B: Bounded Range <= 1MB (e.g. iOS probe bytes=0-1 or small range)
        if ((reqEnd - start + 1) <= INTERNAL_CHUNK) {
          const upstream = await fetch(tgFileUrl, {
            method: request.method === "HEAD" ? "HEAD" : "GET",
            headers: { "Range": `bytes=${start}-${reqEnd}` }
          });
          if (!upstream.ok && upstream.status !== 206) {
            return handleUpstreamError(upstream.status, env, msgId, fileId);
          }
          copyRangeHeaders(upstream.headers, respHeaders);
          return new Response(request.method === "HEAD" ? null : upstream.body, {
            status: upstream.status,
            headers: respHeaders
          });
        }

        // Case C: Large Bounded Range (e.g. iOS AVPlayer asking for bytes=0-8230912)
        // Return exact requested range headers, but stream internally in fast 1MB chunks!
        const firstEnd = start + INTERNAL_CHUNK - 1;
        const firstRes = await fetch(tgFileUrl, {
          method: request.method === "HEAD" ? "HEAD" : "GET",
          headers: { "Range": `bytes=${start}-${firstEnd}` }
        });
        if (!firstRes.ok && firstRes.status !== 206) {
          return handleUpstreamError(firstRes.status, env, msgId, fileId);
        }

        const cr = firstRes.headers.get("Content-Range") || "";
        const crMatch = cr.match(/bytes \d+-\d+\/(\d+)/);
        const totalSize = crMatch ? parseInt(crMatch[1], 10) : (reqEnd + 1);
        const actualEnd = Math.min(reqEnd, totalSize - 1);
        const expectedLen = actualEnd - start + 1;

        respHeaders.set("Content-Range", `bytes ${start}-${actualEnd}/${totalSize}`);
        respHeaders.set("Content-Length", String(expectedLen));

        if (request.method === "HEAD") {
          return new Response(null, { status: 206, headers: respHeaders });
        }

        if (actualEnd <= firstEnd) {
          return new Response(firstRes.body, { status: 206, headers: respHeaders });
        }

        // Use FixedLengthStream when available so Cloudflare preserves Content-Length (critical for iOS AVPlayer)
        if (typeof FixedLengthStream === "function") {
          const { readable, writable } = new FixedLengthStream(expectedLen);
          const writer = writable.getWriter();
          context.waitUntil(
            pumpMultiChunks(tgFileUrl, firstRes.body, firstEnd + 1, actualEnd, INTERNAL_CHUNK, writer, expectedLen)
          );
          return new Response(readable, { status: 206, headers: respHeaders });
        }

        // Fallback ReadableStream if FixedLengthStream is unavailable
        let cancelled = false;
        const stream = new ReadableStream({
          async start(controller) {
            try {
              const r0 = firstRes.body.getReader();
              while (!cancelled) {
                const { done, value } = await r0.read();
                if (done) break;
                controller.enqueue(value);
              }
              let offset = firstEnd + 1;
              while (!cancelled && offset <= actualEnd) {
                const chunkEnd = Math.min(offset + INTERNAL_CHUNK - 1, actualEnd);
                const chunkRes = await fetch(tgFileUrl, {
                  headers: { "Range": `bytes=${offset}-${chunkEnd}` }
                });
                if (!chunkRes.ok && chunkRes.status !== 206) break;
                const r = chunkRes.body.getReader();
                while (!cancelled) {
                  const { done, value } = await r.read();
                  if (done) break;
                  controller.enqueue(value);
                }
                offset = chunkEnd + 1;
              }
              if (!cancelled) controller.close();
            } catch (e) {
              if (!cancelled) controller.error(e);
            }
          },
          cancel() {
            cancelled = true;
          }
        });

        return new Response(stream, { status: 206, headers: respHeaders });
      }
    }

    // Fallback: No Range header
    if (cache && isCustomHost && request.method === "GET") {
      triggerEdgeCacheFill(context, cache, cacheUrl, tgFileUrl, audioMime, msgId);
    }
    const upstream = await fetch(tgFileUrl, {
      method: request.method === "HEAD" ? "HEAD" : "GET"
    });
    if (!upstream.ok) {
      return handleUpstreamError(upstream.status, env, msgId, fileId);
    }
    const contentLength = upstream.headers.get("Content-Length");
    if (contentLength) respHeaders.set("Content-Length", contentLength);

    return new Response(request.method === "HEAD" ? null : upstream.body, {
      status: upstream.status,
      headers: respHeaders
    });

  } catch (err) {
    return jsonResp({ ok: false, error: "Stream error: " + err.message }, 500);
  }
}

function copyRangeHeaders(srcHeaders, dst) {
  const cl = srcHeaders.get("Content-Length");
  if (cl) dst.set("Content-Length", cl);
  const cr = srcHeaders.get("Content-Range");
  if (cr) dst.set("Content-Range", cr);
}

async function pumpBodyToWriter(body, writer, remaining) {
  if (!body || remaining <= 0) return 0;
  const reader = body.getReader();
  let written = 0;
  try {
    while (written < remaining) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = value.byteLength > (remaining - written)
        ? value.subarray(0, remaining - written)
        : value;
      await writer.write(chunk);
      written += chunk.byteLength;
    }
    return written;
  } finally {
    await reader.cancel().catch(() => {});
  }
}

async function pumpMultiChunks(tgFileUrl, firstBody, nextOffset, actualEnd, chunkSize, writer, expectedLen) {
  let written = 0;
  try {
    written += await pumpBodyToWriter(firstBody, writer, expectedLen - written);
    let offset = nextOffset;
    while (offset <= actualEnd && written < expectedLen) {
      const chunkEnd = Math.min(offset + chunkSize - 1, actualEnd);
      const chunkRes = await fetch(tgFileUrl, {
        headers: { "Range": `bytes=${offset}-${chunkEnd}` }
      });
      if (!chunkRes.ok && chunkRes.status !== 206) {
        await writer.abort(new Error("Upstream chunk failed")).catch(() => {});
        return;
      }
      written += await pumpBodyToWriter(chunkRes.body, writer, expectedLen - written);
      offset = chunkEnd + 1;
    }
    if (written === expectedLen) {
      await writer.close();
    } else {
      await writer.abort(new Error("Incomplete upstream stream")).catch(() => {});
    }
  } catch (err) {
    await writer.abort(err).catch(() => {});
  }
}

function handleUpstreamError(status, env, msgId, fileId) {
  if (env.POABM_KV && status === 404) {
    return env.POABM_KV.put(`meta_${msgId}`, JSON.stringify({ fileId, filePath: null, expiresAt: 0 }))
      .then(() => jsonResp({ ok: false, error: "Upstream audio path expired, please retry" }, 404));
  }
  return jsonResp({ ok: false, error: "Upstream audio fetch failed" }, status);
}

function getAudioMime(filePath) {
  const lower = (filePath || "").toLowerCase();
  if (lower.endsWith(".m4a") || lower.endsWith(".mp4")) return "audio/mp4";
  if (lower.endsWith(".ogg") || lower.endsWith(".oga") || lower.endsWith(".opus")) return "audio/ogg";
  if (lower.endsWith(".flac")) return "audio/flac";
  if (lower.endsWith(".wav")) return "audio/wav";
  return "audio/mpeg";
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

async function matchEdgeCache(cache, cacheUrl, rawRange) {
  const req = new Request(cacheUrl, {
    method: "GET",
    headers: rawRange ? { "Range": rawRange } : {}
  });
  return await cache.match(req);
}

function formatCacheHit(hit, method) {
  const h = new Headers(hit.headers);
  h.set("Accept-Ranges", "bytes");
  h.set("Access-Control-Allow-Origin", "*");
  h.set("Access-Control-Expose-Headers", "Content-Range, Content-Length, Accept-Ranges");
  h.set("X-Cache", "HIT");
  if (method === "HEAD") {
    if (hit.body) hit.body.cancel().catch(() => {});
    return new Response(null, { status: hit.status, headers: h });
  }
  return new Response(hit.body, { status: hit.status, headers: h });
}

function triggerEdgeCacheFill(context, cache, cacheUrl, tgFileUrl, audioMime, msgId) {
  if (warmingInFlight.has(msgId)) return;
  warmingInFlight.add(msgId);
  context.waitUntil(
    fillEdgeCache(cache, cacheUrl, tgFileUrl, audioMime)
      .catch(() => {})
      .finally(() => warmingInFlight.delete(msgId))
  );
}

async function fillEdgeCache(cache, cacheUrl, tgFileUrl, audioMime) {
  const cacheKey = new Request(cacheUrl);
  const existing = await cache.match(cacheKey);
  if (existing) {
    if (existing.body) existing.body.cancel().catch(() => {});
    return;
  }

  const CACHE_CHUNK = 2097152; // 2 MB chunks keep subrequests <= 10 for 20MB tracks
  const firstEnd = CACHE_CHUNK - 1;
  const firstRes = await fetch(tgFileUrl, {
    headers: { "Range": `bytes=0-${firstEnd}` }
  });
  if (!firstRes.ok && firstRes.status !== 206) {
    if (firstRes.body) firstRes.body.cancel().catch(() => {});
    return;
  }

  const cr = firstRes.headers.get("Content-Range") || "";
  const crMatch = cr.match(/bytes \d+-\d+\/(\d+)/);
  const totalSize = crMatch
    ? parseInt(crMatch[1], 10)
    : parseInt(firstRes.headers.get("Content-Length") || "0", 10);

  if (!totalSize || totalSize <= 0 || totalSize > 20 * 1024 * 1024) {
    if (firstRes.body) firstRes.body.cancel().catch(() => {});
    return;
  }

  const cacheHeaders = new Headers({
    "Content-Type": audioMime,
    "Content-Length": String(totalSize),
    "Accept-Ranges": "bytes",
    "Cache-Control": "public, max-age=604800",
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Expose-Headers": "Content-Range, Content-Length, Accept-Ranges"
  });

  if (totalSize <= CACHE_CHUNK) {
    await cache.put(cacheKey, new Response(firstRes.body, { status: 200, headers: cacheHeaders }));
    return;
  }

  if (typeof FixedLengthStream === "function") {
    const { readable, writable } = new FixedLengthStream(totalSize);
    const writer = writable.getWriter();
    const pumpPromise = pumpMultiChunks(tgFileUrl, firstRes.body, CACHE_CHUNK, totalSize - 1, CACHE_CHUNK, writer, totalSize);
    const putPromise = cache.put(cacheKey, new Response(readable, { status: 200, headers: cacheHeaders }));
    await Promise.all([pumpPromise, putPromise]);
  } else {
    if (firstRes.body) firstRes.body.cancel().catch(() => {});
  }
}
