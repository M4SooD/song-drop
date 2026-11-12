// Proxy LRCLIB lyrics lookup via Cloudflare Edge so mobile/Telegram clients
// reach synced lyrics reliably with zero catalog bloat.
export async function onRequestGet({ request }) {
  const url = new URL(request.url);
  const artist = (url.searchParams.get("artist") || "").trim();
  const title = (url.searchParams.get("title") || "").trim();
  const duration = (url.searchParams.get("duration") || "").trim();

  if (!artist || !title) {
    return Response.json({ error: "Missing artist or title" }, { status: 400 });
  }

  const headers = { "User-Agent": "POABM-Music/1.0 (https://poabm-music.pages.dev)" };
  let found = null;

  try {
    const qs = new URLSearchParams({ artist_name: artist, track_name: title });
    if (duration) qs.set("duration", duration);
    const r = await fetch(`https://lrclib.net/api/get?${qs.toString()}`, { headers });
    if (r.ok) {
      const d = await r.json();
      if (d && (d.syncedLyrics || d.plainLyrics)) found = d;
    }
  } catch {}

  if (!found) {
    try {
      const sq = new URLSearchParams({ q: `${artist} ${title}` });
      const r2 = await fetch(`https://lrclib.net/api/search?${sq.toString()}`, { headers });
      if (r2.ok) {
        const arr = await r2.json();
        if (Array.isArray(arr) && arr.length > 0) {
          found = arr.find((x) => x.syncedLyrics) || arr.find((x) => x.plainLyrics) || null;
        }
      }
    } catch {}
  }

  return Response.json(
    found
      ? {
          syncedLyrics: found.syncedLyrics || null,
          plainLyrics: found.plainLyrics || null,
          trackName: found.trackName || title,
          artistName: found.artistName || artist,
        }
      : { empty: true },
    {
      headers: {
        "Cache-Control": "public, max-age=86400",
        "Access-Control-Allow-Origin": "*",
      },
    }
  );
}
