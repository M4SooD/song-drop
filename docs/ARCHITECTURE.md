# The Song Drop — Technical Architecture (v2)

> **Live Deployment:** `https://the-song-drop.masdood123.workers.dev`
> **Runtime:** Cloudflare Workers + Static Assets (`worker/index.ts` + `cloudflare.config.ts`)
> **KV Namespace:** `SONGDROP_KV`

---

## 1. Frontend Architecture (`src/`)

The frontend is a strict-TypeScript **React 19 + Vite 7 + Tailwind CSS v4** single-page application engineered for sub-second cold boot and zero-jank audio playback on mobile devices.

### Route-Level Code Splitting & Bundle Budget
- `src/App.tsx` lazy-loads `VaultPage`, `DetailPages`, `SearchPage`, `LibraryPage`, `AdminPage`, `FullscreenPlayer`, `MiniPlayer`, `CinemaPlayer`, `ProfilePassportSheet`, and `AddToPlaylistDialog`.
- `HomePage` also lazy-loads `BlindListenCard` and `ScreeningRoomSection`.
- `scripts/check-bundle-budget.mjs` runs in CI on every push and enforces:
  - Initial App JS gzipped **`<= 30 KB`**
  - Total initial JS gzipped **`<= 120 KB`**

### Cold-Boot Hydration & Off-Main-Thread Search
1. **First visit (Cold Boot):** `fetchBootCatalog()` (`src/services/catalogClient.ts`) fetches the `30 KB` `/data/boot.json?v=2` directly on the main thread (hydrating in `<1ms`) so Hero Spotlight, Daily Pressing, and Fresh Drops render immediately.
2. **Background Full Vault:** `fetchFullCatalog()` fetches `/data/catalog.json?v=15` inside `src/workers/catalog.worker.ts`, hydrates all `8,935` tracks off the main thread, and caches the raw Compact Catalog v3 payload in IndexedDB (`songdrop_catalog_db`).
3. **Repeat visits:** The Worker reads and hydrates the cached full catalog directly from IndexedDB in parallel with `boot.json` fallback.
4. **Search Engine (`src/workers/catalogSearch.ts`):** Builds a pre-folded `WeakMap<HydratedCatalog, CatalogSearchIndex>` once per catalog. Supports multi-token cross-field queries (`"radiohead 1997"`), Persian/Arabic numeral & alias folding (`۰-۹`/`٠-٩` → `0-9`, harakat stripping, artist aliases), word-boundary ranking, and Levenshtein typo suggestions (`didYouMean`) in `<15ms`.

---

## 2. Compact Catalog v3 Schema

`public/data/catalog.json` uses indexed string tables (`pl_names`, `g_names`) and positional tuples to cut wire size by ~65%:

- `t_rows`: `[id, message_id, title, artist, album, year, duration_sec, cover_url, playlist_indices[], genre_indices[], subfilter_map | 0, legacy_subfilter, hidden_flag]`
  - Deezer cover URLs are compressed with `dz:` / `ez:` prefixes and unpacked at hydration time.
- `a_rows`: `[artist_name, track_count, avatar_url]`
- `daily_ids`: deterministic 365-day Daily Pressing rotation IDs.
- `playlists`, `genres`, `years`, `playlist_config`, `collections`: room metadata, descriptions, taglines, and Full-Bleed Option A cover paths.

---

## 3. Edge Worker & API Surface (`worker/index.ts` + `functions/`)

| Endpoint | Responsibility |
| :--- | :--- |
| `GET /api/stream?msg_id=...` | HTTP `206` Range audio proxy over Telegram Bot API with Cloudflare Edge Cache + 404 self-heal. |
| `GET /api/cover?url=...` | Allowlisted HTTPS cover art proxy with 30-day immutable Edge Cache (SSRF-protected). |
| `GET /api/lyrics?artist=...&title=...` | LRCLIB synced lyrics proxy with positive + negative Edge Cache. |
| `POST/GET /api/auth/telegram` | 1-Tap Telegram Bot handshake (`start` / `poll`), Login Widget HMAC-SHA256 verification, and Edge-cached avatar proxy. |
| `GET/PUT /api/user/sync` | Authenticated per-user cloud sync (`favorites`, `pinnedRooms`, `personalPlaylists`, `dailyStamps`, `recentPlaylists`, `tasteProfile`) stored in `SONGDROP_KV`. |
| `GET/POST /api/admin` | Constant-time passcode or Telegram `ADMIN_USER_ID` HMAC-authenticated catalog overrides with trusted-origin CORS. |
| `POST /api/webhook` | Telegram Bot webhook (`/start`, `auth_<token>` 1-tap connect, deep-links, channel indexing). |
| `GET /d/t/:id` | Dynamic OpenGraph drop cards resolved from Catalog v3 + `SONGDROP_KV`. |

---

## 4. Offline & Audio Invariants

- **iOS Background Audio:** `src/services/audioEngine.ts` NEVER attaches `AudioContext.createMediaElementSource(audioEl)`; all fades use safe `audioEl.volume` ramps.
- **Offline Audio Vault:** Downloaded tracks are stored as blobs in IndexedDB (`songdrop_audio_db`) and served transparently via `public/sw.js` (`/offline-audio/:id`) or Blob URL fallback when offline.
- **Telegram Mini App:** `<script src="/assets/telegram-web-app.js">` loads synchronously in `index.html` (never `defer`) so Mini App identity is available on first frame.

For full audio engine, Blind Listen, and Echoes 3.1 details, see [`docs/PLAYER_ARCHITECTURE.md`](PLAYER_ARCHITECTURE.md).
