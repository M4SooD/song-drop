const MEMO_TTL_MS = 30_000;
const kvMemoMap = new WeakMap();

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
  const { request, env } = context;

  let edgeCache = null;
  let cacheKey = null;
  try {
    if (request && typeof caches !== "undefined" && caches.default) {
      edgeCache = caches.default;
      cacheKey = new Request(buildCanonicalCacheUrl(request.url), { method: "GET" });
      const cached = await edgeCache.match(cacheKey);
      if (cached) return cached;
    }
  } catch (_) {}

  const now = Date.now();
  if (env.SONGDROP_KV) {
    const memo = kvMemoMap.get(env.SONGDROP_KV);
    if (memo && now - memo.loadedAt < MEMO_TTL_MS) {
      return new Response(memo.body, { headers: memo.headers });
    }
  }

  let tracks = [];
  let overrides = null;

  if (env.SONGDROP_KV) {
    try {
      const [rawTracks, rawOverrides] = await Promise.all([
        env.SONGDROP_KV.get("new_tracks_list"),
        env.SONGDROP_KV.get("catalog_overrides"),
      ]);
      if (rawTracks) tracks = JSON.parse(rawTracks);
      if (rawOverrides) overrides = JSON.parse(rawOverrides);
    } catch (_) {}
  }

  const body = JSON.stringify({
    ok: true,
    tracks,
    overrides: overrides && overrides.track_overrides ? overrides.track_overrides : {},
    hidden_playlists:
      overrides && Array.isArray(overrides.hidden_playlists) ? overrides.hidden_playlists : [],
    custom_playlists: overrides && overrides.custom_playlists ? overrides.custom_playlists : {},
  });
  const headers = {
    "Content-Type": "application/json",
    "Access-Control-Allow-Origin": "*",
    "Cache-Control": "public, max-age=0, s-maxage=30, stale-while-revalidate=120",
  };

  if (env.SONGDROP_KV) {
    kvMemoMap.set(env.SONGDROP_KV, { loadedAt: now, body, headers });
  }

  const res = new Response(body, { headers });
  if (edgeCache && cacheKey) {
    try {
      context.waitUntil?.(edgeCache.put(cacheKey, res.clone()));
    } catch (_) {}
  }
  return res;
}
