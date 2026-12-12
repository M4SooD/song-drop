export async function onRequestGet(context) {
  const { env } = context;

  let botInfo = null;
  if (env.BOT_TOKEN) {
    try {
      const tgServer = (env.TG_BOT_API_URL || "https://api.telegram.org").replace(/\/+$/, "");
      const res = await fetch(`${tgServer}/bot${env.BOT_TOKEN}/getMe`, { signal: AbortSignal.timeout(5000) });
      const data = await res.json();
      if (data.ok) {
        botInfo = { username: data.result.username, first_name: data.result.first_name };
      }
    } catch (e) {}
  }

  return new Response(JSON.stringify({
    ok: true,
    bot_token_configured: Boolean(env.BOT_TOKEN),
    bot_reachable: Boolean(botInfo),
    bot_username: botInfo ? `@${botInfo.username}` : null,
    vault_chat_configured: Boolean(env.VAULT_CHAT_ID),
    kv_bound: Boolean(env.SONGDROP_KV),
    r2_bound: Boolean(env.R2_BUCKET),
    admin_configured: Boolean(env.ADMIN_SECRET || env.ADMIN_USER_ID)
  }, null, 2), {
    headers: { "Content-Type": "application/json" }
  });
}
