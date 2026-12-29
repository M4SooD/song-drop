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

export function escHtml(s) {
  return String(s || "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;");
}

export function formatTelegramTrackCaption(track, baseUrl, { includeDropUrl = false } = {}) {
  const cleanBase = String(baseUrl || "").replace(/\/+$/, "");
  const title = escHtml(track?.title || "Unknown Track");
  const artist = escHtml(track?.artist || "Unknown Artist");
  const albumYearStr = [track?.album, track?.year].filter(Boolean).join(" · ");
  const allPlaylists = Array.isArray(track?.playlists) ? track.playlists.filter(Boolean) : [];
  const allGenres = Array.isArray(track?.genres) ? track.genres.filter(Boolean) : [];
  const footerBase = "@PicturesOfABrokenMind · @TheSongDropBot";
  const dropLine = includeDropUrl && track?.id ? `\n${cleanBase}/d/t/${encodeURIComponent(track.id)}` : "";

  const build = (plLimit, gLimit, includeAlbum) => {
    const lines = [`🎧 <b>${title}</b> — ${artist}`];
    if (includeAlbum && albumYearStr) {
      lines.push(`<i>${escHtml(albumYearStr)}</i>`);
    }
    const pls = allPlaylists.slice(0, plLimit);
    if (pls.length > 0) {
      const links = pls.map(
        (pl) => `<a href="${cleanBase}/playlist/${encodeURIComponent(pl)}">${escHtml(pl)}</a>`
      );
      lines.push(`💿 <b>Rooms:</b> ${links.join(" · ")}`);
    }
    const gs = allGenres.slice(0, gLimit);
    if (gs.length > 0) {
      const links = gs.map(
        (g) => `<a href="${cleanBase}/genre/${encodeURIComponent(g)}">${escHtml(g)}</a>`
      );
      lines.push(`🏷 <b>Genres:</b> ${links.join(" · ")}`);
    }
    lines.push(`${footerBase}${dropLine}`);
    return lines.join("\n");
  };

  for (const [plLim, gLim, incAlb] of [
    [4, 4, true],
    [3, 3, true],
    [2, 2, false],
    [1, 1, false],
    [0, 0, false],
  ]) {
    const candidate = build(plLim, gLim, incAlb);
    if (candidate.length <= 1000) return candidate;
  }

  return `🎧 <b>${title}</b> — ${artist}\n${footerBase}${dropLine}`.slice(0, 1000);
}

function buildCatalogIndex(cat) {
  const tracksById = new Map();
  const tracksByMsgId = new Map();
  const playlistsByLower = new Map();
  const artistsByLower = new Map();
  const plNames = Array.isArray(cat.pl_names) ? cat.pl_names : [];
  const gNames = Array.isArray(cat.g_names) ? cat.g_names : [];

  if (Array.isArray(cat.t_rows)) {
    for (const r of cat.t_rows) {
      if (!Array.isArray(r)) continue;
      const msgId = String(r[1] ?? "");
      const tid = String(r[0] || `track_${msgId}`);
      const item = {
        id: tid,
        messageId: msgId,
        title: r[2] || "",
        artist: r[3] || "",
        album: r[4] || "",
        year: String(r[5] ?? ""),
        cover: unpackCoverUrl(r[7] || ""),
        playlists: (r[8] || []).map((i) => plNames[i]).filter(Boolean),
        genres: (r[9] || []).map((i) => gNames[i]).filter(Boolean),
      };
      tracksById.set(tid, item);
      if (msgId) tracksByMsgId.set(msgId, item);
    }
  } else if (Array.isArray(cat.tracks)) {
    for (const t of cat.tracks) {
      if (!t || !t.id) continue;
      const msgId = String(t.message_id ?? "");
      const tid = String(t.id);
      const item = {
        id: tid,
        messageId: msgId,
        title: t.title || "",
        artist: t.artist || "",
        album: t.album || "",
        year: String(t.year ?? ""),
        cover: unpackCoverUrl(t.cover_url || ""),
        playlists: Array.isArray(t.playlists) ? t.playlists.filter(Boolean) : [],
        genres: Array.isArray(t.genres) ? t.genres.filter(Boolean) : [],
      };
      tracksById.set(tid, item);
      if (msgId) tracksByMsgId.set(msgId, item);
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

  return { tracksById, tracksByMsgId, playlistsByLower, artistsByLower };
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
