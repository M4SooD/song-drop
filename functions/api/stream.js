export async function onRequest(context) {
  const { request, env } = context;
  if (request.method === "OPTIONS") {
    return new Response(null, {
      status: 204,
      headers: {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
        "Access-Control-Allow-Headers": "Range"
      }
    });
  }
  const url = new URL(request.url);
  const origin = url.origin;
  const msgId = url.searchParams.get("msg_id");
  const isWarm = url.searchParams.get("warm") === "1";

  if (!msgId || !/^(?:v_)?\d+$/.test(msgId)) {
    return jsonResp({ ok: false, error: "Invalid or missing msg_id" }, 400);
  }

  if (!env.BOT_TOKEN || !env.VAULT_CHAT_ID) {
    return jsonResp({ ok: false, error: "Server configuration incomplete" }, 500);
  }

  const rawRange = request.headers.get("Range");
  const isDownload = url.searchParams.get("download") === "1";

  // Fast-path: Check Cloudflare Edge Cache for bounded GET Range chunks before touching KV or Telegram
  const edgeCache = (typeof caches !== "undefined" && caches.default) ? caches.default : null;
  let boundedCacheReq = null;
  if (edgeCache && request.method === "GET" && !isWarm && !isDownload && rawRange) {
    const rMatch = rawRange.match(/bytes=(\d+)-(\d*)/);
    if (rMatch) {
      const rStart = parseInt(rMatch[1], 10);
      const capSize = 524288; // 512 KB initial & seek chunk so ID3v2 + embedded cover never starves canplay
      const rEnd = rMatch[2] !== "" ? parseInt(rMatch[2], 10) : (rStart + capSize - 1);
      if (rEnd >= rStart && (rEnd - rStart + 1) <= 1048576) {
        boundedCacheReq = new Request(`${origin}/__cache/stream/v2/${msgId}?r=${rStart}-${rEnd}`, { method: "GET" });
        try {
          const cachedHit = await edgeCache.match(boundedCacheReq);
          if (cachedHit) {
            const hitHeaders = new Headers(cachedHit.headers);
            hitHeaders.set("Access-Control-Allow-Origin", "*");
            hitHeaders.set("Access-Control-Expose-Headers", "Content-Range, Content-Length, Accept-Ranges, Content-Disposition");
            hitHeaders.set("X-Stream-Cache", "HIT");
            return new Response(cachedHit.body, {
              status: cachedHit.headers.get("Content-Range") ? 206 : 200,
              headers: hitHeaders
            });
          }
        } catch (e) {}
      }
    }
  }

  const channelId = env.CHANNEL_ID || "@PicturesOfABrokenMind";
  const tgServer = (env.TG_BOT_API_URL || "https://api.telegram.org").replace(/\/+$/, "");
  const tgApiBase = `${tgServer}/bot${env.BOT_TOKEN}`;
  const now = Date.now();

  try {
    // 0. Optional R2 Direct Bucket check (ideal for >20MB Master Audio tracks)
    if (env.R2_BUCKET && !isWarm) {
      const r2Key = await findR2ObjectKey(env.R2_BUCKET, msgId);
      if (r2Key) {
        return serveFromR2(env.R2_BUCKET, r2Key, request, rawRange, url);
      }
    }

    let meta = null;
    if (env.SONGDROP_KV) {
      try {
        const raw = await env.SONGDROP_KV.get(`meta_${msgId}`);
        if (raw) {
          meta = JSON.parse(raw);
        }
      } catch (e) {}
    }

    // Never lock out tracks permanently from old tooLarge flags
    let fileId = (meta && meta.fileId && !meta.tooLarge) ? meta.fileId : null;
    let filePath = (meta && meta.filePath && !meta.tooLarge && meta.expiresAt > now) ? meta.filePath : null;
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
        if (fwdData.error_code === 429 || fwdRes.status === 429) {
          return new Response(
            JSON.stringify({ ok: false, error: "Telegram rate limit — please retry shortly" }),
            {
              status: 503,
              headers: {
                "Content-Type": "application/json",
                "Access-Control-Allow-Origin": "*",
                "Retry-After": String(fwdData?.parameters?.retry_after || 5)
              }
            }
          );
        }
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

      fileId = media.file_id;
      needsKvWrite = true;
    }

    // 2. Resolve file_path if missing or expired
    if (!filePath) {
      const gfRes = await fetch(`${tgApiBase}/getFile?file_id=${encodeURIComponent(fileId)}`);
      const gfData = await gfRes.json();

      if (!gfData.ok || !gfData.result?.file_path) {
        const desc = (gfData.description || "").toLowerCase();
        if (desc.includes("too big")) {
          // If official api.telegram.org refuses >20MB and a LARGE_AUDIO_BASE_URL fallback is set, stream from there
          if (env.LARGE_AUDIO_BASE_URL) {
            const extBase = env.LARGE_AUDIO_BASE_URL.replace(/\/+$/, "");
            return proxyExternalAudio(`${extBase}/${encodeURIComponent(msgId)}.mp3`, request, rawRange, url);
          }
          return jsonResp({
            ok: false,
            error: "FILE_TOO_LARGE",
            message: "Telegram Bot API 20MB limit reached. Set TG_BOT_API_URL or R2_BUCKET for >20MB tracks."
          }, 413);
        }
        return jsonResp({ ok: false, error: gfData.description || "Failed to get file path" }, 502);
      }

      // Normalize local telegram-bot-api file paths if custom server returns an absolute disk path
      let resolvedPath = gfData.result.file_path;
      const botTokenIdx = resolvedPath.indexOf(env.BOT_TOKEN + "/");
      if (botTokenIdx !== -1) {
        resolvedPath = resolvedPath.slice(botTokenIdx + env.BOT_TOKEN.length + 1);
      }
      filePath = resolvedPath.replace(/^\/+/, "");
      needsKvWrite = true;
    }

    if (needsKvWrite && env.SONGDROP_KV) {
      const newMeta = {
        fileId,
        filePath,
        expiresAt: now + 55 * 60 * 1000
      };
      // Await KV write so concurrent browser Range probes immediately hit KV instead of repeating forwardMessage
      await env.SONGDROP_KV.put(`meta_${msgId}`, JSON.stringify(newMeta)).catch(() => {});
    }

    const audioMime = getAudioMime(filePath);
    let tgFileUrl = `${tgServer}/file/bot${env.BOT_TOKEN}/${filePath}`;

    if (isWarm) {
      // Also pre-populate the first 512 KB chunk into Cloudflare Edge Cache in the background
      if (edgeCache) {
        const warmCacheReq = new Request(`${origin}/__cache/stream/v2/${msgId}?r=0-524287`, { method: "GET" });
        context.waitUntil(
          (async () => {
            try {
              const existing = await edgeCache.match(warmCacheReq);
              if (existing) return;
              const up = await fetch(tgFileUrl, {
                headers: { "Range": "bytes=0-524287" },
                signal: AbortSignal.timeout(8000)
              });
              if ((up.status === 206 || up.status === 200) && up.body) {
                const wh = new Headers({
                  "Content-Type": audioMime,
                  "Accept-Ranges": "bytes",
                  "Cache-Control": "public, max-age=3600",
                  "Access-Control-Allow-Origin": "*",
                  "Access-Control-Expose-Headers": "Content-Range, Content-Length, Accept-Ranges, Content-Disposition"
                });
                copyRangeHeaders(up.headers, wh);
                await edgeCache.put(warmCacheReq, new Response(up.body, { status: 200, headers: wh }));
              }
            } catch (_) {}
          })()
        );
      }
      return jsonResp({ ok: true, warmed: true });
    }

    const respHeaders = new Headers();
    respHeaders.set("Content-Type", audioMime);
    respHeaders.set("Accept-Ranges", "bytes");
    respHeaders.set("Cache-Control", "public, max-age=3600");
    respHeaders.set("Access-Control-Allow-Origin", "*");
    respHeaders.set("Access-Control-Expose-Headers", "Content-Range, Content-Length, Accept-Ranges, Content-Disposition");

    if (isDownload) {
      const customFn = url.searchParams.get("fn");
      const cleanFn = customFn ? customFn.replace(/[^a-zA-Z0-9_\- .()]/g, "_") : "track.mp3";
      respHeaders.set("Content-Disposition", `attachment; filename="${cleanFn}"`);
    }

    const fetchWithSelfHeal = async (fetchOpts) => {
      let res = await fetch(tgFileUrl, fetchOpts);
      if (res.status === 404 && fileId) {
        try {
          const gfRes = await fetch(`${tgApiBase}/getFile?file_id=${encodeURIComponent(fileId)}`);
          const gfData = await gfRes.json();
          if (gfData && gfData.ok && gfData.result && gfData.result.file_path) {
            let resolvedPath = gfData.result.file_path;
            const botTokenIdx = resolvedPath.indexOf(env.BOT_TOKEN + "/");
            if (botTokenIdx !== -1) {
              resolvedPath = resolvedPath.slice(botTokenIdx + env.BOT_TOKEN.length + 1);
            }
            filePath = resolvedPath.replace(/^\/+/, "");
            tgFileUrl = `${tgServer}/file/bot${env.BOT_TOKEN}/${filePath}`;
            if (env.SONGDROP_KV) {
              await env.SONGDROP_KV.put(`meta_${msgId}`, JSON.stringify({ fileId, filePath, expiresAt: Date.now() + 2700000 })).catch(() => {});
            }
            res = await fetch(tgFileUrl, fetchOpts);
          }
        } catch (_) {}
      }
      return res;
    };

    // Parse Range header
    if (rawRange) {
      const match = rawRange.match(/bytes=(\d+)-(\d*)/);
      if (match) {
        const start = parseInt(match[1], 10);
        const reqEnd = match[2] !== "" ? parseInt(match[2], 10) : null;

        if (reqEnd !== null && reqEnd < start) {
          return new Response("Invalid Range", { status: 416 });
        }

        // Case A: Open-ended Range (e.g. Chrome bytes=0-) or small bounded Range (<= 1MB)
        const INTERNAL_CHUNK = 1048576; // 1 MB
        const CHROME_CAP = 524288; // 512 KB initial & seek chunk so ID3v2 + cover never forces a 2nd hop before canplay

        if (reqEnd === null) {
          const cappedEnd = start + CHROME_CAP - 1;
          const upstream = await fetchWithSelfHeal({
            method: request.method === "HEAD" ? "HEAD" : "GET",
            headers: { "Range": `bytes=${start}-${cappedEnd}` }
          });
          if (!upstream.ok && upstream.status !== 206) {
            return handleUpstreamError(upstream.status, env, msgId, fileId);
          }
          copyRangeHeaders(upstream.headers, respHeaders);
          if (boundedCacheReq && edgeCache && upstream.body && (upstream.status === 206 || upstream.status === 200)) {
            const [resBody, cacheBody] = upstream.body.tee();
            context.waitUntil(
              edgeCache.put(boundedCacheReq, new Response(cacheBody, { status: 200, headers: respHeaders })).catch(() => {})
            );
            return new Response(resBody, { status: upstream.status, headers: respHeaders });
          }
          return new Response(request.method === "HEAD" ? null : upstream.body, {
            status: upstream.status,
            headers: respHeaders
          });
        }

        // Case B: Bounded Range <= 1MB (e.g. iOS probe bytes=0-1 or small range)
        if ((reqEnd - start + 1) <= INTERNAL_CHUNK) {
          const upstream = await fetchWithSelfHeal({
            method: request.method === "HEAD" ? "HEAD" : "GET",
            headers: { "Range": `bytes=${start}-${reqEnd}` }
          });
          if (!upstream.ok && upstream.status !== 206) {
            return handleUpstreamError(upstream.status, env, msgId, fileId);
          }
          copyRangeHeaders(upstream.headers, respHeaders);
          if (boundedCacheReq && edgeCache && upstream.body && (upstream.status === 206 || upstream.status === 200)) {
            const [resBody, cacheBody] = upstream.body.tee();
            context.waitUntil(
              edgeCache.put(boundedCacheReq, new Response(cacheBody, { status: 200, headers: respHeaders })).catch(() => {})
            );
            return new Response(resBody, { status: upstream.status, headers: respHeaders });
          }
          return new Response(request.method === "HEAD" ? null : upstream.body, {
            status: upstream.status,
            headers: respHeaders
          });
        }

        // Case C: Large Bounded Range (e.g. iOS AVPlayer asking for bytes=0-8230912)
        // Check & populate Edge Cache for the first 512KB slice (matching ?warm=1) so iOS starts playing instantly!
        const firstEnd = start + CHROME_CAP - 1;
        const firstChunkCacheReq = (edgeCache && request.method === "GET" && !isDownload)
          ? new Request(`${origin}/__cache/stream/v2/${msgId}?r=${start}-${firstEnd}`, { method: "GET" })
          : null;
        let firstRes = null;
        let firstFromCache = false;
        if (firstChunkCacheReq) {
          try {
            const hit = await edgeCache.match(firstChunkCacheReq);
            if (hit) {
              firstRes = hit;
              firstFromCache = true;
              respHeaders.set("X-Stream-Cache", "HIT-HEAD");
            }
          } catch (_) {}
        }
        if (!firstRes) {
          firstRes = await fetchWithSelfHeal({
            method: request.method === "HEAD" ? "HEAD" : "GET",
            headers: { "Range": `bytes=${start}-${firstEnd}` }
          });
        }
        if (!firstRes.ok && firstRes.status !== 206) {
          return handleUpstreamError(firstRes.status, env, msgId, fileId);
        }

        const cr = firstRes.headers.get("Content-Range") || "";
        const crMatch = cr.match(/bytes \d+-\d+\/(\d+)/);
        if (!crMatch) {
          copyRangeHeaders(firstRes.headers, respHeaders);
          return new Response(request.method === "HEAD" ? null : firstRes.body, {
            status: firstRes.status,
            headers: respHeaders
          });
        }

        let firstBodyForStream = firstRes.body;
        if (firstChunkCacheReq && !firstFromCache && firstRes.body) {
          const [resBody, cacheBody] = firstRes.body.tee();
          firstBodyForStream = resBody;
          const chunkHeaders = new Headers({
            "Content-Type": audioMime,
            "Accept-Ranges": "bytes",
            "Cache-Control": "public, max-age=3600"
          });
          copyRangeHeaders(firstRes.headers, chunkHeaders);
          context.waitUntil(
            edgeCache.put(firstChunkCacheReq, new Response(cacheBody, { status: 200, headers: chunkHeaders })).catch(() => {})
          );
        }

        const totalSize = parseInt(crMatch[1], 10);
        const actualEnd = Math.min(reqEnd, totalSize - 1);
        const expectedLen = actualEnd - start + 1;

        respHeaders.set("Content-Range", `bytes ${start}-${actualEnd}/${totalSize}`);
        respHeaders.set("Content-Length", String(expectedLen));

        if (request.method === "HEAD") {
          return new Response(null, { status: 206, headers: respHeaders });
        }

        if (actualEnd <= firstEnd) {
          return new Response(firstBodyForStream, { status: 206, headers: respHeaders });
        }

        // Use FixedLengthStream when available so Cloudflare preserves Content-Length (critical for iOS AVPlayer)
        if (typeof FixedLengthStream === "function") {
          const { readable, writable } = new FixedLengthStream(expectedLen);
          const writer = writable.getWriter();
          context.waitUntil(
            pumpMultiChunks(fetchWithSelfHeal, firstBodyForStream, firstEnd + 1, actualEnd, INTERNAL_CHUNK, writer, expectedLen)
          );
          return new Response(readable, { status: 206, headers: respHeaders });
        }

        // Fallback ReadableStream if FixedLengthStream is unavailable
        let cancelled = false;
        const stream = new ReadableStream({
          async start(controller) {
            try {
              const r0 = firstBodyForStream.getReader();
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
    const upstream = await fetchWithSelfHeal({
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

  } catch (_) {
    return jsonResp({ ok: false, error: "Audio stream temporarily unavailable" }, 500);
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

async function pumpMultiChunks(fetchChunk, firstBody, nextOffset, actualEnd, chunkSize, writer, expectedLen) {
  let written = 0;
  try {
    written += await pumpBodyToWriter(firstBody, writer, expectedLen - written);
    let offset = nextOffset;
    while (offset <= actualEnd && written < expectedLen) {
      const chunkEnd = Math.min(offset + chunkSize - 1, actualEnd);
      let chunkRes = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          chunkRes = await fetchChunk({
            headers: { "Range": `bytes=${offset}-${chunkEnd}` },
            signal: AbortSignal.timeout(10000)
          });
          if (chunkRes.ok || chunkRes.status === 206) break;
        } catch (err) {
          if (attempt === 1) throw err;
        }
      }
      if (!chunkRes || (!chunkRes.ok && chunkRes.status !== 206)) {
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
  if (env.SONGDROP_KV && status === 404) {
    return env.SONGDROP_KV.put(`meta_${msgId}`, JSON.stringify({ fileId, filePath: null, expiresAt: 0 }))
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

async function findR2ObjectKey(bucket, msgId) {
  const candidates = [`audio/${msgId}.mp3`, `${msgId}.mp3`, `audio/${msgId}.m4a`, `${msgId}.m4a`, `audio/${msgId}.flac`];
  for (const k of candidates) {
    try {
      const head = await bucket.head(k);
      if (head) return k;
    } catch (e) {}
  }
  return null;
}

async function serveFromR2(bucket, key, request, rawRange, url) {
  const obj = rawRange ? await bucket.get(key, { range: request.headers }) : await bucket.get(key);
  if (!obj) return jsonResp({ ok: false, error: "Not found in R2" }, 404);

  const headers = new Headers();
  obj.writeHttpMetadata(headers);
  headers.set("Content-Type", getAudioMime(key));
  headers.set("Accept-Ranges", "bytes");
  headers.set("Access-Control-Allow-Origin", "*");
  headers.set("Access-Control-Expose-Headers", "Content-Range, Content-Length, Accept-Ranges, Content-Disposition");
  if (url.searchParams.get("download") === "1") {
    const customFn = url.searchParams.get("fn");
    const cleanFn = customFn ? customFn.replace(/[^a-zA-Z0-9_\- .()]/g, "_") : "track.mp3";
    headers.set("Content-Disposition", `attachment; filename="${cleanFn}"`);
  }

  if (obj.range && obj.range.length !== undefined) {
    const start = obj.range.offset || 0;
    const end = start + obj.range.length - 1;
    headers.set("Content-Range", `bytes ${start}-${end}/${obj.size}`);
    headers.set("Content-Length", String(obj.range.length));
    return new Response(request.method === "HEAD" ? null : obj.body, { status: 206, headers });
  }
  headers.set("Content-Length", String(obj.size));
  return new Response(request.method === "HEAD" ? null : obj.body, { status: 200, headers });
}

async function proxyExternalAudio(targetUrl, request, rawRange, url) {
  const fetchHeaders = {};
  if (rawRange) fetchHeaders["Range"] = rawRange;
  const upstream = await fetch(targetUrl, {
    method: request.method === "HEAD" ? "HEAD" : "GET",
    headers: fetchHeaders
  });
  if (!upstream.ok && upstream.status !== 206) {
    return jsonResp({ ok: false, error: "External audio stream unavailable" }, upstream.status);
  }
  const respHeaders = new Headers();
  respHeaders.set("Content-Type", upstream.headers.get("Content-Type") || "audio/mpeg");
  respHeaders.set("Accept-Ranges", "bytes");
  respHeaders.set("Access-Control-Allow-Origin", "*");
  respHeaders.set("Access-Control-Expose-Headers", "Content-Range, Content-Length, Accept-Ranges, Content-Disposition");
  copyRangeHeaders(upstream.headers, respHeaders);
  if (url.searchParams.get("download") === "1") {
    const customFn = url.searchParams.get("fn");
    const cleanFn = customFn ? customFn.replace(/[^a-zA-Z0-9_\- .()]/g, "_") : "track.mp3";
    respHeaders.set("Content-Disposition", `attachment; filename="${cleanFn}"`);
  }
  return new Response(request.method === "HEAD" ? null : upstream.body, {
    status: upstream.status,
    headers: respHeaders
  });
}
