const BOT_HEALTH_CACHE_TTL_MS = 60_000;
let cachedBotHealth = { checkedAt: 0, botReachable: false, botUsername: null };

export async function onRequestGet(context) {
  const { env } = context;

  let botReachable = false;
  let botUsername = null;
  if (env && env.BOT_TOKEN) {
    const now = Date.now();
    if (now - cachedBotHealth.checkedAt < BOT_HEALTH_CACHE_TTL_MS) {
      botReachable = cachedBotHealth.botReachable;
      botUsername = cachedBotHealth.botUsername;
    } else {
      try {
        const tgServer = (env.TG_BOT_API_URL || "https://api.telegram.org").replace(/\/+$/, "");
        const res = await fetch(`${tgServer}/bot${env.BOT_TOKEN}/getMe`, {
          signal: AbortSignal.timeout(5000),
        });
        const data = await res.json();
        if (data && data.ok && data.result) {
          botReachable = true;
          botUsername = `@${data.result.username}`;
        }
      } catch (e) {}
      cachedBotHealth = { checkedAt: now, botReachable, botUsername };
    }
  }

  let kvOk = false;
  if (env && env.SONGDROP_KV) {
    try {
      await env.SONGDROP_KV.get("health_ping");
      kvOk = true;
    } catch (e) {
      kvOk = false;
    }
  }

  const healthy = kvOk && (!env?.BOT_TOKEN || botReachable);
  return new Response(
    JSON.stringify(
      {
        ok: healthy,
        status: healthy ? "healthy" : "degraded",
        kv_ok: kvOk,
        bot_reachable: botReachable,
        bot_username: botUsername,
      },
      null,
      2,
    ),
    {
      status: healthy ? 200 : 503,
      headers: {
        "Content-Type": "application/json",
        "Cache-Control": "no-store",
      },
    },
  );
}
