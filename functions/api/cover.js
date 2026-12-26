const MAX_COVER_BYTES = 5 * 1024 * 1024;
const ALLOWED_COVER_HOSTS = new Set([
  "cdn-images.dzcdn.net",
  "e-cdns-images.dzcdn.net",
  "is1-ssl.mzstatic.com",
  "is2-ssl.mzstatic.com",
  "is3-ssl.mzstatic.com",
  "is4-ssl.mzstatic.com",
  "is5-ssl.mzstatic.com",
  "i.scdn.co",
  "mosaic.scdn.co",
  "image-cdn-ak.spotifycdn.com",
  "image-cdn-fa.spotifycdn.com",
  "images.genius.com",
  "t2.genius.com",
  "lastfm.freetls.fastly.net"
]);

export async function onRequestOptions() {
  return new Response(null, {
    status: 204,
    headers: {
      "Access-Control-Allow-Origin": "*",
      "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type"
    }
  });
}

export async function onRequestGet(context) {
  const { request } = context;
  const reqUrl = new URL(request.url);
  const rawTarget = reqUrl.searchParams.get("url");

  if (!rawTarget) {
    return new Response("Missing url parameter", { status: 400 });
  }

  let targetUrl;
  try {
    targetUrl = new URL(rawTarget);
  } catch (e) {
    return new Response("Invalid url", { status: 400 });
  }

  if (targetUrl.protocol !== "https:" || !ALLOWED_COVER_HOSTS.has(targetUrl.hostname.toLowerCase())) {
    return new Response("Host not allowed", { status: 403 });
  }

  const edgeCache = (typeof caches !== "undefined" && caches.default) ? caches.default : null;
  const cacheKey = new Request(`${reqUrl.origin}/__cache/cover/v1?url=${encodeURIComponent(targetUrl.toString())}`, {
    method: "GET"
  });

  if (edgeCache) {
    try {
      const cached = await edgeCache.match(cacheKey);
      if (cached) {
        const hitHeaders = new Headers(cached.headers);
        hitHeaders.set("Access-Control-Allow-Origin", "*");
        hitHeaders.set("X-Cover-Cache", "HIT");
        return new Response(cached.body, { status: 200, headers: hitHeaders });
      }
    } catch (e) {}
  }

  try {
    const upstream = await fetch(targetUrl.toString(), {
      redirect: "manual",
      headers: {
        "User-Agent": "Mozilla/5.0 (compatible; TheSongDrop/1.0)",
        "Accept": "image/webp,image/jpeg,*/*;q=0.8"
      },
      signal: AbortSignal.timeout(8000)
    });

    if (upstream.status >= 300 && upstream.status < 400) {
      return new Response("Redirect not allowed", { status: 403 });
    }

    if (!upstream.ok) {
      return new Response("Upstream cover unavailable", { status: upstream.status });
    }

    const contentType = upstream.headers.get("Content-Type") || "image/jpeg";
    if (!contentType.startsWith("image/")) {
      return new Response("Invalid content type", { status: 502 });
    }

    const contentLength = upstream.headers.get("Content-Length");
    if (contentLength && Number(contentLength) > MAX_COVER_BYTES) {
      return new Response("Cover too large", { status: 413 });
    }

    const respHeaders = new Headers({
      "Content-Type": contentType,
      "Cache-Control": "public, max-age=2592000, s-maxage=2592000, immutable",
      "Access-Control-Allow-Origin": "*",
      "X-Cover-Cache": "MISS"
    });
    if (contentLength) respHeaders.set("Content-Length", contentLength);

    if (edgeCache && upstream.body) {
      const [resBody, cacheBody] = upstream.body.tee();
      context.waitUntil(
        edgeCache.put(cacheKey, new Response(cacheBody, { status: 200, headers: respHeaders })).catch(() => {})
      );
      return new Response(resBody, { status: 200, headers: respHeaders });
    }
    return new Response(upstream.body, { status: 200, headers: respHeaders });
  } catch (e) {
    return new Response("Cover fetch failed", { status: 502 });
  }
}
