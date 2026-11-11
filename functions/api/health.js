export async function onRequestGet(context) {
  const { env } = context;

  let botInfo = null;
  if (env.BOT_TOKEN) {
    try {
      const res = await fetch(`https://api.telegram.org/bot${env.BOT_TOKEN}/getMe`);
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
    kv_bound: Boolean(env.POABM_KV)
  }, null, 2), {
    headers: { "Content-Type": "application/json" }
  });
}
