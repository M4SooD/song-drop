// Dynamic OpenGraph Drop Links for shared playlists (/d/p/<name>) and artists (/d/a/<name>)
// Serves rich OG tags for Telegram/WhatsApp/X previews and redirects human visitors into the SPA.

const DZ1 = "https://cdn-images.dzcdn.net/images/cover/";
const DZ2 = "https://e-cdns-images.dzcdn.net/images/cover/";
const CATALOG_MEMO_TTL_MS = 300_000;
let catalogMemo = { loadedAt: 0, data: null };

function esc(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function unpackUrl(u) {
  if (!u) return "";
  if (u.startsWith("dz:")) return DZ1 + u.slice(3);
  if (u.startsWith("ez:")) return DZ2 + u.slice(3);
  return u;
}

function resolveCover(raw, origin, fallbackImg) {
  const unpacked = unpackUrl(raw || "");
  if (!unpacked) return fallbackImg;
  if (unpacked.startsWith("https://") || unpacked.startsWith("http://")) return unpacked;
  return `${origin}/${unpacked.replace(/^\/+/, "")}`;
}

async function getCatalog(env, origin) {
  const now = Date.now();
  if (catalogMemo.data && now - catalogMemo.loadedAt < CATALOG_MEMO_TTL_MS) {
    return catalogMemo.data;
  }
  if (env && env.ASSETS) {
    const assetRes = await env.ASSETS.fetch(new Request(`${origin}/data/catalog.json`));
    if (assetRes && assetRes.ok) {
      const cat = await assetRes.json();
      catalogMemo = { loadedAt: now, data: cat };
      return cat;
    }
  }
  return null;
}

function buildCanonicalCacheUrl(rawUrl) {
  const u = new URL(rawUrl);
  for (const key of Array.from(u.searchParams.keys())) {
    const lower = key.toLowerCase();
    if (lower.startsWith("utm_") || lower === "fbclid" || lower === "gclid") {
      u.searchParams.delete(key);
    }
  }
  return u.toString();
}

export async function onRequestGet(context) {
  const { request, params, env } = context;
  const kind = params?.kind === "artist" ? "artist" : "playlist";
  let rawName = "";
  try {
    rawName = decodeURIComponent((params && params.name) || "").trim();
  } catch {
    rawName = "";
  }
  const origin = new URL(request.url).origin;
  const fallbackImg = `${origin}/assets/icon-512.png?v=6`;

  if (!rawName || rawName.length > 160) {
    return Response.redirect(origin, 302);
  }

  let edgeCache = null;
  let cacheKey = null;
  try {
    if (typeof caches !== "undefined" && caches.default) {
      edgeCache = caches.default;
      cacheKey = new Request(buildCanonicalCacheUrl(request.url), { method: "GET" });
      const cached = await edgeCache.match(cacheKey);
      if (cached) return cached;
    }
  } catch (_) {}

  let displayName = rawName;
  let ogType = kind === "artist" ? "profile" : "music.playlist";
  let ogDesc =
    kind === "artist"
      ? `Explore curated tracks by ${rawName} on The Song Drop — The Master Vault.`
      : `Listen to ${rawName} on The Song Drop — The Master Vault.`;
  let cover = fallbackImg;

  try {
    const cat = await getCatalog(env, origin);
    if (cat) {
      const needle = rawName.toLowerCase();
      if (kind === "playlist" && cat.playlists && typeof cat.playlists === "object") {
        const key = Object.prototype.hasOwnProperty.call(cat.playlists, rawName)
          ? rawName
          : Object.keys(cat.playlists).find((k) => k.toLowerCase() === needle);
        if (key) {
          const meta = cat.playlists[key];
          displayName = key;
          cover = resolveCover(meta?.cover, origin, fallbackImg);
          const count = Number(meta?.count) || 0;
          if (meta?.description) {
            ogDesc = meta.description;
          } else if (count > 0) {
            ogDesc = `${count} hand-curated tracks in "${key}" on The Song Drop — The Master Vault.`;
          }
        }
      } else if (kind === "artist" && Array.isArray(cat.a_rows)) {
        const hit = cat.a_rows.find(
          (a) => Array.isArray(a) && typeof a[0] === "string" && a[0].toLowerCase() === needle,
        );
        if (hit) {
          displayName = hit[0];
          const count = Number(hit[1]) || 0;
          cover = resolveCover(hit[2], origin, fallbackImg);
          if (count > 0) {
            ogDesc = `${count} curated tracks by ${displayName} in The Master Vault.`;
          }
        }
      }
    }
  } catch (_) {}

  const routeSegment = kind === "artist" ? "artist" : "playlist";
  const targetUrl = `${origin}/${routeSegment}/${encodeURIComponent(displayName)}`;
  const ogTitle = `${displayName} — The Song Drop`;

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>${esc(ogTitle)}</title>
  <meta name="description" content="${esc(ogDesc)}">
  <link rel="canonical" href="${esc(targetUrl)}">
  <meta property="og:type" content="${ogType}">
  <meta property="og:site_name" content="The Song Drop">
  <meta property="og:title" content="${esc(ogTitle)}">
  <meta property="og:description" content="${esc(ogDesc)}">
  <meta property="og:image" content="${esc(cover)}">
  <meta property="og:image:width" content="500">
  <meta property="og:image:height" content="500">
  <meta property="og:url" content="${esc(request.url)}">
  <meta name="twitter:card" content="summary_large_image">
  <meta name="twitter:title" content="${esc(ogTitle)}">
  <meta name="twitter:description" content="${esc(ogDesc)}">
  <meta name="twitter:image" content="${esc(cover)}">
  <meta http-equiv="refresh" content="0;url=${esc(targetUrl)}">
</head>
<body style="background:#07080c;color:#f8f4ec;font-family:sans-serif;display:flex;align-items:center;justify-content:center;min-height:100vh;margin:0;">
  <p>Opening <a href="${esc(targetUrl)}" style="color:#f6b856;">${esc(ogTitle)}</a>…</p>
  <script>location.replace(${JSON.stringify(targetUrl)});</script>
</body>
</html>`;

  const res = new Response(html, {
    status: 200,
    headers: {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "public, max-age=3600, s-maxage=86400",
    },
  });
  if (edgeCache && cacheKey) {
    try {
      context.waitUntil?.(edgeCache.put(cacheKey, res.clone()));
    } catch (_) {}
  }
  return res;
}
