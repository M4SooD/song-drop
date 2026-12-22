function getAllowedOrigin(request, env) {
  const origin = request ? (request.headers.get("Origin") || "") : "";
  const reqOrigin = request ? (() => { try { return new URL(request.url).origin; } catch { return ""; } })() : "";
  const envOrigin = env && env.APP_URL ? String(env.APP_URL).replace(/\/+$/, "") : "";
  const fallback = envOrigin || reqOrigin || "https://poabm-music.pages.dev";
  if (!origin) return fallback;
  if (
    (envOrigin && origin === envOrigin) ||
    (reqOrigin && origin === reqOrigin) ||
    origin === "https://poabm-music.pages.dev" ||
    /^https:\/\/[a-z0-9-]+\.poabm-music\.pages\.dev$/i.test(origin) ||
    /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)
  ) {
    return origin;
  }
  return fallback;
}

export async function onRequestOptions(context) {
  return new Response(null, {
    headers: {
      "Access-Control-Allow-Origin": getAllowedOrigin(context && context.request, context && context.env),
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, x-admin-secret, x-telegram-init-data",
      "Vary": "Origin"
    }
  });
}

export async function onRequestGet(context) {
  const { request, env } = context;
  const respond = (obj, status = 200) => jsonResp(obj, status, request, env);
  const auth = await checkAuth(request, env);
  if (!auth.ok) {
    return respond({ ok: false, error: auth.error }, 401);
  }

  let overrides = { track_overrides: {}, hidden_playlists: [], custom_playlists: {} };
  let newTracks = [];

  if (env.SONGDROP_KV) {
    try {
      const [rawOverrides, rawNewTracks] = await Promise.all([
        env.SONGDROP_KV.get("catalog_overrides"),
        env.SONGDROP_KV.get("new_tracks_list")
      ]);
      if (rawOverrides) {
        const parsed = JSON.parse(rawOverrides);
        overrides = {
          track_overrides: parsed.track_overrides || {},
          hidden_playlists: Array.isArray(parsed.hidden_playlists) ? parsed.hidden_playlists : [],
          custom_playlists: parsed.custom_playlists || {}
        };
      }
      if (rawNewTracks) {
        newTracks = JSON.parse(rawNewTracks);
      }
    } catch (e) {}
  }

  return respond({
    ok: true,
    authenticated: true,
    admin: auth.admin,
    catalog_overrides: overrides,
    new_tracks: newTracks,
    kv_bound: Boolean(env.SONGDROP_KV),
    admin_user_id_configured: Boolean(env.ADMIN_USER_ID),
    admin_secret_configured: Boolean(env.ADMIN_SECRET)
  });
}

export async function onRequestPost(context) {
  const { request, env } = context;
  const respond = (obj, status = 200) => jsonResp(obj, status, request, env);
  const auth = await checkAuth(request, env);
  if (!auth.ok) {
    return respond({ ok: false, error: auth.error }, 401);
  }

  if (!env.SONGDROP_KV) {
    return respond({ ok: false, error: "Workers KV (SONGDROP_KV) is not bound" }, 500);
  }

  let body;
  try {
    body = await request.json();
  } catch (e) {
    return respond({ ok: false, error: "Invalid JSON body" }, 400);
  }

  const action = body.action;
  let overrides = { track_overrides: {}, hidden_playlists: [], custom_playlists: {} };
  try {
    const raw = await env.SONGDROP_KV.get("catalog_overrides");
    if (raw) {
      const p = JSON.parse(raw);
      overrides.track_overrides = p.track_overrides || {};
      overrides.hidden_playlists = Array.isArray(p.hidden_playlists) ? p.hidden_playlists : ["Made in Iran"];
      overrides.custom_playlists = p.custom_playlists || {};
    }
  } catch (e) {}

  if (action === "save_track_override") {
    const { track_id, playlists, genres, sub_filter, hidden, notes, cover_url, artist, title, album, year } = body;
    if (!track_id) return respond({ ok: false, error: "track_id required" }, 400);

    const prev = overrides.track_overrides[String(track_id)] || {};
    overrides.track_overrides[String(track_id)] = {
      ...prev,
      playlists: Array.isArray(playlists) ? playlists : (prev.playlists || []),
      genres: Array.isArray(genres) ? genres : (prev.genres || []),
      sub_filter: sub_filter !== undefined ? String(sub_filter).trim() : prev.sub_filter,
      hidden: hidden !== undefined ? Boolean(hidden) : Boolean(prev.hidden),
      cover_url: cover_url !== undefined ? (cover_url ? String(cover_url).trim() : undefined) : prev.cover_url,
      artist: artist ? String(artist).trim() : prev.artist,
      title: title ? String(title).trim() : prev.title,
      album: album !== undefined ? (album ? String(album).trim() : undefined) : prev.album,
      year: year !== undefined ? (year ? Number(year) : '') : prev.year,
      notes: notes !== undefined ? (notes || undefined) : prev.notes,
      updated_at: Date.now()
    };

    await env.SONGDROP_KV.put("catalog_overrides", JSON.stringify(overrides));
    return respond({ ok: true, track_id, override: overrides.track_overrides[String(track_id)] });
  }

  if (action === "save_batch_overrides") {
    const { track_ids, add_playlists, remove_playlists, sub_filter, set_sub_filter, hidden, add_genre, remove_genre } = body;
    if (!Array.isArray(track_ids) || track_ids.length === 0) {
      return respond({ ok: false, error: "track_ids array required" }, 400);
    }
    let updatedCount = 0;
    for (const tid of track_ids) {
      const sTid = String(tid);
      const current = overrides.track_overrides[sTid] || {};
      
      // Update playlists
      let pls = current.playlists ? [...current.playlists] : [];
      if (Array.isArray(add_playlists)) {
        for (const p of add_playlists) {
          if (p && !pls.includes(p)) pls.push(p);
        }
      }
      if (Array.isArray(remove_playlists)) {
        pls = pls.filter(p => !remove_playlists.includes(p));
      }

      // Update genres
      let gens = current.genres ? [...current.genres] : [];
      if (add_genre && !gens.includes(add_genre)) gens.push(add_genre);
      if (remove_genre) gens = gens.filter(g => g !== remove_genre);

      const entry = {
        ...current,
        playlists: pls,
        genres: gens,
        updated_at: Date.now()
      };

      if (set_sub_filter) {
        entry.sub_filter = (sub_filter || '').trim();
      }
      if (typeof hidden === 'boolean') {
        entry.hidden = hidden;
      }
      overrides.track_overrides[sTid] = entry;
      updatedCount++;
    }

    await env.SONGDROP_KV.put("catalog_overrides", JSON.stringify(overrides));
    return respond({ ok: true, count: updatedCount, overrides: overrides.track_overrides });
  }

  if (action === "reset_track_override") {
    const { track_id } = body;
    if (!track_id) return respond({ ok: false, error: "track_id required" }, 400);

    if (overrides.track_overrides && overrides.track_overrides[String(track_id)]) {
      delete overrides.track_overrides[String(track_id)];
      await env.SONGDROP_KV.put("catalog_overrides", JSON.stringify(overrides));
    }
    return respond({ ok: true, track_id });
  }

  if (action === "toggle_playlist_visibility") {
    const { playlist, hidden } = body;
    if (!playlist) return respond({ ok: false, error: "playlist name required" }, 400);

    const set = new Set(overrides.hidden_playlists || ["Made in Iran"]);
    if (hidden) {
      set.add(playlist);
    } else {
      set.delete(playlist);
    }
    overrides.hidden_playlists = Array.from(set);
    await env.SONGDROP_KV.put("catalog_overrides", JSON.stringify(overrides));
    return respond({ ok: true, hidden_playlists: overrides.hidden_playlists });
  }

  if (action === "save_custom_playlist") {
    const { name, desc, color, cover } = body;
    if (!name || typeof name !== "string") return respond({ ok: false, error: "Playlist name required" }, 400);

    overrides.custom_playlists[name.trim()] = {
      name: name.trim(),
      desc: desc ? desc.trim() : `Curated collection • ${name.trim()}`,
      color: color || "#1e293b",
      cover: cover || "/assets/logo.png",
      updated_at: Date.now()
    };
    await env.SONGDROP_KV.put("catalog_overrides", JSON.stringify(overrides));
    return respond({ ok: true, custom_playlists: overrides.custom_playlists });
  }

  if (action === "delete_custom_playlist") {
    const { name } = body;
    if (overrides.custom_playlists && overrides.custom_playlists[name]) {
      delete overrides.custom_playlists[name];
      await env.SONGDROP_KV.put("catalog_overrides", JSON.stringify(overrides));
    }
    return respond({ ok: true });
  }

  if (action === "delete_kv_track") {
    const { track_id } = body;
    if (!track_id) return respond({ ok: false, error: "track_id required" }, 400);

    const raw = await env.SONGDROP_KV.get("new_tracks_list");
    let list = raw ? JSON.parse(raw) : [];
    const origLen = list.length;
    list = list.filter(t => String(t.message_id) !== String(track_id) && String(t.id) !== String(track_id));
    await env.SONGDROP_KV.put("new_tracks_list", JSON.stringify(list));

    if (env.SONGDROP_KV.delete) {
      await env.SONGDROP_KV.delete(`meta_${track_id}`).catch(() => {});
      if (String(track_id).startsWith("v_")) {
        await env.SONGDROP_KV.delete(`meta_${String(track_id).slice(2)}`).catch(() => {});
      }
    }
    return respond({ ok: true, removed: origLen - list.length });
  }

  return respond({ ok: false, error: `Unknown action: ${action}` }, 400);
}

function timingSafeEqualStr(a, b) {
  if (typeof a !== "string" || typeof b !== "string" || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function checkAuth(request, env) {
  const secretHeader = request.headers.get("x-admin-secret");
  const authHeader = request.headers.get("authorization");
  const bearerToken = authHeader && authHeader.startsWith("Bearer ") ? authHeader.slice(7).trim() : null;
  const providedSecret = secretHeader || bearerToken;

  if (env.ADMIN_SECRET && providedSecret && timingSafeEqualStr(providedSecret, env.ADMIN_SECRET)) {
    return { ok: true, admin: { type: "secret", name: "Passcode Admin" } };
  }

  // Check 1-Tap Telegram web session token (Authorization: Bearer <token>) against ADMIN_USER_ID
  if (bearerToken && env.SONGDROP_KV && env.ADMIN_USER_ID) {
    try {
      const rawSession = await env.SONGDROP_KV.get(`user_session:${bearerToken}`);
      if (rawSession) {
        const session = JSON.parse(rawSession);
        if (session && session.user_id && String(session.user_id) === String(env.ADMIN_USER_ID)) {
          return {
            ok: true,
            admin: {
              type: "telegram_session",
              id: session.user_id,
              name: (session.user && session.user.first_name) || "Telegram Admin"
            }
          };
        }
      }
    } catch (e) {}
  }

  // Check Telegram initData verification (strictly requires ADMIN_USER_ID)
  const initData = request.headers.get("x-telegram-init-data");
  if (initData && env.BOT_TOKEN && env.ADMIN_USER_ID) {
    const tgUser = await verifyInitData(initData, env.BOT_TOKEN);
    if (tgUser && tgUser.id && String(tgUser.id) === String(env.ADMIN_USER_ID)) {
      return { ok: true, admin: { type: "telegram", id: tgUser.id, name: tgUser.first_name || tgUser.username || "Telegram Admin" } };
    }
  }

  return { ok: false, error: "Invalid admin passcode or unauthorized Telegram session" };
}

async function verifyInitData(initData, botToken) {
  if (!initData) return null;
  try {
    const params = new URLSearchParams(initData);
    const hash = params.get("hash");
    if (!hash) return null;

    params.delete("hash");
    const keys = Array.from(params.keys()).sort();
    const dataCheckString = keys.map(k => `${k}=${params.get(k)}`).join("\n");

    const enc = new TextEncoder();
    const secretKey = await crypto.subtle.importKey(
      "raw",
      enc.encode("WebAppData"),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const secretHash = await crypto.subtle.sign("HMAC", secretKey, enc.encode(botToken));

    const dataKey = await crypto.subtle.importKey(
      "raw",
      secretHash,
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["sign"]
    );
    const signature = await crypto.subtle.sign("HMAC", dataKey, enc.encode(dataCheckString));

    const computedHex = Array.from(new Uint8Array(signature))
      .map(b => b.toString(16).padStart(2, "0"))
      .join("");

    if (!timingSafeEqualStr(computedHex, hash)) return null;

    const authDate = Number(params.get("auth_date") || 0);
    if (!authDate || Math.abs(Math.floor(Date.now() / 1000) - authDate) > 86400) {
      return null;
    }

    const userJson = params.get("user");
    return userJson ? JSON.parse(userJson) : null;
  } catch (e) {
    return null;
  }
}

function jsonResp(obj, status = 200, request = null, env = null) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: {
      "Content-Type": "application/json",
      "Access-Control-Allow-Origin": getAllowedOrigin(request, env),
      "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
      "Access-Control-Allow-Headers": "Content-Type, Authorization, x-admin-secret, x-telegram-init-data",
      "Vary": "Origin"
    }
  });
}
