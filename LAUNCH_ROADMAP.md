# The Song Drop — Master Pre-Launch Audit & Roadmap

> Compiled from the 4-Team Council Audit (UI/UX & Visual Craft, Audio/Offline/Infra, Curation & Discovery, Product & Launch Readiness).

---

## P0 — Launch Blockers, Security & Critical Bugs (Must Fix First)

### 1. Backend Security & Reliability (`functions/api/`)
- **`functions/api/admin.js`**:
  - Remove hardcoded fallback secret `env.ADMIN_SECRET || "poabm2026"` (`L231`); fail closed (`401`/`503`) if `ADMIN_SECRET` is unset.
  - Fix open Telegram admin bypass (`L245–248`): if `env.ADMIN_USER_ID` is unset, deny Telegram auth instead of allowing any Telegram user.
  - Stop accepting `secret` via URL query string (`L229`); require header/body only.
  - Add `auth_date` freshness check (e.g. `< 24h`) in `verifyInitData`.
  - Merge `save_track_override` fields instead of overwriting the entire track override object (`L87–99`).
- **`functions/api/webhook.js`**:
  - Verify `X-Telegram-Bot-Api-Secret-Token` header on incoming webhook POSTs (`L1–84`).
  - Honor `env.TG_BOT_API_URL` consistently across `webhook.js`, `send-track.js`, and `health.js` (not just `stream.js`).
- **`functions/api/send-track.js` & `lyrics.js`**:
  - Add `auth_date` expiry check + safe `JSON.parse` (`401` instead of `500`) + `OPTIONS` handler in `send-track.js`.
  - Add `AbortSignal.timeout(3500)` + `caches.default` edge caching in `lyrics.js`; remove direct browser fallback to `lrclib.net`.
- **`functions/api/stream.js`**:
  - Fix `Case C` `totalSize` fallback when upstream omits `Content-Range` (`L247`) to avoid `FixedLengthStream` `Incomplete upstream stream` errors.
  - Short-circuit `OPTIONS` preflight requests before hitting Telegram; add suffix range (`bytes=-500`) support.
  - Support `.m4a`/`.flac` extensions in `LARGE_AUDIO_BASE_URL` fallback (`L123`) instead of hardcoding `.mp3`.

### 2. Critical Frontend & UX Bugs (`build_cloudflare_public.py`)
- **Splash Screen Trap on Load Failure (`L2707–2713`, `L2803–2805`):** Dismiss `#app-splash-screen` in `catch`/`finally` as well, and add a proper error card + Reload button in `#loading-screen`.
- **Admin Track Editor `ReferenceError` (`L6992, L7181, L7185, L7258–7260`):** Replace dead references (`currentTrack`, `playTrack`, `updateMiniPlayer`, `updateFullScreenPlayerInfo`) with `playingQueue[currentIndex]` and `loadTrack(...)`.
- **Hidden Tracks (`t.hidden` & `HIDDEN_PLAYLISTS`) Leaking (`L3076, L3133, L3479, L3703, L3899, L3919, L3945, L4391, L5431`):** Filter out `t.hidden` and `HIDDEN_PLAYLISTS` consistently across Search, Playlists, Collections, Artists, Genres, Mood pools, and Echoes/Resonance.
- **Misleading "Offline Ready" Label (`L5062–5125`):** Until true in-app offline caching is built, don't label browser file downloads as `"Offline Ready"`; then replace with real IndexedDB/CacheStorage offline playback in P2.
- **Remove Leftover Old Branding (`POABM` / `@PicturesOfABrokenMind`):**
  - Remove `#fs-tg-link` `https://t.me/PicturesOfABrokenMind/...` fallback (`L1516, L2790, L4557`).
  - Rebrand Admin Console strings `"POABM Cloudflare KV"`, `"POABM Admin Console"`, `"POABM_KV"` (`L1742, L1758, L1950`) to `"Song Drop"`.

---

## P1 — Visual Polish, PWA Hygiene & Curation Fixes

### 1. Mobile Safe-Areas, Layout & Tailwind Fixes
- **Bottom Nav Safe-Area (`L754–757`, `L1472`):** Apply `bottom: calc(0.75rem + env(safe-area-inset-bottom, 0px))` to `#mobile-bottom-nav` and align `.safe-mini-player` / `.safe-main-container` gaps.
- **Restore `#fs-header-download-btn` Circular Hit Target (`L5076–5091`):** Keep `touch-target w-10 h-10 rounded-full` when updating classes in `updateDownloadStateForCurrentTrack()`.
- **Fix Overlapping Touch Targets (`L730–737`, `L3631–3638`):** Increase gap or shrink `.icon-hit-expand::after` on track row `+ Queue` and `Heart` buttons so hitboxes don't overlap by `10px`.
- **Fix Uncompiled Tailwind Classes (`public/assets/app.css`):** Replace/add `active:scale-98`, `py-0.2` (use `py-0.5`), `sm:w-18 sm:h-18`, `bg-amber-400/12`, `via-fuchsia-950/50`, `via-stone-950/50`, and recompile `app.css`.
- **Empty States & Typography:**
  - Add proper empty-state UI for 0-result Library Artists, Playlist, Artist, Genre, and List views.
  - Bump `text-[8px]`/`text-[9px]` micro-labels and brighten `.lyric-line` (`rgba(148,163,184,0.4)` -> higher contrast).
  - Add visible playlist titles below/on playlist cards for custom playlists or slow-loading artwork.
  - Fix `#admin-panel-modal` z-index (`z-40` -> `z-[80]`), lock `body` scroll on modals, and remove dead `#home-playlists-strip` / unused `gCover` references.
  - Allow relative `/assets/covers/...` in `getTrackCover()` (`L2886`).
  - Remove `maximum-scale=1.0, user-scalable=no` from viewport meta (`L685`) for accessibility (WCAG 1.4.4).

### 2. PWA & Service Worker Consolidation
- **Single Unified Manifest:** Merge `manifest.json` and `manifest.webmanifest` into one manifest (`start_url: "/"`, `theme_color: "#07080c"`, `background_color: "#07080c"`, separate `"any"` and `"maskable"` entries for `192x192` and `512x512`).
- **Service Worker (`public/sw.js`):**
  - Align query strings (`?v=13` vs `?v=4`).
  - Use resilient per-item precaching instead of all-or-nothing `cache.addAll()`.
  - Add offline navigation fallback to cached `/`.

### 3. Curation & Catalog Fixes (`build_cloudflare_public.py` & `catalog.json`)
- **Fix Artist Splitting (`PROTECTED_COMMA_ARTISTS`, `L620`):** Add `"The Good, The Bad, The Queen"` (currently split into `"The Good"`, `"The Bad"`, `"The Queen"`).
- **Fix `catalog.genres` Stale Counts & Missing 60 Genres:** Recompute `catalog.genres` counts dynamically from `catalog.json` tracks and surface missing major genres (`Dream Pop`, `Slowcore & Melancholia`, `Synthwave`, `Post-Punk & Darkwave`, `Trip-Hop & Downtempo`).
- **Backfill Missing Metadata:**
  - `864 / 2,308` artists missing `img` (including Metro Boomin, KAYTRANADA, Future, BADBADNOTGOOD, Flying Lotus, Elton John).
  - `121` tracks missing `cover_url`, `146` missing `album`, `1` missing `duration` (`track_4045` Rob Dickinson - "End Of The World").
  - Fix `track_v_3681` (Jefferson Airplane - "White Rabbit") `playlist_subfilters` mis-tagging in `Classic Rock & Roots`.
- **Upgrade Echoes / Resonance (`L5431–5499`):** Include `sub_filter` / `playlist_subfilters` matching + controlled randomness so `refreshEchoesForCurrentTrack()` produces fresh results instead of the exact same 20 tracks.
- **Fix "Fresh / Latest" Order (`L3133–3196`):** Sort by `message_id` / newest additions rather than `allTracks.slice(0, 36)` (which starts with 2007/2015/2022 tracks).

---

## P2 — Core Product Features (Offline Mode, Library, User Profile & Desktop/TG Polish)

### 1. True Spotify-Style Offline Mode
- **IndexedDB Audio Store (`songdrop_audio_db`):** Fetch `/api/stream?msg_id=...` with `ReadableStream` progress bar, store MP3 `Blob` + cover + cached `/api/lyrics`, and call `navigator.storage.persist()`.
- **0ms Offline Playback:** Check `songdrop_audio_db` first in `loadTrack()`, play via `URL.createObjectURL(blob)` (revoking old URLs on switch).
- **Playlist Download & Storage Manager:** One-click **"Download Playlist"** + storage usage display (`navigator.storage.estimate()`) & delete controls.

### 2. Library Redesign (`#view-library`)
- Add **Downloads (Offline)** tab.
- Add **Recently Played** track history (`localStorage['songdrop_recent_tracks']`).
- Add **Custom User Playlists** (create, rename, add/remove tracks).
- Upgrade **Liked Songs** with in-list search, sort (recently liked, artist, title, duration), and "Add all to queue".

### 3. User Profile, Stats & Data Backup/Sync
- Read `Telegram.WebApp.initDataUnsafe.user` (avatar, name, username) in Telegram Mini App, with a clean local profile in standalone PWA.
- Track personal **Listening Stats** (play counts, total listening time, Top Artists, Top Genres).
- Add **Export/Import JSON** backup for Liked Songs, custom playlists, and stats (plus optional `tg.CloudStorage` or KV sync).

### 4. Telegram Mini App & Windows/Desktop PWA Polish
- **Telegram `BackButton`:** Show `tg.BackButton` when `#fullscreen-player` or any modal is open, and close it on back press.
- **Desktop PWA:** Update `document.title` with `"Title — Artist • The Song Drop"` on track change; add `seekto`/`setPositionState` to `navigator.mediaSession`; add keyboard shortcuts (`N`/`P` next/prev, `ArrowUp`/`ArrowDown` volume, `/` focus search).
- **Story Card Polish:** Use actual `currentTime` instead of hardcoded `'01:34'`.

---

## P3 — 100% No-VPN (Iran) & Infrastructure Portability
- **Self-host Fonts:** Bundle `Plus Jakarta Sans` `.woff2` files in `public/assets/fonts/` and remove `fonts.googleapis.com` / `fonts.gstatic.com`.
- **Cover Art Proxy (`/api/cover?url=...`):** Allowlisted edge-cached proxy for `cdn-images.dzcdn.net` & `is1-ssl.mzstatic.com` (fixes both Iran access and Story Card CORS canvas taint).
- **Clean Custom Domain + Optional VPS/Hono Portability:** Deploy on a clean custom domain (avoiding `*.pages.dev` throttling) or port `functions/api/*` to Node/Hono on a personal VPS with local `telegram-bot-api` + disk/R2 cache (also solving `>20MB` uploads/streams permanently).
