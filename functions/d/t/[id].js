// Dynamic OpenGraph Drop Link for shared tracks: /d/t/<track_id>
// Serves rich OG tags (real track title, artist, album cover) for Telegram/WhatsApp/X previews
// and redirects human visitors directly into /?track=<track_id>.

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

function buildCanonicalCacheUrl(rawUrl) {
  const u = new URL(rawUrl);
  for (const key of Array.from(u.searchParams.keys())) {
    const lower = key.toLowerCase();
    if (lower.startsWith("utm_") || lower === "fbclid" || lower === "gclid") {
      u.searchParams.delete(key);
    } else if (key === "n" || key === "from") {
      const trimmed = (u.searchParams.get(key) || "").trim().slice(0, key === "n" ? 140 : 40);
      if (trimmed) u.searchParams.set(key, trimmed);
      else u.searchParams.delete(key);
    }
  }
  return u.toString();
}

export async function onRequestGet(context) {
  const { request, params, env } = context;
  const reqUrl = new URL(request.url);
  const origin = reqUrl.origin;
  const fallbackImg = `${origin}/assets/icon-512.png?v=6`;
  const note = (reqUrl.searchParams.get("n") || "").trim().slice(0, 140);
  const from = (reqUrl.searchParams.get("from") || "").trim().slice(0, 40);
  let rawId = "";
  try {
    rawId = decodeURIComponent((params && params.id) || "").trim();
  } catch {
    return Response.redirect(origin, 302);
  }

  if (!rawId || !/^[a-zA-Z0-9_-]{2,64}$/.test(rawId)) {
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

  let title = "The Song Drop";
  let artist = "The Master Vault";
  let album = "";
  let cover = fallbackImg;

  let found = false;
  try {
    let cat = null;
    const now = Date.now();
    if (catalogMemo.data && now - catalogMemo.loadedAt < CATALOG_MEMO_TTL_MS) {
      cat = catalogMemo.data;
    } else if (env && env.ASSETS) {
      const assetRes = await env.ASSETS.fetch(new Request(`${origin}/data/catalog.json`));
      if (assetRes && assetRes.ok) {
        cat = await assetRes.json();
        catalogMemo = { loadedAt: now, data: cat };
      }
    }
    if (cat) {
      if (Array.isArray(cat.t_rows)) {
        for (const r of cat.t_rows) {
          const tid = r[0] || `track_${r[1]}`;
          if (tid === rawId) {
            title = r[2] || title;
            artist = r[3] || artist;
            album = r[4] || "";
            const cov = unpackUrl(r[7] || "");
            if (cov && cov.startsWith("https://")) cover = cov;
            found = true;
            break;
          }
        }
      } else if (Array.isArray(cat.tracks)) {
        const hit = cat.tracks.find((t) => t && t.id === rawId);
        if (hit) {
          title = hit.title || title;
          artist = hit.artist || artist;
          album = hit.album || "";
          if (hit.cover_url && hit.cover_url.startsWith("https://")) cover = hit.cover_url;
          found = true;
        }
      }
    }
    if (!found && env && env.SONGDROP_KV) {
      const rawNew = await env.SONGDROP_KV.get("new_tracks_list");
      if (rawNew) {
        const newList = JSON.parse(rawNew);
        if (Array.isArray(newList)) {
          const kvHit = newList.find((t) => t && (t.id === rawId || `track_${t.message_id}` === rawId));
          if (kvHit) {
            title = kvHit.title || title;
            artist = kvHit.artist || artist;
            album = kvHit.album || "";
            if (kvHit.cover_url && kvHit.cover_url.startsWith("https://")) cover = kvHit.cover_url;
          }
        }
      }
    }
  } catch (_) {}

  const targetParams = new URLSearchParams({ track: rawId });
  if (note) targetParams.set("n", note);
  if (from) targetParams.set("from", from);
  const targetUrl = `${origin}/?${targetParams.toString()}`;
  const ogTitle = `${title} — ${artist}`;
  const baseDesc = album
    ? `Listen to "${title}" by ${artist} (${album}) on The Song Drop — The Master Vault.`
    : `Listen to "${title}" by ${artist} on The Song Drop — The Master Vault.`;
  let ogDesc = baseDesc;
  if (note && from) {
    ogDesc = `"${note}" — from ${from} · ${baseDesc}`;
  } else if (note) {
    ogDesc = `"${note}" · ${baseDesc}`;
  } else if (from) {
    ogDesc = `Shared by ${from} · ${baseDesc}`;
  }

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8">
  <title>${esc(ogTitle)} · The Song Drop</title>
  <meta name="description" content="${esc(ogDesc)}">
  <link rel="canonical" href="${esc(targetUrl)}">
  <meta property="og:type" content="music.song">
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
      "Cache-Control": "public, max-age=3600, s-maxage=86400"
    }
  });
  if (edgeCache && cacheKey) {
    try {
      context.waitUntil?.(edgeCache.put(cacheKey, res.clone()));
    } catch (_) {}
  }
  return res;
}
