export async function onRequestGet(context) {
  const { env } = context;
  let tracks = [];
  if (env.POABM_KV) {
    try {
      const raw = await env.POABM_KV.get("new_tracks_list");
      if (raw) tracks = JSON.parse(raw);
    } catch (e) {}
  }
  return new Response(JSON.stringify({ ok: true, tracks }), {
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": "*",
      "Cache-Control": "no-store, no-cache, must-revalidate"
    }
  });
}
