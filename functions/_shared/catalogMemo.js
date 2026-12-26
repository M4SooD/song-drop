// Shared 5-minute isolate-memoized catalog index with O(1) Maps for OG drop endpoints.

const DZ1 = "https://cdn-images.dzcdn.net/images/cover/";
const DZ2 = "https://e-cdns-images.dzcdn.net/images/cover/";
const CATALOG_MEMO_TTL_MS = 300_000;
const assetsMemoMap = new WeakMap();

export function unpackCoverUrl(u) {
  if (!u) return "";
  if (u.startsWith("dz:")) return DZ1 + u.slice(3);
  if (u.startsWith("ez:")) return DZ2 + u.slice(3);
  return u;
}

function buildCatalogIndex(cat) {
  const tracksById = new Map();
  const playlistsByLower = new Map();
  const artistsByLower = new Map();

  if (Array.isArray(cat.t_rows)) {
    for (const r of cat.t_rows) {
      if (!Array.isArray(r)) continue;
      const tid = String(r[0] || `track_${r[1]}`);
      tracksById.set(tid, {
        title: r[2] || "",
        artist: r[3] || "",
        album: r[4] || "",
        cover: unpackCoverUrl(r[7] || ""),
      });
    }
  } else if (Array.isArray(cat.tracks)) {
    for (const t of cat.tracks) {
      if (!t || !t.id) continue;
      tracksById.set(String(t.id), {
        title: t.title || "",
        artist: t.artist || "",
        album: t.album || "",
        cover: unpackCoverUrl(t.cover_url || ""),
      });
    }
  }

  if (cat.playlists && typeof cat.playlists === "object") {
    for (const key of Object.keys(cat.playlists)) {
      const meta = cat.playlists[key];
      playlistsByLower.set(key.toLowerCase(), {
        key,
        cover: meta?.cover || "",
        count: Number(meta?.count) || 0,
        description: meta?.description || "",
      });
    }
  }

  if (Array.isArray(cat.a_rows)) {
    for (const a of cat.a_rows) {
      if (!Array.isArray(a) || typeof a[0] !== "string") continue;
      artistsByLower.set(a[0].toLowerCase(), {
        name: a[0],
        count: Number(a[1]) || 0,
        cover: a[2] || "",
      });
    }
  }

  return { tracksById, playlistsByLower, artistsByLower };
}

export async function getCatalogIndex(env, origin) {
  if (!env || !env.ASSETS) return null;
  const now = Date.now();
  const memo = assetsMemoMap.get(env.ASSETS);
  if (memo && now - memo.loadedAt < CATALOG_MEMO_TTL_MS) {
    return memo.index;
  }
  const assetRes = await env.ASSETS.fetch(new Request(`${origin}/data/catalog.json`));
  if (!assetRes || !assetRes.ok) return null;
  const cat = await assetRes.json();
  const index = buildCatalogIndex(cat);
  assetsMemoMap.set(env.ASSETS, { loadedAt: now, index });
  return index;
}
