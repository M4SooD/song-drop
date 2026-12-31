import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { onRequest as streamHandler } from "../functions/api/stream.js";
import { onRequestGet as coverGet, onRequestOptions as coverOptions } from "../functions/api/cover.js";
import { onRequestGet as adminGet, onRequestPost as adminPost } from "../functions/api/admin.js";
import { onRequestPost as sendTrackPost } from "../functions/api/send-track.js";
import { onRequestGet as dropTrackGet } from "../functions/d/t/[id].js";
import { onRequestGet as dropOgGet } from "../functions/d/og.js";
import { onRequestGet as tgAuthGet, onRequestPost as tgAuthPost } from "../functions/api/auth/telegram.js";
import { onRequestGet as userSyncGet, onRequestPut as userSyncPut, onRequestDelete as userSyncDelete } from "../functions/api/user/sync.js";
import { onRequestPost as webhookPost } from "../functions/api/webhook.js";
import { onRequestGet as healthGet } from "../functions/api/health.js";
import { onRequestGet as newTracksGet } from "../functions/api/new-tracks.js";
import { onRequestGet as lyricsGet } from "../functions/api/lyrics.js";

function createMemoryKv(initial = {}) {
  const store = new Map(Object.entries(initial));
  return {
    async get(key) { return store.has(key) ? store.get(key) : null; },
    async put(key, val) { store.set(key, String(val)); },
    async delete(key) { store.delete(key); }
  };
}

async function signTelegramInitData({ botToken, user, authDate }) {
  const params = new URLSearchParams();
  params.set("auth_date", String(authDate));
  params.set("user", JSON.stringify(user));
  const keys = Array.from(params.keys()).sort();
  const dataCheckString = keys.map(k => `${k}=${params.get(k)}`).join("\n");

  const enc = new TextEncoder();
  const secretKey = await crypto.subtle.importKey("raw", enc.encode("WebAppData"), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const secretHash = await crypto.subtle.sign("HMAC", secretKey, enc.encode(botToken));
  const dataKey = await crypto.subtle.importKey("raw", secretHash, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", dataKey, enc.encode(dataCheckString));
  const hash = Array.from(new Uint8Array(sig)).map(b => b.toString(16).padStart(2, "0")).join("");
  params.set("hash", hash);
  return params.toString();
}

test("stream.js handles CORS OPTIONS preflight with Range header", async () => {
  const req = new Request("https://example.com/api/stream", { method: "OPTIONS" });
  const res = await streamHandler({ request: req, env: {} });
  assert.equal(res.status, 204);
  assert.equal(res.headers.get("Access-Control-Allow-Headers"), "Range");
});

test("stream.js rejects missing or invalid msg_id with 400", async () => {
  const res1 = await streamHandler({
    request: new Request("https://example.com/api/stream"),
    env: { BOT_TOKEN: "t", VAULT_CHAT_ID: "-1001" }
  });
  assert.equal(res1.status, 400);

  const res2 = await streamHandler({
    request: new Request("https://example.com/api/stream?msg_id=../etc/passwd"),
    env: { BOT_TOKEN: "t", VAULT_CHAT_ID: "-1001" }
  });
  assert.equal(res2.status, 400);
});

test("stream.js fails with 500 when server config is incomplete", async () => {
  const res = await streamHandler({
    request: new Request("https://example.com/api/stream?msg_id=v_1234"),
    env: {}
  });
  assert.equal(res.status, 500);
});

test("cover.js enforces HTTPS and strict CDN host allowlist (SSRF protection)", async () => {
  const optRes = await coverOptions();
  assert.equal(optRes.status, 204);

  const missing = await coverGet({ request: new Request("https://example.com/api/cover"), waitUntil() {} });
  assert.equal(missing.status, 400);

  const evilHost = await coverGet({
    request: new Request("https://example.com/api/cover?url=" + encodeURIComponent("https://169.254.169.254/latest/meta-data")),
    waitUntil() {}
  });
  assert.equal(evilHost.status, 403);

  const nonHttps = await coverGet({
    request: new Request("https://example.com/api/cover?url=" + encodeURIComponent("http://cdn-images.dzcdn.net/images/cover/abc.jpg")),
    waitUntil() {}
  });
  assert.equal(nonHttps.status, 403);
});

test("admin.js rejects unauthenticated requests and accepts valid secret", async () => {
  const kv = createMemoryKv({
    catalog_overrides: JSON.stringify({ track_overrides: { "1": { hidden: true } }, hidden_playlists: [] })
  });
  const env = { ADMIN_SECRET: "super-secret-123", BOT_TOKEN: "123:abc", ADMIN_USER_ID: "42", SONGDROP_KV: kv };

  const unauth = await adminGet({ request: new Request("https://example.com/api/admin"), env });
  assert.equal(unauth.status, 401);

  const auth = await adminGet({
    request: new Request("https://example.com/api/admin", { headers: { "x-admin-secret": "super-secret-123" } }),
    env
  });
  assert.equal(auth.status, 200);
  const body = await auth.json();
  assert.equal(body.ok, true);
  assert.equal(body.catalog_overrides.track_overrides["1"].hidden, true);
});

test("admin.js verifies Telegram HMAC-SHA256 initData and rejects expired auth_date", async () => {
  const botToken = "999999:test_bot_token";
  const env = { BOT_TOKEN: botToken, ADMIN_USER_ID: "777", SONGDROP_KV: createMemoryKv() };
  const nowSec = Math.floor(Date.now() / 1000);

  const validInitData = await signTelegramInitData({
    botToken,
    user: { id: 777, first_name: "Masood" },
    authDate: nowSec - 60
  });
  const okRes = await adminGet({
    request: new Request("https://example.com/api/admin", { headers: { "x-telegram-init-data": validInitData } }),
    env
  });
  assert.equal(okRes.status, 200);

  const expiredInitData = await signTelegramInitData({
    botToken,
    user: { id: 777, first_name: "Masood" },
    authDate: nowSec - 90000
  });
  const expRes = await adminGet({
    request: new Request("https://example.com/api/admin", { headers: { "x-telegram-init-data": expiredInitData } }),
    env
  });
  assert.equal(expRes.status, 401);

  const wrongUserInitData = await signTelegramInitData({
    botToken,
    user: { id: 888, first_name: "Other" },
    authDate: nowSec - 10
  });
  const wrongRes = await adminPost({
    request: new Request("https://example.com/api/admin", {
      method: "POST",
      headers: { "x-telegram-init-data": wrongUserInitData, "Content-Type": "application/json" },
      body: JSON.stringify({ action: "save_track_override", track_id: "1" })
    }),
    env
  });
  assert.equal(wrongRes.status, 401);
});

test("send-track.js validates msg_id and requires Telegram auth", async () => {
  const env = { BOT_TOKEN: "999999:test_bot_token", VAULT_CHAT_ID: "-100123" };

  const badId = await sendTrackPost({
    request: new Request("https://example.com/api/send-track", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ msg_id: "bad_id", initData: "" })
    }),
    env
  });
  assert.equal(badId.status, 400);

  const noAuth = await sendTrackPost({
    request: new Request("https://example.com/api/send-track", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ msg_id: "v_100", initData: "tampered=1&hash=0000" })
    }),
    env
  });
  assert.equal(noAuth.status, 401);

  const kv = createMemoryKv({
    "user_session:valid_session_token_1234": JSON.stringify({ user_id: 987654 })
  });
  const origFetch = globalThis.fetch;
  globalThis.fetch = async (url, init) => {
    const body = JSON.parse(init.body);
    assert.equal(body.chat_id, 987654);
    assert.equal(body.message_id, 12345);
    assert.match(String(url), /\/copyMessage$/);
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
  try {
    const bearerRes = await sendTrackPost({
      request: new Request("https://example.com/api/send-track", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: "Bearer valid_session_token_1234"
        },
        body: JSON.stringify({ msg_id: "12345" })
      }),
      env: { ...env, SONGDROP_KV: kv }
    });
    assert.equal(bearerRes.status, 200);
    const json = await bearerRes.json();
    assert.equal(json.ok, true);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("cover.js blocks 3xx redirects with 403 and rejects >5MB images with 413", async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response(null, { status: 302, headers: { Location: "https://evil.example/x.jpg" } });
  try {
    const redirRes = await coverGet({
      request: new Request("https://thesongdrop.app/api/cover?url=" + encodeURIComponent("https://cdn-images.dzcdn.net/images/cover/a.jpg")),
      waitUntil() {}
    });
    assert.equal(redirRes.status, 403);

    globalThis.fetch = async () =>
      new Response("x", { status: 200, headers: { "Content-Type": "image/jpeg", "Content-Length": String(6 * 1024 * 1024) } });
    const bigRes = await coverGet({
      request: new Request("https://thesongdrop.app/api/cover?url=" + encodeURIComponent("https://cdn-images.dzcdn.net/images/cover/a.jpg")),
      waitUntil() {}
    });
    assert.equal(bigRes.status, 413);
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("lyrics.js returns 502 no-store on upstream 5xx instead of caching empty", async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () => new Response("Upstream error", { status: 503 });
  try {
    const res = await lyricsGet({
      request: new Request("https://thesongdrop.app/api/lyrics?artist=Radiohead&title=Creep"),
      waitUntil() {}
    });
    assert.equal(res.status, 502);
    assert.equal(res.headers.get("Cache-Control"), "no-store");
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("public favicon.ico and 192x192 maskable icon exist on disk", () => {
  assert.equal(fs.existsSync(path.resolve("public/favicon.ico")), true);
  assert.equal(fs.existsSync(path.resolve("public/assets/icon-192-maskable.png")), true);
});

test("public PWA manifest & v2 SPA shell sanity checks", () => {
  const manifestPath = path.resolve("public/manifest.json");
  const duplicateManifestPath = path.resolve("public/manifest.webmanifest");
  const indexPath = path.resolve("index.html");

  assert.equal(fs.existsSync(manifestPath), true);
  assert.equal(fs.existsSync(duplicateManifestPath), false);
  const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"));
  assert.ok(manifest.name);
  assert.equal(fs.existsSync(indexPath), true);
  assert.equal(fs.existsSync(path.resolve("public/assets/icon-512-maskable.png")), true);
});

test("admin.js restricts CORS origin to trusted origins", async () => {
  const env = { ADMIN_SECRET: "supersecret" };
  const localRes = await adminGet({
    request: new Request("http://localhost:8788/api/admin", {
      headers: { Origin: "http://localhost:8788", "x-admin-secret": "supersecret" }
    }),
    env
  });
  assert.equal(localRes.headers.get("Access-Control-Allow-Origin"), "http://localhost:8788");

  const evilRes = await adminGet({
    request: new Request("https://poabm-music.pages.dev/api/admin", {
      headers: { Origin: "https://evil.example", "x-admin-secret": "supersecret" }
    }),
    env
  });
  assert.equal(evilRes.headers.get("Access-Control-Allow-Origin"), "https://poabm-music.pages.dev");
});

test("admin.js authenticates owner Telegram Bearer session and rejects non-admin sessions", async () => {
  const kv = createMemoryKv({
    "user_session:owner_tok": JSON.stringify({ user_id: 777001, user: { id: 777001, first_name: "Owner" } }),
    "user_session:guest_tok": JSON.stringify({ user_id: 999888, user: { id: 999888, first_name: "Guest" } })
  });
  const env = { ADMIN_USER_ID: "777001", SONGDROP_KV: kv };

  const ownerRes = await adminGet({
    request: new Request("https://poabm-music.pages.dev/api/admin", {
      headers: { Authorization: "Bearer owner_tok" }
    }),
    env
  });
  assert.equal(ownerRes.status, 200);
  const ownerJson = await ownerRes.json();
  assert.equal(ownerJson.ok, true);
  assert.equal(ownerJson.admin.type, "telegram_session");

  const guestRes = await adminGet({
    request: new Request("https://poabm-music.pages.dev/api/admin", {
      headers: { Authorization: "Bearer guest_tok" }
    }),
    env
  });
  assert.equal(guestRes.status, 401);
});

test("d/t/[id].js renders dynamic OpenGraph tags from compact v3 catalog", async () => {
  const mockCat = {
    v: 3,
    t_rows: [["", "v_999", "Paranoid Android", "Radiohead", "OK Computer", "1997", 383, "dz:abc123/500x500.jpg", [], [], 0, "", 0]]
  };
  const res = await dropTrackGet({
    request: new Request("https://poabm-music.pages.dev/d/t/track_v_999"),
    params: { id: "track_v_999" },
    env: {
      ASSETS: {
        fetch: async () => new Response(JSON.stringify(mockCat), { status: 200, headers: { "Content-Type": "application/json" } })
      }
    }
  });
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /Paranoid Android — Radiohead/);
  assert.match(html, /https:\/\/cdn-images\.dzcdn\.net\/images\/cover\/abc123\/500x500\.jpg/);
  assert.match(html, /\?track=track_v_999/);
});

test("d/t/[id].js falls back to SONGDROP_KV new_tracks_list for newly indexed tracks", async () => {
  const kv = createMemoryKv({
    new_tracks_list: JSON.stringify([
      { id: "track_v_2026", message_id: "v_2026", title: "Midnight Signal", artist: "Khruangbin", album: "A La Sala", cover_url: "https://cdn-images.dzcdn.net/images/cover/xyz/500x500.jpg" }
    ])
  });
  const res = await dropTrackGet({
    request: new Request("https://poabm-music.pages.dev/d/t/track_v_2026"),
    params: { id: "track_v_2026" },
    env: {
      ASSETS: { fetch: async () => new Response(JSON.stringify({ v: 3, t_rows: [] }), { status: 200 }) },
      SONGDROP_KV: kv
    }
  });
  assert.equal(res.status, 200);
  const html = await res.text();
  assert.match(html, /Midnight Signal — Khruangbin/);
  assert.match(html, /https:\/\/cdn-images\.dzcdn\.net\/images\/cover\/xyz\/500x500\.jpg/);
});

test("v2 SPA shell & Service Worker P0 invariants hold", () => {
  const html = fs.readFileSync(path.resolve("index.html"), "utf8");
  const sw = fs.readFileSync(path.resolve("public/sw.js"), "utf8");

  assert.match(html, /<script src="\/assets\/telegram-web-app\.js"><\/script>/);
  assert.doesNotMatch(html, /<script defer src="\/assets\/telegram-web-app\.js"><\/script>/);
  assert.match(html, /href="\/data\/boot\.json\?v=14"/);
  assert.match(sw, /cached \|\| new Response\("", \{ status: 503 \}\)/);
});

test("catalog.json and boot.json playlists values are finite numbers (never objects)", () => {
  for (const file of ["public/data/catalog.json", "public/data/boot.json"]) {
    const data = JSON.parse(fs.readFileSync(path.resolve(file), "utf8"));
    const entries = Object.entries(data.playlists ?? {});
    assert.ok(entries.length > 40, `${file} should have > 40 playlists`);
    let nonZeroCount = 0;
    for (const [name, val] of entries) {
      assert.equal(typeof val, "number", `${file} playlists["${name}"] must be a number`);
      assert.ok(Number.isFinite(val), `${file} playlists["${name}"] must be finite`);
      if (val > 0) {
        nonZeroCount += 1;
        const cfg = data.playlist_config?.[name];
        assert.ok(cfg?.cover, `${file} playlist_config["${name}"].cover must exist`);
        assert.ok(
          fs.existsSync(path.resolve("public", cfg.cover.replace(/^\//, ""))),
          `${file} cover file missing for "${name}": ${cfg.cover}`,
        );
      }
    }
    assert.ok(nonZeroCount > 40, `${file} should have > 40 non-zero playlists`);

    const cols = data.collections ?? {};
    assert.equal(Object.keys(cols).length, 7, `${file} should have 7 collections`);
    assert.ok(cols["The Persian Sanctuary"], `${file} must include The Persian Sanctuary`);
    for (const [colName, col] of Object.entries(cols)) {
      for (const pl of col.playlists ?? []) {
        assert.ok(
          (data.playlists?.[pl] ?? 0) > 0,
          `${file} collection "${colName}" references empty/missing playlist "${pl}"`,
        );
        assert.ok(
          data.playlist_config?.[pl],
          `${file} collection "${colName}" missing playlist_config for "${pl}"`,
        );
      }
    }

    const artistFoldMap = new Map();
    for (const row of data.a_rows ?? []) {
      const name = String(row[0] ?? "");
      assert.doesNotMatch(name, /[\u200b-\u200f\ufeff\u00a0]/, `${file} artist "${name}" has invisible char`);
      const folded = name
        .normalize("NFKD")
        .replace(/[\u0300-\u036f]/g, "")
        .toLowerCase()
        .replace(/[&+]/g, " and ")
        .replace(/\$/g, "s")
        .replace(/[^a-z0-9\u0600-\u06ff]+/g, "");
      if (!folded) continue;
      assert.ok(
        !artistFoldMap.has(folded),
        `${file} duplicate artist variant: "${artistFoldMap.get(folded)}" vs "${name}"`,
      );
      artistFoldMap.set(folded, name);
    }
  }
});

test("auth/telegram.js verifies Telegram Login Widget HMAC-SHA256 and rejects tampered/expired payloads", async () => {
  const botToken = "999999:widget_test_token";
  const nowSec = Math.floor(Date.now() / 1000);
  const payload = {
    id: 123456,
    first_name: "Masood",
    username: "m4sood",
    photo_url: "https://t.me/i/userpic/320/test.jpg",
    auth_date: nowSec - 30
  };
  const dataCheckString = Object.keys(payload).sort().map((k) => `${k}=${payload[k]}`).join("\n");
  const enc = new TextEncoder();
  const secretBytes = await crypto.subtle.digest("SHA-256", enc.encode(botToken));
  const hmacKey = await crypto.subtle.importKey("raw", secretBytes, { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = await crypto.subtle.sign("HMAC", hmacKey, enc.encode(dataCheckString));
  const hash = Array.from(new Uint8Array(sig)).map((b) => b.toString(16).padStart(2, "0")).join("");

  const okRes = await tgAuthPost({
    request: new Request("https://poabm-music.pages.dev/api/auth/telegram", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, hash })
    }),
    env: { BOT_TOKEN: botToken }
  });
  assert.equal(okRes.status, 200);
  const okBody = await okRes.json();
  assert.equal(okBody.ok, true);
  assert.equal(okBody.user.username, "m4sood");

  const badRes = await tgAuthPost({
    request: new Request("https://poabm-music.pages.dev/api/auth/telegram", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ...payload, username: "spoofed", hash })
    }),
    env: { BOT_TOKEN: botToken }
  });
  assert.equal(badRes.status, 401);

  const infoRes = await tgAuthGet({ env: { BOT_USERNAME: "@TheSongDropBot" } });
  assert.equal(infoRes.status, 200);
  const infoBody = await infoRes.json();
  assert.equal(infoBody.bot_username, "TheSongDropBot");
});

test("auth/telegram.js 1-tap bot deep-link flow starts, polls pending, and consumes completed token", async () => {
  const kv = createMemoryKv();
  const env = { BOT_TOKEN: "999:tok", BOT_USERNAME: "TheSongDropBot", SONGDROP_KV: kv };

  const startRes = await tgAuthPost({
    request: new Request("https://poabm-music.pages.dev/api/auth/telegram", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ action: "start" })
    }),
    env
  });
  assert.equal(startRes.status, 200);
  const startBody = await startRes.json();
  assert.equal(startBody.ok, true);
  assert.match(startBody.deep_link, /^https:\/\/t\.me\/TheSongDropBot\?start=auth_[a-f0-9]{32}$/);

  const pollPending = await tgAuthGet({
    request: new Request(`https://poabm-music.pages.dev/api/auth/telegram?token=${startBody.token}`),
    env
  });
  const pendBody = await pollPending.json();
  assert.equal(pendBody.status, "pending");

  // Simulate webhook completing the handshake
  await kv.put(`auth_tok_${startBody.token}`, JSON.stringify({ status: "ok", user: { id: 42, first_name: "Masood", username: "m4sood" } }));
  const pollDone = await tgAuthGet({
    request: new Request(`https://poabm-music.pages.dev/api/auth/telegram?token=${startBody.token}`),
    env
  });
  const doneBody = await pollDone.json();
  assert.equal(doneBody.status, "ok");
  assert.equal(doneBody.user.username, "m4sood");
});

test("user/sync.js rejects unauthenticated requests with 401 and invalid schemas with 400", async () => {
  const kv = createMemoryKv();
  await kv.put("user_session:valid_session_token_1234", JSON.stringify({ user_id: 777 }));
  const env = { SONGDROP_KV: kv };

  const unauthRes = await userSyncGet({
    request: new Request("https://poabm-music.pages.dev/api/user/sync"),
    env
  });
  assert.equal(unauthRes.status, 401);

  const badSchemaRes = await userSyncPut({
    request: new Request("https://poabm-music.pages.dev/api/user/sync", {
      method: "PUT",
      headers: { Authorization: "Bearer valid_session_token_1234", "Content-Type": "application/json" },
      body: JSON.stringify({ favorites: "not-an-array" })
    }),
    env
  });
  assert.equal(badSchemaRes.status, 400);
});

test("user/sync.js persists and retrieves per-user library, pinnedRooms & stamps in SONGDROP_KV", async () => {
  const kv = createMemoryKv();
  // Verify compatibility with 1-Tap Telegram session payload ({ user: { id } })
  await kv.put("user_session:valid_session_token_9999", JSON.stringify({ user: { id: 888, first_name: "Masood" } }));
  const env = { SONGDROP_KV: kv };
  const headers = { Authorization: "Bearer valid_session_token_9999", "Content-Type": "application/json" };

  const putRes = await userSyncPut({
    request: new Request("https://the-song-drop.masdood123.workers.dev/api/user/sync", {
      method: "PUT",
      headers,
      body: JSON.stringify({
        favorites: ["track_1", "track_2"],
        pinnedRooms: ["Velvet Soul & R&B"],
        personalPlaylists: [{ id: "pl_1", name: "Night Vinyl", trackIds: ["track_1"], createdAt: 1, updatedAt: 2 }],
        dailyStamps: ["2026-12-12"],
        recentPlaylists: ["Jupiter Jazz"],
        tasteProfile: { version: 2, trackStats: { track_1: { plays: 3, lastPlayedAt: 100, skips: 0 } }, blindReveals: 1, dailyStamps: 1 }
      })
    }),
    env
  });
  assert.equal(putRes.status, 200);

  const getRes = await userSyncGet({
    request: new Request("https://the-song-drop.masdood123.workers.dev/api/user/sync", { headers }),
    env
  });
  assert.equal(getRes.status, 200);
  const body = await getRes.json();
  assert.equal(body.ok, true);
  assert.deepEqual(body.data.favorites, ["track_1", "track_2"]);
  assert.deepEqual(body.data.pinnedRooms, ["Velvet Soul & R&B"]);
  assert.deepEqual(body.data.dailyStamps, ["2026-12-12"]);
  assert.equal(body.data.personalPlaylists[0].name, "Night Vinyl");

  const delUnauthRes = await userSyncDelete({
    request: new Request("https://the-song-drop.masdood123.workers.dev/api/user/sync", { method: "DELETE" }),
    env
  });
  assert.equal(delUnauthRes.status, 401);

  const delRes = await userSyncDelete({
    request: new Request("https://the-song-drop.masdood123.workers.dev/api/user/sync", { method: "DELETE", headers }),
    env
  });
  assert.equal(delRes.status, 200);
  const afterDel = await userSyncGet({
    request: new Request("https://the-song-drop.masdood123.workers.dev/api/user/sync", { headers }),
    env
  });
  const afterDelJson = await afterDel.json();
  assert.equal(afterDelJson.data, null);
});

test("webhook.js rejects invalid X-Telegram-Bot-Api-Secret-Token with 401", async () => {
  const res = await webhookPost({
    request: new Request("https://the-song-drop.masdood123.workers.dev/api/webhook", {
      method: "POST",
      headers: { "X-Telegram-Bot-Api-Secret-Token": "wrong_secret" },
      body: JSON.stringify({ message: { chat: { id: 1, type: "private" }, text: "/start" } })
    }),
    env: { BOT_TOKEN: "123:ABC", TELEGRAM_WEBHOOK_SECRET: "expected_secret_token" }
  });
  assert.equal(res.status, 401);
});

test("health.js returns 503 when KV is missing and 200 without leaking admin flags when healthy", async () => {
  const badRes = await healthGet({ env: {} });
  assert.equal(badRes.status, 503);
  const badJson = await badRes.json();
  assert.equal(badJson.ok, false);
  assert.equal("admin_configured" in badJson, false);

  const okRes = await healthGet({ env: { SONGDROP_KV: createMemoryKv() } });
  assert.equal(okRes.status, 200);
  const okJson = await okRes.json();
  assert.equal(okJson.ok, true);
  assert.equal(okJson.kv_ok, true);
});

test("d/og.js renders dynamic OpenGraph tags for playlist and artist drop links", async () => {
  const mockCat = {
    v: 3,
    playlists: {
      "Kinetic Indie": {
        cover: "assets/covers/kinetic_indie.webp",
        description: "Razor-sharp indie guitars & nocturnal momentum.",
        count: 42
      }
    },
    a_rows: [["Pink Floyd", 18, "dz:pf123/500x500.jpg"]]
  };
  const env = {
    ASSETS: {
      fetch: async () => new Response(JSON.stringify(mockCat), { status: 200, headers: { "Content-Type": "application/json" } })
    }
  };

  const plRes = await dropOgGet({
    request: new Request("https://the-song-drop.masdood123.workers.dev/d/p/Kinetic%20Indie"),
    params: { kind: "playlist", name: "Kinetic%20Indie" },
    env
  });
  assert.equal(plRes.status, 200);
  assert.match(plRes.headers.get("Cache-Control") || "", /s-maxage=86400/);
  const plHtml = await plRes.text();
  assert.match(plHtml, /Kinetic Indie — The Song Drop/);
  assert.match(plHtml, /music\.playlist/);
  assert.match(plHtml, /assets\/covers\/kinetic_indie\.webp/);
  assert.match(plHtml, /rel="canonical" href="https:\/\/the-song-drop\.masdood123\.workers\.dev\/playlist\/Kinetic%20Indie"/);

  const arRes = await dropOgGet({
    request: new Request("https://the-song-drop.masdood123.workers.dev/d/a/pink%20floyd"),
    params: { kind: "artist", name: "pink%20floyd" },
    env
  });
  assert.equal(arRes.status, 200);
  const arHtml = await arRes.text();
  assert.match(arHtml, /Pink Floyd — The Song Drop/);
  assert.match(arHtml, /18 curated tracks by Pink Floyd/);
  assert.match(arHtml, /https:\/\/cdn-images\.dzcdn\.net\/images\/cover\/pf123\/500x500\.jpg/);
  assert.match(arHtml, /rel="canonical" href="https:\/\/the-song-drop\.masdood123\.workers\.dev\/artist\/Pink%20Floyd"/);
});

test("webhook.js fails closed with 503 when TELEGRAM_WEBHOOK_SECRET is missing", async () => {
  const res = await webhookPost({
    request: new Request("https://the-song-drop.masdood123.workers.dev/api/webhook", {
      method: "POST",
      body: JSON.stringify({ message: { chat: { id: 1, type: "private" }, text: "/start" } })
    }),
    env: { BOT_TOKEN: "123:ABC" }
  });
  assert.equal(res.status, 503);
});

test("send-track.js uses APP_URL CORS and returns 503 Retry-After on Telegram 429", async () => {
  const kv = createMemoryKv({
    "user_session:valid_tok_123456": JSON.stringify({ user_id: 777001 })
  });
  const env = {
    BOT_TOKEN: "123:ABC",
    APP_URL: "https://thesongdrop.app",
    SONGDROP_KV: kv
  };
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({ ok: false, error_code: 429, parameters: { retry_after: 12 }, description: "Too Many Requests" }),
      { status: 429, headers: { "Content-Type": "application/json" } }
    );
  try {
    const res = await sendTrackPost({
      request: new Request("https://thesongdrop.app/api/send-track", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Origin: "https://thesongdrop.app",
          Authorization: "Bearer valid_tok_123456"
        },
        body: JSON.stringify({ msg_id: "123" })
      }),
      env
    });
    assert.equal(res.status, 503);
    assert.equal(res.headers.get("Access-Control-Allow-Origin"), "https://thesongdrop.app");
    assert.equal(res.headers.get("Retry-After"), "12");
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("new-tracks.js memoizes KV reads within TTL", async () => {
  let getCalls = 0;
  const kv = {
    async get(key) {
      getCalls += 1;
      if (key === "new_tracks_list") return JSON.stringify([{ id: "t_1", title: "Alpha" }]);
      return null;
    }
  };
  const env = { SONGDROP_KV: kv };
  const res1 = await newTracksGet({ request: new Request("https://thesongdrop.app/api/new-tracks"), env });
  const res2 = await newTracksGet({ request: new Request("https://thesongdrop.app/api/new-tracks"), env });
  assert.equal(res1.status, 200);
  assert.equal(res2.status, 200);
  assert.equal(getCalls, 2);
  const j2 = await res2.json();
  assert.equal(j2.tracks.length, 1);
});

test("stream.js returns 503 Retry-After on Telegram forwardMessage 429", async () => {
  const origFetch = globalThis.fetch;
  globalThis.fetch = async () =>
    new Response(
      JSON.stringify({ ok: false, error_code: 429, parameters: { retry_after: 9 }, description: "Too Many Requests" }),
      { status: 429, headers: { "Content-Type": "application/json" } }
    );
  try {
    const res = await streamHandler({
      request: new Request("https://thesongdrop.app/api/stream?msg_id=99999"),
      env: { BOT_TOKEN: "123:ABC", VAULT_CHAT_ID: "-1001" }
    });
    assert.equal(res.status, 503);
    assert.equal(res.headers.get("Retry-After"), "9");
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("send-track.js includes clickable room/genre links, channel tag & Open button when catalog metadata exists", async () => {
  const kv = createMemoryKv({
    "user_session:valid_tok_rich_123456": JSON.stringify({ user_id: 555123 })
  });
  const mockCat = {
    v: 3,
    pl_names: ["Shadowplay", "Nocturnal Drive"],
    g_names: ["Post-Punk", "Indie Rock"],
    t_rows: [
      ["track_777", "777", "Disorder", "Joy Division", "Unknown Pleasures", "1979", 212, "dz:jd/500x500.jpg", [0, 1], [0, 1], 0, "", 0]
    ]
  };
  const env = {
    BOT_TOKEN: "123:ABC",
    APP_URL: "https://the-song-drop.masdood123.workers.dev",
    SONGDROP_KV: kv,
    ASSETS: {
      fetch: async () => new Response(JSON.stringify(mockCat), { status: 200, headers: { "Content-Type": "application/json" } })
    }
  };
  const origFetch = globalThis.fetch;
  let sentBody = null;
  globalThis.fetch = async (_url, init) => {
    sentBody = JSON.parse(init.body);
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
  try {
    const res = await sendTrackPost({
      request: new Request("https://the-song-drop.masdood123.workers.dev/api/send-track", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: "Bearer valid_tok_rich_123456" },
        body: JSON.stringify({ msg_id: "777" })
      }),
      env
    });
    assert.equal(res.status, 200);
    assert.equal(sentBody.parse_mode, "HTML");
    assert.match(sentBody.caption, /Disorder/);
    assert.match(sentBody.caption, /@PicturesOfABrokenMind/);
    assert.match(sentBody.caption, /\/playlist\/Shadowplay/);
    assert.match(sentBody.caption, /\/genre\/Post-Punk/);
    assert.equal(
      sentBody.reply_markup.inline_keyboard[0][0].web_app.url,
      "https://the-song-drop.masdood123.workers.dev/?track=track_777"
    );
  } finally {
    globalThis.fetch = origFetch;
  }
});

test("webhook.js /start sends PWA guide + 3 buttons and inline_query sends rich track caption", async () => {
  const mockCat = {
    v: 3,
    pl_names: ["Kinetic Indie"],
    g_names: ["Indie Rock"],
    t_rows: [
      ["track_888", "888", "Reptilia", "The Strokes", "Room on Fire", "2003", 220, "dz:ts/500x500.jpg", [0], [0], 0, "", 0]
    ]
  };
  const env = {
    BOT_TOKEN: "123:ABC",
    TELEGRAM_WEBHOOK_SECRET: "sec_123",
    APP_URL: "https://the-song-drop.masdood123.workers.dev",
    ASSETS: {
      fetch: async () => new Response(JSON.stringify(mockCat), { status: 200, headers: { "Content-Type": "application/json" } })
    }
  };
  const origFetch = globalThis.fetch;
  const calls = [];
  globalThis.fetch = async (url, init) => {
    calls.push({ url: String(url), body: JSON.parse(init.body) });
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };
  try {
    const startRes = await webhookPost({
      request: new Request("https://the-song-drop.masdood123.workers.dev/api/webhook", {
        method: "POST",
        headers: { "X-Telegram-Bot-Api-Secret-Token": "sec_123" },
        body: JSON.stringify({ message: { chat: { id: 42, type: "private" }, text: "/start" } })
      }),
      env
    });
    assert.equal(startRes.status, 200);
    const startMsg = calls[0].body;
    assert.match(startMsg.text, /Add to Home Screen/);
    assert.equal(startMsg.reply_markup.inline_keyboard.length, 3);
    assert.equal(startMsg.reply_markup.inline_keyboard[0][0].web_app.url, "https://the-song-drop.masdood123.workers.dev");
    assert.equal(startMsg.reply_markup.inline_keyboard[1][0].url, "https://the-song-drop.masdood123.workers.dev");
    assert.equal(startMsg.reply_markup.inline_keyboard[2][0].url, "https://t.me/PicturesOfABrokenMind");

    const inlineRes = await webhookPost({
      request: new Request("https://the-song-drop.masdood123.workers.dev/api/webhook", {
        method: "POST",
        headers: { "X-Telegram-Bot-Api-Secret-Token": "sec_123" },
        body: JSON.stringify({ inline_query: { id: "iq_1", query: "Reptilia" } })
      }),
      env
    });
    assert.equal(inlineRes.status, 200);
    const inlineBody = calls[1].body;
    assert.equal(inlineBody.results.length, 1);
    const msgText = inlineBody.results[0].input_message_content.message_text;
    assert.match(msgText, /@PicturesOfABrokenMind/);
    assert.match(msgText, /\/playlist\/Kinetic%20Indie/);
    assert.match(msgText, /\/genre\/Indie%20Rock/);
  } finally {
    globalThis.fetch = origFetch;
  }
});
