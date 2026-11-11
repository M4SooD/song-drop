export async function onRequestPost(context) {
  const { request, env } = context;
  if (!env.BOT_TOKEN) return new Response("OK", { status: 200 });

  const reqUrl = new URL(request.url);
  const appUrl = env.APP_URL || `${reqUrl.protocol}//${reqUrl.host}`;
  const tgApiBase = `https://api.telegram.org/bot${env.BOT_TOKEN}`;

  try {
    const update = await request.json();

    // 1. Handle direct messages to the bot
    if (update.message) {
      const msg = update.message;
      const chatId = msg.chat.id;
      const text = (msg.text || "").trim();

      // Helper for finding Vault chat ID by forwarding a message from Vault to bot
      if (msg.forward_origin && msg.forward_origin.chat) {
        const fwdChat = msg.forward_origin.chat;
        await sendMsg(tgApiBase, chatId, `Forwarded Chat ID:\n<code>${fwdChat.id}</code>\nTitle: ${fwdChat.title || ""}`);
        return new Response("OK", { status: 200 });
      }
      if (msg.forward_from_chat) {
        await sendMsg(tgApiBase, chatId, `Forwarded Chat ID:\n<code>${msg.forward_from_chat.id}</code>\nTitle: ${msg.forward_from_chat.title || ""}`);
        return new Response("OK", { status: 200 });
      }

      if (text === "/id") {
        await sendMsg(tgApiBase, chatId, `This chat ID is:\n<code>${chatId}</code>`);
        return new Response("OK", { status: 200 });
      }

      if (text.startsWith("/start")) {
        const welcome =
          `🎧 <b>Pictures of a Broken Mind</b>\n\n` +
          `Welcome to the 9-year music archive.\n` +
          `Browse 2,347 curated tracks, mood collections, and artist discographies directly inside Telegram.`;

        await fetch(`${tgApiBase}/sendMessage`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            chat_id: chatId,
            text: welcome,
            parse_mode: "HTML",
            reply_markup: {
              inline_keyboard: [
                [
                  {
                    text: "🎵 Open Music Player",
                    web_app: { url: appUrl }
                  }
                ],
                [
                  {
                    text: "📢 Telegram Channel",
                    url: "https://t.me/PicturesOfABrokenMind"
                  }
                ]
              ]
            }
          })
        });
      }
    }

    // 2. Handle channel posts (e.g., Vault ID check or new songs posted to main channel)
    if (update.channel_post) {
      const post = update.channel_post;
      const postText = (post.text || "").trim();

      if (postText === "/id") {
        await sendMsg(tgApiBase, post.chat.id, `Channel ID:\n<code>${post.chat.id}</code>`);
        return new Response("OK", { status: 200 });
      }

      // If posted in main channel with audio, cache file_id & record new track in KV
      if (post.audio && env.POABM_KV) {
        const channelUsername = (post.chat.username || "").toLowerCase();
        if (channelUsername === "picturesofabrokenmind" || String(post.chat.id) === String(env.CHANNEL_ID)) {
          await env.POABM_KV.put(`meta_${post.message_id}`, JSON.stringify({ fileId: post.audio.file_id, filePath: null, expiresAt: 0 }));
          await recordNewTrackInKV(env.POABM_KV, post);
        }
      }
    }

    return new Response("OK", { status: 200 });
  } catch (err) {
    return new Response("OK", { status: 200 });
  }
}

async function sendMsg(apiBase, chatId, text) {
  await fetch(`${apiBase}/sendMessage`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      chat_id: chatId,
      text,
      parse_mode: "HTML"
    })
  });
}

async function recordNewTrackInKV(kv, post) {
  try {
    const caption = post.caption || "";
    const artistMatch = caption.match(/Artist\s*:\s*(.+)/i);
    const songMatch = caption.match(/Song\s*:\s*(.+)/i);
    const albumMatch = caption.match(/Album\s*:\s*(.+)/i);

    const artist = artistMatch ? artistMatch[1].split("\n")[0].trim() : (post.audio.performer || "Unknown Artist");
    const title = songMatch ? songMatch[1].split("\n")[0].trim() : (post.audio.title || "Unknown Track");
    const album = albumMatch ? albumMatch[1].split("\n")[0].trim() : null;
    const dur = post.audio.duration || 0;
    const m = Math.floor(dur / 60);
    const s = dur % 60;
    const fmtDur = `${m < 10 ? "0" : ""}${m}:${s < 10 ? "0" : ""}${s}`;

    const newTrack = {
      id: `track_${post.message_id}`,
      message_id: post.message_id,
      artist,
      title,
      album,
      duration: dur,
      duration_formatted: fmtDur,
      genres: [],
      playlists: [],
      post_date: new Date(post.date * 1000).toISOString(),
      year: String(new Date(post.date * 1000).getFullYear()),
      telegram_url: `https://t.me/PicturesOfABrokenMind/${post.message_id}`,
      caption,
      cover_url: null
    };

    const existingRaw = await kv.get("new_tracks_list");
    const list = existingRaw ? JSON.parse(existingRaw) : [];
    if (!list.some(t => t.id === newTrack.id)) {
      list.unshift(newTrack);
      await kv.put("new_tracks_list", JSON.stringify(list.slice(0, 200)));
    }
  } catch (e) {}
}
