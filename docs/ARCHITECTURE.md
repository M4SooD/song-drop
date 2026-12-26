# The Song Drop — Technical Architecture (v2)

> **Live Deployment:** `https://the-song-drop.masdood123.workers.dev`
> **Runtime:** Cloudflare Workers + Static Assets (`worker/index.ts` + `cloudflare.config.ts`)
> **KV Namespace:** `SONGDROP_KV`

---

## 1. Frontend Architecture (`src/`)

The frontend is a strict-TypeScript **React 19 + Vite 7 + Tailwind CSS v4** single-page application engineered for sub-second cold boot, zero-jank audio playback on mobile devices, and strict bundle discipline.

### Route-Level Code Splitting & Bundle Budget
- `src/App.tsx` directly lazy-loads every non-Home route (`VaultPage`, `PlaylistDetailPage`, `ArtistDetailPage`, `GenreDetailPage`, `SearchPage`, `LibraryPage`, `AdminPage`, `NotFoundPage`) and every overlay (`MiniPlayer`, `FullscreenPlayer`, `CinemaModal`, `ProfilePassportSheet`, `AddToPlaylistDialog`, `SealedDropOverlay`).
- Shared detail primitives live in `src/components/detail/DetailShared.tsx` (with `src/routes/DetailPages.tsx` kept solely as a thin re-export barrel for test compatibility).
- `HomePage` also lazy-loads `DailyPressingCard`, `BlindListenCard`, `ScreeningRoomSection`, and `heroSessionEngine`.
- `ScrollToTop` inspects `useNavigationType() !== 'POP'` so browser/Mini App Back navigation preserves scroll position.
- `scripts/check-bundle-budget.mjs` runs in CI on every push and enforces:
  - Initial App JS gzipped **`<= 30 KB`**
  - Total initial JS gzipped **`<= 120 KB`**

### Cold-Boot Hydration, Bounded State & Off-Main-Thread Search
1. **First visit (Cold Boot):** `fetchBootCatalog()` (`src/services/catalogClient.ts`) fetches the `30 KB` `/data/boot.json?v=2` directly on the main thread (hydrating in `<1ms`) so Hero Spotlight, Daily Pressing, and Fresh Drops render immediately.
2. **Background Full Vault:** `fetchFullCatalog()` fetches `/data/catalog.json?v=16` inside `src/workers/catalog.worker.ts`, hydrates all `8,935+` tracks off the main thread, and caches the raw Compact Catalog v3 payload in IndexedDB (`songdrop_catalog_db`).
3. **Repeat visits:** The Worker reads and hydrates the cached full catalog directly from IndexedDB in parallel with `boot.json` fallback.
4. **Search Engine (`src/workers/catalogSearch.ts`):** Builds a pre-folded `WeakMap<HydratedCatalog, CatalogSearchIndex>` once per catalog. Supports multi-token cross-field queries (`"radiohead 1997"`), Persian/Arabic numeral & alias folding (`۰-۹`/`٠-٩` → `0-9`, harakat stripping, artist aliases), word-boundary ranking, and Levenshtein typo suggestions (`didYouMean`) in `<15ms`.
5. **Bounded Client Persistence (`src/stores/libraryStore.ts`):** `tasteProfile.trackStats` is automatically pruned to the 2,000 most recently played entries whenever keys exceed 2,200, keeping `localStorage` bounded indefinitely.

### Ultra-Lite Mode (`public/lite/index.html`)
- Zero-framework fallback at `/lite/` that renders the first 32 tracks immediately from `/data/boot.json?v=2` before streaming `/data/catalog.json?v=16` in the background, cached offline by `public/sw.js` via `staleWhileRevalidate`.

---

## 2. Compact Catalog v3 Schema

`public/data/catalog.json` uses indexed string tables (`pl_names`, `g_names`) and positional tuples to cut wire size by ~65%:

- `t_rows`: `[id, message_id, title, artist, album, year, duration_sec, cover_url, playlist_indices[], genre_indices[], subfilter_map | 0, legacy_subfilter, hidden_flag]`
  - Deezer cover URLs are compressed with `dz:` / `ez:` prefixes and unpacked at hydration time.
- `a_rows`: `[artist_name, track_count, avatar_url]`
- `daily_ids`: deterministic 365-day Daily Pressing rotation IDs.
- `playlists`, `genres`, `years`, `playlist_config`, `collections`: room metadata, descriptions, taglines, and Full-Bleed Option A cover paths.

---

## 3. Edge Worker, Shared Modules & API Surface (`worker/index.ts` + `functions/`)

- **Shared Edge Modules (`functions/_shared/`):**
  - `auth.js`: Unified constant-time `timingSafeEqualStr`, `getAllowedOrigin`, and Telegram `verifyInitData` (uniform 24h `auth_date` window, lowercase hex).
  - `catalogMemo.js`: Single 5-minute isolate-level `WeakMap` catalog memo with `O(1)` `tracksById`, `playlistsByLower`, and `artistsByLower` Maps powering `/d/t/:id` and `/d/og`.
- **Edge Security (`worker/index.ts`):**
  - `withSecurityHeaders()` attaches `Content-Security-Policy` (`frame-ancestors 'self' https://web.telegram.org https://*.telegram.org; object-src 'none'; base-uri 'self'`) alongside `X-Content-Type-Options`, `Referrer-Policy`, and `Permissions-Policy`.
  - Per-IP sliding-window rate limits protect `/api/stream`, `/api/cover`, `/api/lyrics`, `/api/auth/telegram`, `/api/user/sync`, `/api/new-tracks`, `/api/health`, `/api/admin`, `/api/send-track`, and `/d/*` with oldest-entry eviction above 4,000 keys (bypassed on `localhost`/`127.0.0.1` for local/CI runs).
  - Auth, admin, sync, and send endpoints enforce `Cache-Control: no-store`.

| Endpoint | Responsibility |
| :--- | :--- |
| `GET /api/stream?msg_id=...` | HTTP `206` Range audio proxy over Telegram Bot API with Cloudflare Edge Cache + 404 self-heal. |
| `GET /api/cover?url=...` | Allowlisted HTTPS cover art proxy with 30-day immutable Edge Cache (SSRF-protected). |
| `GET /api/lyrics?artist=...&title=...` | LRCLIB synced lyrics proxy with positive + negative Edge Cache. |
| `POST/GET /api/auth/telegram` | 1-Tap Telegram Bot handshake (`start` / `poll`), Login Widget HMAC-SHA256 verification, and Edge-cached avatar proxy. |
| `GET/PUT /api/user/sync` | Authenticated per-user cloud sync (`favorites`, `pinnedRooms`, `personalPlaylists`, `dailyStamps`, `recentPlaylists`, sanitized `tasteProfile` capped at 5,000 keys) in `SONGDROP_KV`. |
| `GET/POST /api/admin` | Constant-time passcode or Telegram `ADMIN_USER_ID` HMAC-authenticated catalog overrides with trusted-origin CORS. |
| `POST /api/webhook` | Telegram Bot webhook (`/start`, `auth_<token>`, inline bot `@TheSongDropBot` queries, HTML-escaped responses, `waitUntil` KV indexing for `<50ms` acks). |
| `GET /api/health` | Edge health check with 30s per-KV `WeakMap`-memoized `health_ping` probe. |
| `GET /d/t/:id` · `/d/og` | Dynamic OpenGraph & Sealed Drop cards resolved via `catalogMemo.js` + `SONGDROP_KV`. |

---

## 4. Offline & Audio Invariants

- **iOS Background Audio:** `src/services/audioEngine.ts` NEVER attaches `AudioContext.createMediaElementSource(audioEl)`; all fades use safe `audioEl.volume` ramps.
- **Offline Audio Vault:** Downloaded tracks are stored as blobs in IndexedDB (`songdrop_audio_db`) and served transparently via `public/sw.js` (`/offline-audio/:id`) or Blob URL fallback when offline.
- **Telegram Mini App:** `<script src="/assets/telegram-web-app.js">` loads synchronously in `index.html` (never `defer`) so Mini App identity is available on first frame.

For full audio engine, Blind Listen 2.0, and Echoes 3.2 details, see [`docs/PLAYER_ARCHITECTURE.md`](PLAYER_ARCHITECTURE.md).
