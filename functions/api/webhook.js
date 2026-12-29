import { timingSafeEqualStr } from "../_shared/auth.js";
import { escHtml, formatTelegramTrackCaption, unpackCoverUrl } from "../_shared/catalogMemo.js";

const INLINE_CATALOG_MEMO_TTL_MS = 300_000;
let inlineCatalogMemo = { loadedAt: 0, tracks: null };

async function getInlineCatalogTracks(env, appUrl) {
  const now = Date.now();
  if (inlineCatalogMemo.tracks && now - inlineCatalogMemo.loadedAt < INLINE_CATALOG_MEMO_TTL_MS) {
    return inlineCatalogMemo.tracks;
  }
  if (!env || !env.ASSETS) return [];
  try {
    const assetRes = await env.ASSETS.fetch(new Request(`${appUrl}/data/catalog.json`));
    if (!assetRes || !assetRes.ok) return [];
    const cat = await assetRes.json();
    let tracks = [];
    if (Array.isArray(cat.t_rows)) {
      const plNames = Array.isArray(cat.pl_names) ? cat.pl_names : [];
      const gNames = Array.isArray(cat.g_names) ? cat.g_names : [];
      const dailyOrder = new Map();
      if (Array.isArray(cat.daily_ids)) {
        cat.daily_ids.forEach((id, idx) => dailyOrder.set(String(id), idx));
      }
      tracks = [];
      for (const r of cat.t_rows) {
        if (!Array.isArray(r) || r[12]) continue; // skip hidden tracks
        const id = String(r[0] || `track_${r[1]}`);
        const title = String(r[2] || "Unknown Track");
        const artist = String(r[3] || "Unknown Artist");
        const album = String(r[4] || "");
        const year = String(r[5] ?? "");
        const cover = unpackCoverUrl(String(r[7] || ""));
        tracks.push({
          id,
          title,
          artist,
          album,
          year,
          playlists: (r[8] || []).map((i) => plNames[i]).filter(Boolean),
          genres: (r[9] || []).map((i) => gNames[i]).filter(Boolean),
          cover: cover.startsWith("https://") ? cover : "",
          haystack: `${title} ${artist} ${album}`.toLowerCase(),
          dailyRank: dailyOrder.has(id) ? dailyOrder.get(id) : 999999,
        });
      }
    } else if (Array.isArray(cat.tracks)) {
      tracks = cat.tracks
        .filter((t) => t && !t.hidden)
        .map((t) => {
          const id = String(t.id || `track_${t.message_id}`);
          const title = String(t.title || "Unknown Track");
          const artist = String(t.artist || "Unknown Artist");
          const album = String(t.album || "");
          const year = String(t.year ?? "");
          const cover = unpackCoverUrl(String(t.cover_url || ""));
          return {
            id,
            title,
            artist,
            album,
            year,
            playlists: Array.isArray(t.playlists) ? t.playlists.filter(Boolean) : [],
            genres: Array.isArray(t.genres) ? t.genres.filter(Boolean) : [],
            cover: cover.startsWith("https://") ? cover : "",
            haystack: `${title} ${artist} ${album}`.toLowerCase(),
            dailyRank: 999999,
          };
        });
    }
    inlineCatalogMemo = { loadedAt: now, tracks };
    return tracks;
  } catch {
    return [];
  }
}

async function handleInlineQuery(env, inlineQuery, tgApiBase, appUrl) {
  const queryId = inlineQuery && inlineQuery.id;
  if (!queryId) return;
  const rawQuery = String(inlineQuery.query || "").trim().toLowerCase();
  const baseUrl = String(appUrl || "").replace(/\/+$/, "");
  const fallbackThumb = `${baseUrl}/assets/icon-512.png?v=6`;
  const tracks = await getInlineCatalogTracks(env, baseUrl);

  let matched = [];
  if (!rawQuery) {
    matched = tracks
      .slice()
      .sort((a, b) => a.dailyRank - b.dailyRank)
      .slice(0, 15);
  } else {
    const tokens = rawQuery.split(/\s+/).filter(Boolean).slice(0, 6);
    for (const t of tracks) {
      if (tokens.every((tok) => t.haystack.includes(tok))) {
        matched.push(t);
        if (matched.length >= 15) break;
      }
    }
  }

  const results = matched.map((t) => {
    const dropUrl = `${baseUrl}/d/t/${encodeURIComponent(t.id)}`;
    const desc = t.album ? `${t.artist} · ${t.album}` : t.artist;
    return {
      type: "article",
      id: t.id.slice(0, 64),
      title: t.title.slice(0, 120),
      description: desc.slice(0, 160),
      thumbnail_url: t.cover || fallbackThumb,
      input_message_content: {
        message_text: formatTelegramTrackCaption(t, baseUrl, { includeDropUrl: true }),
        parse_mode: "HTML",
      },
      reply_markup: {
        inline_keyboard: [[{ text: "▶️ Listen on The Song Drop", url: dropUrl }]],
      },
    };
  });

  await fetch(`${tgApiBase}/answerInlineQuery`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(4000),
    body: JSON.stringify({
      inline_query_id: queryId,
      results,
      cache_time: 300,
      is_personal: false,
    }),
  }).catch(() => {});
}

export async function onRequestPost(context) {
  const { request, env } = context;
  if (!env.BOT_TOKEN) return new Response("OK", { status: 200 });

  const expectedSecret = env.TELEGRAM_WEBHOOK_SECRET || env.WEBHOOK_SECRET;
  if (!expectedSecret) {
    console.error("[webhook] TELEGRAM_WEBHOOK_SECRET is not configured");
    return new Response("Webhook secret not configured", { status: 503 });
  }
  const providedToken = request.headers.get("X-Telegram-Bot-Api-Secret-Token");
  if (!timingSafeEqualStr(providedToken, expectedSecret)) {
    return new Response("Unauthorized", { status: 401 });
  }

  const reqUrl = new URL(request.url);
  const appUrl = env.APP_URL || `${reqUrl.protocol}//${reqUrl.host}`;
  const tgServer = (env.TG_BOT_API_URL || "https://api.telegram.org").replace(/\/+$/, "");
  const tgApiBase = `${tgServer}/bot${env.BOT_TOKEN}`;

  try {
    const update = await request.json();

    // 0. Handle Telegram Inline Queries (@bot <query>)
    if (update.inline_query) {
      await handleInlineQuery(env, update.inline_query, tgApiBase, appUrl);
      return new Response("OK", { status: 200 });
    }

    // 1. Handle direct/private messages to the bot
    const dmOrGroup = update.message || update.edited_message;
    if (dmOrGroup) {
      const msg = dmOrGroup;
      const chatId = msg.chat.id;
      const text = (msg.text || "").trim();

      if (msg.chat.type === "private") {
        // Helper for finding Vault chat ID by forwarding a message from Vault to bot
        if (msg.forward_origin && msg.forward_origin.chat) {
          const fwdChat = msg.forward_origin.chat;
          await sendMsg(tgApiBase, chatId, `Forwarded Chat ID:\n<code>${escHtml(fwdChat.id)}</code>\nTitle: ${escHtml(fwdChat.title || "")}`);
          return new Response("OK", { status: 200 });
        }
        if (msg.forward_from_chat) {
          await sendMsg(tgApiBase, chatId, `Forwarded Chat ID:\n<code>${escHtml(msg.forward_from_chat.id)}</code>\nTitle: ${escHtml(msg.forward_from_chat.title || "")}`);
          return new Response("OK", { status: 200 });
        }

        if (text === "/id") {
          await sendMsg(tgApiBase, chatId, `This chat ID is:\n<code>${chatId}</code>`);
          return new Response("OK", { status: 200 });
        }

        if (text.startsWith("/start")) {
          const payload = text.slice(6).trim();
          // 1-Tap Web/PWA Telegram Connect handshake: /start auth_<token>
          if (payload && /^auth_[a-f0-9]{16,64}$/.test(payload) && env.SONGDROP_KV && msg.from && msg.from.id) {
            const authToken = payload.slice(5);
            const existing = await env.SONGDROP_KV.get(`auth_tok_${authToken}`);
            if (existing) {
              const tgUser = {
                id: Number(msg.from.id),
                first_name: String(msg.from.first_name || "").slice(0, 64),
                last_name: String(msg.from.last_name || "").slice(0, 64),
                username: String(msg.from.username || "").slice(0, 64),
                photo_url: `${appUrl}/api/auth/telegram?avatar=${msg.from.id}`,
                auth_date: Math.floor(Date.now() / 1000)
              };
              await env.SONGDROP_KV.put(
                `auth_tok_${authToken}`,
                JSON.stringify({ status: "ok", user: tgUser }),
                { expirationTtl: 300 }
              );
              const rawDisplayName = [tgUser.first_name, tgUser.last_name].filter(Boolean).join(" ") || "Collector";
              const displayName = rawDisplayName.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
              await fetch(`${tgApiBase}/sendMessage`, {
                method: "POST",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({
                  chat_id: chatId,
                  text: `✅ <b>Connected to The Song Drop!</b>\n\nSigned in as <b>${displayName}</b>.\nYou can return to your browser or PWA now — your collector profile is live.`,
                  parse_mode: "HTML",
                  reply_markup: {
                    inline_keyboard: [[{ text: "🎵 Open The Song Drop", web_app: { url: appUrl } }]]
                  }
                })
              });
              return new Response("OK", { status: 200 });
            }
          }
          let launchUrl = appUrl;
          if (payload) {
            const rawTrack = payload.trim();
            if (rawTrack && /^[a-zA-Z0-9_-]{2,64}$/.test(rawTrack)) {
              const normalizedTrack = rawTrack.startsWith("track_") ? rawTrack : `track_${rawTrack}`;
              launchUrl = `${appUrl}/?track=${encodeURIComponent(normalizedTrack)}`;
            }
          }
          const welcome =
            `🎧 <b>The Song Drop</b>\n\n` +
            `Your private vinyl-grade music vault — curated listening rooms, live sessions, synced lyrics, and timeless discoveries.\n\n` +
            `📱 <b>Install as an App (PWA):</b> Open in Safari or Chrome and tap <b>Add to Home Screen</b> for full background playback, offline-ready speed, and instant lock-screen controls.`;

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
                      text: payload ? "▶️ Play Shared Track" : "🎵 Open in Telegram",
                      web_app: { url: launchUrl }
                    }
                  ],
                  [
                    {
                      text: "🌐 Open Web / Install App (PWA)",
                      url: launchUrl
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
      } else if (env.VAULT_CHAT_ID && String(chatId) === String(env.VAULT_CHAT_ID)) {
        // Handle supergroup Vault uploads/edits cleanly
        await handleChannelOrVaultPost(env, msg, tgApiBase, Boolean(update.edited_message), context.waitUntil);
      }
    }

    // 2. Handle channel posts & edits (main channel OR private channel Vault)
    const post = update.channel_post || update.edited_channel_post;
    if (post) {
      await handleChannelOrVaultPost(env, post, tgApiBase, Boolean(update.edited_channel_post), context.waitUntil);
    }

    return new Response("OK", { status: 200 });
  } catch (err) {
    console.error("[webhook] unhandled error:", err);
    return new Response("OK", { status: 200 });
  }
}

async function handleChannelOrVaultPost(env, post, tgApiBase, isEdit, waitUntil) {
  if (post.from && post.from.is_bot) return;

  const channelUsername = (post.chat.username || "").toLowerCase();
  const isMainChannel = channelUsername === "picturesofabrokenmind" || String(post.chat.id) === String(env.CHANNEL_ID);
  const isVault = !isMainChannel && env.VAULT_CHAT_ID && String(post.chat.id) === String(env.VAULT_CHAT_ID);

  const postText = (post.text || "").trim();
  if (!isEdit && postText === "/id") {
    await sendMsg(tgApiBase, post.chat.id, `Channel ID:\n<code>${post.chat.id}</code>`);
    return;
  }

  // Admin management commands inside Vault only
  if (!isEdit && isVault && env.SONGDROP_KV && postText.startsWith("/")) {
    if (await handleVaultCommand(env.SONGDROP_KV, post, postText, tgApiBase)) {
      return;
    }
  }

  const audioMedia = post.audio || (post.document && (post.document.mime_type || "").startsWith("audio/") ? post.document : null);
  if (!audioMedia || !env.SONGDROP_KV) return;
  if (!isMainChannel && !isVault) return;

  const msgKey = isVault ? `v_${post.message_id}` : post.message_id;
  const metaVal = {
    fileId: audioMedia.file_id,
    filePath: null,
    expiresAt: 0,
    fileSize: audioMedia.file_size || null
  };

  await env.SONGDROP_KV.put(`meta_${msgKey}`, JSON.stringify(metaVal));
  const recordPromise = recordNewTrackInKV(env.SONGDROP_KV, { ...post, audio: audioMedia }, isVault);
  if (typeof waitUntil === "function") {
    waitUntil(recordPromise);
  } else {
    await recordPromise;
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

const FEMALE_ARTISTS = [
  "london grammar", "angel olsen", "phoebe bridgers", "alexandra savior",
  "laura marling", "mitski", "portishead", "mazzy star", "billie eilish",
  "lorde", "karen o", "ex:re", "lykke li", "fka twigs", "anika", "ghostly kisess",
  "ghostly kisses", "holly miranda", "grimes", "adele", "st. vincent",
  "julia jacklin", "alice phoebe lou", "julien baker", "goldfrapp", "sloppy jane",
  "men i trust", "lingua ignota", "big thief", "björk", "bjork", "lana del rey",
  "clairo", "laufey", "beabadoobee", "japanese breakfast", "ethel cain",
  "lucy dacus", "jessica pratt", "fiona apple", "beth gibbons", "aurora",
  "nilüfer yanya", "weyes blood", "the marías", "kali uchis", "ichiko aoba",
  "adrianne lenker", "natalia lafourcade", "charlotte gainsbourg", "róisín murphy",
  "pinkpantheress", "lady gaga", "magdalena bay", "little dragon", "little simz",
  "florence + the machine", "cat power", "christine and the queens",
  "slowdive", "alvvays", "beach house", "chelsea wolfe", "poppy", "joan baez",
  "nina simone", "ella fitzgerald", "sade", "dinah washington", "etta james",
  "roberta flack", "joni james", "joni mitchell", "sza", "jorja smith", "kelela",
  "rina sawayama", "sharon van etten", "spellling", "the last dinner party",
  "lambrini girls", "anna calvi", "amanda palmer", "pj harvey", "tsar b",
  "the dø", "iamthemorning", "darya dadvar", "sevdaliza", "agnes obel",
  "emiliana torrini", "susanne sundfør", "regina spektor", "feist", "tori amos",
  "kate bush", "marissa nadler", "emma ruth rundle"
];

const GENRE_MAP = {
  indierock: "Indie Rock", indie: "Indie Rock", poprock: "Indie Rock",
  alternativerock: "Alternative Rock", alternative: "Alternative Rock", softrock: "Alternative Rock", rock: "Alternative Rock",
  indiepop: "Indie Pop", bedroompop: "Indie Pop", jazzpop: "Indie Pop", pop: "Indie Pop",
  progressiverock: "Progressive Rock", brutalprog: "Progressive Rock", symphonicrock: "Progressive Rock",
  artrock: "Art Rock", experimentalrock: "Art Rock", pianorock: "Art Rock",
  triphop: "Trip-Hop", downtempo: "Trip-Hop",
  hiphop: "Hip-Hop", conscioushiphop: "Hip-Hop", alternativehiphop: "Hip-Hop",
  southernhiphop: "Hip-Hop", westhiphip: "Hip-Hop", westcoasthiphop: "Hip-Hop",
  gangstarap: "Hip-Hop", jazzrap: "Hip-Hop", darktrap: "Hip-Hop", rapfars: "Hip-Hop", ukhiphop: "Hip-Hop",
  artpop: "Art Pop", progressivepop: "Art Pop",
  baroquepop: "Chamber & Art Pop", chamberpop: "Chamber & Art Pop",
  indiefolk: "Indie Folk", folk: "Indie Folk", contemporaryfolk: "Indie Folk", chamberfolk: "Indie Folk", folkpop: "Indie Folk",
  singersongwriter: "Singer-Songwriter", acoustic: "Singer-Songwriter",
  neoclassical: "Neo-Classical", modernclassical: "Neo-Classical", classical: "Neo-Classical", piano: "Neo-Classical",
  electronic: "Electronic & Dance", electronica: "Electronic & Dance", eelectronica: "Electronic & Dance",
  indieelectronic: "Electronic & Dance", indietronica: "Electronic & Dance", deephouse: "Electronic & Dance",
  funkyhouse: "Electronic & Dance", electrohouse: "Electronic & Dance", progressivehouse: "Electronic & Dance",
  stutterhouse: "Electronic & Dance", nudisco: "Electronic & Dance", frenchtouch: "Electronic & Dance",
  dancepop: "Electronic & Dance", electrowave: "Electronic & Dance", electronicrock: "Electronic & Dance",
  eelectronicrock: "Electronic & Dance", afrobeat: "Electronic & Dance",
  dreampop: "Dream Pop & Shoegaze", shoegaze: "Dream Pop & Shoegaze", blackgaze: "Dream Pop & Shoegaze",
  psychedelicrock: "Psychedelic", neopsychedelia: "Psychedelic", psychedelicpop: "Psychedelic",
  psychedelia: "Psychedelic", sampledelia: "Psychedelic", psychedelicsoul: "Psychedelic",
  britpop: "Britpop",
  synthpop: "Synth-Pop", electropop: "Synth-Pop", synthfunk: "Synth-Pop",
  vocaljazz: "Jazz & Blues", jazz: "Jazz & Blues", souljazz: "Jazz & Blues", jazzfusion: "Jazz & Blues",
  indiejazz: "Jazz & Blues", bossanova: "Jazz & Blues", blues: "Jazz & Blues",
  bluesrock: "Blues & Classic Rock",
  boogierock: "Garage & Hard Rock", funkrock: "Garage & Hard Rock", hardrock: "Garage & Hard Rock",
  garagerock: "Garage & Hard Rock", garagepunk: "Garage & Hard Rock", punkrock: "Garage & Hard Rock",
  surfpunk: "Garage & Hard Rock", grunge: "Garage & Hard Rock", glamrock: "Garage & Hard Rock",
  postrock: "Post-Rock & Ambient", ambient: "Post-Rock & Ambient",
  rnb: "R&B & Soul", neosoul: "R&B & Soul", contemporaryrnb: "R&B & Soul",
  alternativernb: "R&B & Soul", smoothsoul: "R&B & Soul", popsoul: "R&B & Soul",
  postpunk: "Post-Punk", postpunkrevival: "Post-Punk", dancepunkrevival: "Post-Punk",
  progressivemetal: "Metal & Heavy", alternativemetal: "Metal & Heavy", stonermetal: "Metal & Heavy",
  gothicmetal: "Metal & Heavy", posthardcore: "Metal & Heavy",
  slowcore: "Slowcore",
  soundtracks: "Soundtracks & Scores", ost: "Soundtracks & Scores"
};

const PLAYLIST_HASHTAGS = {
  "#tearsofsolitude": "Tears of Solitude",
  "#melancholicmuses": "Melancholic Muses",
  "#heartstrings": "Heartstrings",
  "#modernserenity": "Modern Serenity",
  "#feelpeace": "Feel Peace",
  "#ironpulse": "Iron Pulse",
  "#tripthelightfantastic": "Trip The Light Fantastic",
  "#housemusicallnightlong": "Trip The Light Fantastic",
  "#theprogpassage": "The Prog Passage",
  "#progstation": "The Prog Passage",
  "#coverversions": "Cover Versions",
  "#madeiniran": "Persian Indie & Alt",
  "#persianclassics": "Persian Classics",
  "#persianindie": "Persian Indie & Alt",
  "#persianrap": "Persian Rap",
  "#soundtracks": "Soundtracks",
  "#ost": "Soundtracks",
  "#jupiterjazz": "Jupiter Jazz",
  "#ragingriffs": "Raging Riffs",
  "#fokingguitarriffs": "Raging Riffs",
  "#hiphophustle": "Hip-Hop Hustle",
  "#hiphopheartache": "Hip-Hop Heartache",
  "#rhythmandblues": "Rhythm & Blues",
  "#chansons": "Chansons",
  "#latenighthalkharab": "Late Night Hal Kharab",
  "#ohsuchaspring": "Oh Such A Spring",
  "#sweetsong": "Sweet Song",
  "#loudplaces": "Loud Places",
  "#2000s": "2000s Highlights",
  "#2000shighlights": "2000s Highlights",
  "#90s": "90s Highlights",
  "#90shighlights": "90s Highlights",
  "#80s": "80s & Earlier",
  "#80shighlights": "80s & Earlier",
  "#80sandearlier": "80s & Earlier"
};

function isFemaleArtist(artistStr) {
  const lower = (artistStr || "").toLowerCase();
  return FEMALE_ARTISTS.some(fa => lower.includes(fa));
}

function normalizePlaylistName(name) {
  const trimmed = (name || "").trim();
  if (!trimmed || trimmed.startsWith("http") || trimmed.startsWith("@")) return null;
  const yrMatch = trimmed.match(/^(20\d{2})\s+highlights?$/i);
  if (yrMatch) return `${yrMatch[1]} Highlights`;
  return trimmed;
}

function extractTrackTaxonomy(post) {
  const caption = post.caption || "";
  const entities = post.caption_entities || [];

  const artistMatch = caption.match(/Artist\s*:\s*(.+)/i);
  const songMatch = caption.match(/Song\s*:\s*(.+)/i);
  const albumMatch = caption.match(/Album\s*:\s*(.+)/i);

  const artist = artistMatch ? artistMatch[1].split("\n")[0].trim() : (post.audio.performer || "Unknown Artist");
  const title = songMatch ? songMatch[1].split("\n")[0].trim() : (post.audio.title || "Unknown Track");
  const album = albumMatch ? albumMatch[1].split("\n")[0].trim() : null;

  const explicitPlaylists = new Set();
  let spotifyUrl = null;

  // 1. Extract clickable Spotify links & playlist names from Telegram caption entities
  for (const ent of entities) {
    const seg = caption.slice(ent.offset, ent.offset + ent.length).trim();
    if (ent.type === "text_link" && ent.url && ent.url.includes("spotify.com")) {
      if (!spotifyUrl) spotifyUrl = ent.url;
      if (!seg.startsWith("@") && seg.length > 2) {
        for (const p of seg.split("|")) {
          const clean = normalizePlaylistName(p);
          if (clean) explicitPlaylists.add(clean);
        }
      }
    } else if (ent.type === "url" && seg.includes("spotify.com") && !spotifyUrl) {
      spotifyUrl = seg;
    }
  }

  // 2. Extract plain text Playlist: ... lines
  const plRegex = /Playlist\s*:\s*\[?([^\]\r\n]+)\]?/gi;
  let pm;
  while ((pm = plRegex.exec(caption)) !== null) {
    const cleanPl = pm[1].replace(/\[.*?\]\(.*?\)/g, "").split("(")[0].trim();
    for (const p of cleanPl.split("|")) {
      const clean = normalizePlaylistName(p);
      if (clean) explicitPlaylists.add(clean);
    }
  }

  // 3. Extract raw & canonical genres from Genre: lines and #hashtags
  const rawGenres = new Set();
  const genRegex = /Genre\s*:\s*(#?\w+)/gi;
  let gm;
  while ((gm = genRegex.exec(caption)) !== null) {
    rawGenres.add(gm[1].replace(/^#/, "").toLowerCase());
  }

  const hashtags = (caption.match(/#\w+/g) || []).map(h => h.toLowerCase());
  for (const ht of hashtags) {
    const cleanHt = ht.slice(1);
    if (GENRE_MAP[cleanHt]) rawGenres.add(cleanHt);
    if (PLAYLIST_HASHTAGS[ht]) explicitPlaylists.add(PLAYLIST_HASHTAGS[ht]);
    const hlMatch = ht.match(/^#(20\d{2})highlights?$/);
    if (hlMatch) explicitPlaylists.add(`${hlMatch[1]} Highlights`);
  }

  const canonicalGenres = new Set();
  for (const rg of rawGenres) {
    if (GENRE_MAP[rg]) canonicalGenres.add(GENRE_MAP[rg]);
  }

  // 4. Legacy Mood Hashtag Rules (#SadnessTime, #HappySad, #AutumnPlaylist, #Dope, #CheerUp)
  if (hashtags.includes("#sadnesstime")) {
    explicitPlaylists.add(isFemaleArtist(artist) ? "Melancholic Muses" : "Tears of Solitude");
  }
  if (hashtags.includes("#happysad")) {
    explicitPlaylists.add("Heartstrings");
  }
  if (hashtags.includes("#autumnplaylist")) {
    explicitPlaylists.add(isFemaleArtist(artist) ? "Melancholic Muses" : "Heartstrings");
  }
  if (hashtags.includes("#dope")) {
    const has = arr => arr.some(g => rawGenres.has(g));
    if (has(["rnb", "alternativernb", "neosoul", "contemporaryrnb"])) {
      explicitPlaylists.add("Rhythm & Blues");
    } else if (has(["psychedelicpop", "indiepop"])) {
      explicitPlaylists.add("Trip The Light Fantastic");
    } else {
      explicitPlaylists.add("Hip-Hop Hustle");
    }
  }
  if (hashtags.includes("#cheerup")) {
    const rockSet = new Set(["indierock", "alternativerock", "hardrock", "garagerock", "punkrock", "psychedelicrock", "artrock", "progressiverock", "bluesrock", "glamrock", "postpunk", "funkrock", "surfpunk", "postpunkrevival", "experimentalrock", "neopsychedelia"]);
    const hipSet = new Set(["hiphop", "ukhiphop", "alternativehiphop"]);
    const rnbSet = new Set(["rnb", "contemporaryrnb", "neosoul"]);
    if ([...hipSet].some(g => rawGenres.has(g))) {
      explicitPlaylists.add("Hip-Hop Hustle");
    } else if ([...rnbSet].some(g => rawGenres.has(g))) {
      explicitPlaylists.add("Rhythm & Blues");
    } else if ([...rockSet].some(g => rawGenres.has(g))) {
      explicitPlaylists.add("Iron Pulse");
    } else {
      explicitPlaylists.add("Trip The Light Fantastic");
    }
  }

  return {
    artist,
    title,
    album,
    genres: [...canonicalGenres].sort(),
    playlists: [...explicitPlaylists].sort(),
    spotify_url: spotifyUrl
  };
}

function cleanQueryPart(s) {
  return (s || "")
    .replace(/[\(\[\{].*?[\)\]\}]/g, "")
    .replace(/\b(feat\.?|ft\.?|with|&)\b.*/i, "")
    .trim();
}

function wordsMatch(expected, actual) {
  if (!expected || !actual) return false;
  const eWords = expected.toLowerCase().match(/[a-z0-9\u0600-\u06FF]+/g) || [];
  const aSet = new Set(actual.toLowerCase().match(/[a-z0-9\u0600-\u06FF]+/g) || []);
  if (eWords.length === 0) return actual.toLowerCase().includes(expected.toLowerCase());
  return eWords.some(w => aSet.has(w));
}

async function fetchCoverArt(artist, title) {
  const qArt = cleanQueryPart(artist);
  const qTitle = cleanQueryPart(title);
  if (!qTitle || qTitle === "Unknown Track" || !qArt || qArt === "Unknown Artist") return null;

  const opts = {
    signal: AbortSignal.timeout(2500),
    headers: { "User-Agent": "Mozilla/5.0" }
  };
  const q = encodeURIComponent(`${qArt} ${qTitle}`.trim());

  // 1. Try Deezer public search first (matches fetch_artwork.py word matching)
  try {
    const dzRes = await fetch(`https://api.deezer.com/search?q=${q}&limit=3`, opts);
    if (dzRes.ok) {
      const dzData = await dzRes.json();
      for (const item of (dzData.data || [])) {
        if (wordsMatch(qArt, item.artist?.name) && wordsMatch(qTitle, item.title)) {
          return item.album?.cover_big || item.album?.cover_medium || item.album?.cover || null;
        }
      }
    }
  } catch (e) {}

  // 2. Fallback to iTunes Search API
  try {
    const itRes = await fetch(`https://itunes.apple.com/search?term=${q}&entity=song&limit=3`, opts);
    if (itRes.ok) {
      const itData = await itRes.json();
      for (const item of (itData.results || [])) {
        if (wordsMatch(qArt, item.artistName) && wordsMatch(qTitle, item.trackName)) {
          if (item.artworkUrl100) {
            return item.artworkUrl100.replace("100x100bb", "500x500bb");
          }
        }
      }
    }
  } catch (e) {}

  return null;
}

function normalizeTrackKey(artist, title) {
  const clean = s => (s || "")
    .toLowerCase()
    .replace(/[\(\[\{].*?[\)\]\}]/g, "")
    .replace(/[^a-z0-9\u0600-\u06FF]/g, "");
  return `${clean(artist)}:::${clean(title)}`;
}

async function handleVaultCommand(kv, post, postText, tgApiBase) {
  const parts = postText.split(/\s+/);
  const cmd = parts[0].split("@")[0].toLowerCase();
  if (!["/del", "/clean_dupes", "/list_new"].includes(cmd)) return false;

  const raw = await kv.get("new_tracks_list");
  const list = raw ? JSON.parse(raw) : [];

  if (cmd === "/list_new") {
    if (list.length === 0) {
      await sendMsg(tgApiBase, post.chat.id, "No new tracks in KV yet.");
      return true;
    }
    const lines = list.slice(0, 15).map(t =>
      `• <code>${escHtml(t.message_id)}</code> — ${escHtml(t.artist)} - ${escHtml(t.title)}`
    );
    await sendMsg(tgApiBase, post.chat.id, `<b>Latest KV Tracks (${list.length}):</b>\n${lines.join("\n")}\n\nTo remove one: <code>/del ID</code>`);
    return true;
  }

  if (cmd === "/clean_dupes") {
    const seen = new Set();
    const kept = [];
    let removed = 0;
    for (const t of list) {
      const k = normalizeTrackKey(t.artist, t.title);
      if (k !== ":::" && seen.has(k)) {
        removed++;
        if (kv.delete) await kv.delete(`meta_${t.message_id}`).catch(() => {});
      } else {
        seen.add(k);
        kept.push(t);
      }
    }
    await kv.put("new_tracks_list", JSON.stringify(kept));
    await sendMsg(tgApiBase, post.chat.id, `Cleaned <b>${removed}</b> duplicate(s). Remaining KV tracks: <b>${kept.length}</b>.`);
    return true;
  }

  if (cmd === "/del") {
    let targetArg = (parts[1] || "").replace(/^track_/, "");
    if (!targetArg && post.reply_to_message) {
      targetArg = `v_${post.reply_to_message.message_id}`;
    }
    if (!targetArg) {
      await sendMsg(tgApiBase, post.chat.id, "Reply to a track with <code>/del</code> or pass an ID like <code>/del v_12</code>.");
      return true;
    }
    const idx = list.findIndex(t =>
      String(t.message_id) === targetArg ||
      (post.reply_to_message && String(t.message_id) === String(post.reply_to_message.message_id))
    );
    if (idx === -1) {
      await sendMsg(tgApiBase, post.chat.id, `Track <code>${escHtml(targetArg)}</code> not found in KV list.`);
      return true;
    }
    const [removedItem] = list.splice(idx, 1);
    await kv.put("new_tracks_list", JSON.stringify(list));
    if (kv.delete) await kv.delete(`meta_${removedItem.message_id}`).catch(() => {});
    await sendMsg(tgApiBase, post.chat.id, `Deleted <b>${escHtml(removedItem.artist)} - ${escHtml(removedItem.title)}</b> (<code>${escHtml(removedItem.message_id)}</code>).`);
    return true;
  }

  return false;
}

async function recordNewTrackInKV(kv, post, isVault = false) {
  try {
    const meta = extractTrackTaxonomy(post);
    const dur = post.audio.duration || 0;
    const m = Math.floor(dur / 60);
    const s = dur % 60;
    const fmtDur = `${m < 10 ? "0" : ""}${m}:${s < 10 ? "0" : ""}${s}`;

    const existingRaw = await kv.get("new_tracks_list");
    const list = existingRaw ? JSON.parse(existingRaw) : [];
    const msgKey = isVault ? `v_${post.message_id}` : post.message_id;
    const trackId = `track_${msgKey}`;
    const normKey = normalizeTrackKey(meta.artist, meta.title);

    const prev = list.find(t => t.id === trackId)
      || (normKey !== ":::" ? list.find(t => normalizeTrackKey(t.artist, t.title) === normKey) : null);

    let coverUrl = null;
    if (prev && prev.cover_url && prev.artist === meta.artist && prev.title === meta.title) {
      coverUrl = prev.cover_url;
    } else {
      coverUrl = await fetchCoverArt(meta.artist, meta.title);
    }

    const postIso = new Date(post.date * 1000).toISOString();
    const newTrack = {
      id: trackId,
      message_id: msgKey,
      artist: meta.artist,
      title: meta.title,
      album: meta.album,
      duration: dur,
      duration_formatted: fmtDur,
      genres: meta.genres,
      playlists: meta.playlists,
      post_date: postIso,
      year: String(new Date(post.date * 1000).getFullYear()),
      spotify_url: meta.spotify_url,
      telegram_url: isVault
        ? "https://t.me/PicturesOfABrokenMind"
        : `https://t.me/PicturesOfABrokenMind/${post.message_id}`,
      app_only: isVault,
      caption: post.caption || "",
      cover_url: coverUrl
    };

    const filtered = [];
    for (const t of list) {
      if (t.id === trackId) continue;
      if (normKey !== ":::" && normalizeTrackKey(t.artist, t.title) === normKey) {
        if (kv.delete) await kv.delete(`meta_${t.message_id}`).catch(() => {});
        continue;
      }
      filtered.push(t);
    }
    filtered.unshift(newTrack);

    filtered.sort((a, b) => {
      const tDiff = (Date.parse(b.post_date) || 0) - (Date.parse(a.post_date) || 0);
      if (tDiff !== 0) return tDiff;
      return String(b.message_id).localeCompare(String(a.message_id), undefined, { numeric: true });
    });
    await kv.put("new_tracks_list", JSON.stringify(filtered.slice(0, 1000)));
  } catch (e) {
    console.error("[webhook] recordNewTrackInKV failed:", e);
  }
}
