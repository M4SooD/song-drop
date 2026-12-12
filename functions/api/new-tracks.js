export async function onRequestGet(context) {
  const { env } = context;
  let tracks = [];
  let overrides = null;

  if (env.SONGDROP_KV) {
    try {
      const [rawTracks, rawOverrides] = await Promise.all([
        env.SONGDROP_KV.get("new_tracks_list"),
        env.SONGDROP_KV.get("catalog_overrides")
      ]);
      if (rawTracks) tracks = JSON.parse(rawTracks);
      if (rawOverrides) overrides = JSON.parse(rawOverrides);
    } catch (e) {}
  }

  return new Response(JSON.stringify({
    ok: true,
    tracks,
    overrides: (overrides && overrides.track_overrides) ? overrides.track_overrides : {},
    hidden_playlists: (overrides && Array.isArray(overrides.hidden_playlists)) ? overrides.hidden_playlists : [],
    custom_playlists: (overrides && overrides.custom_playlists) ? overrides.custom_playlists : {}
  }), {
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "public, max-age=0, s-maxage=30, stale-while-revalidate=120"
    }
  });
}
