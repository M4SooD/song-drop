# The Song Drop

[![CI](https://github.com/M4SooD/song-drop/actions/workflows/ci.yml/badge.svg)](https://github.com/M4SooD/song-drop/actions/workflows/ci.yml)
[![Live Demo](https://img.shields.io/badge/Live%20Demo-poabm--music.pages.dev-f59e0b?style=flat&logo=cloudflarepages&logoColor=white)](https://poabm-music.pages.dev)

> **Serverless Edge Music Streaming PWA & Telegram Mini App** — A curated 7,700+ track music & live-performance vault built with zero-cost Edge architecture, Compact Catalog v3 (`-54.4%` payload), HTTP `206` Range streaming, IndexedDB offline playback, and cryptographic Telegram WebApp authentication.

**Live App:** [https://poabm-music.pages.dev](https://poabm-music.pages.dev)

---

## Preview

| Home & Master Collections | Playlist Detail & Curator Notes | Personal Library & Playlist Studio |
| :---: | :---: | :---: |
| ![Home & Collections](docs/screenshots/home-collections.png) | ![Playlist Detail](docs/screenshots/playlist-detail.png) | ![Personal Library](docs/screenshots/library-studio.png) |

---

## Key Engineering Highlights

- **Serverless HTTP Range (`206 Partial Content`) Audio Engine (`functions/api/stream.js`):**
  Streams audio chunks on demand with bounded Cloudflare Edge Cache (`caches.default`) lookups (`256 KB` / `512 KB` windows), `POABM_KV` file-ID caching, automatic `404` self-healing across single- and multi-chunk streams, upcoming queue pre-warming, and optional `R2_BUCKET` / `LARGE_AUDIO_BASE_URL` / `TG_BOT_API_URL` routing for >20 MB master audio files.
- **Compact Catalog v3 & Search 2.5:**
  Columnar catalog schema (`public/data/catalog.json`, `-54.4%` smaller raw payload / ~500 KB gzipped) hydrated client-side with IndexedDB caching; weighted Search 2.5 supporting diacritic/Persian folding, Pinglish aliases, Levenshtein fuzzy `"Did you mean"` suggestions, and 509 curated Screening Room visuals.
- **True Offline-First PWA (`public/sw.js` + IndexedDB):**
  Full-track offline downloads stored as `Blob` objects in IndexedDB (`songdrop_audio_db`) with `ReadableStream` progress tracking, bounded Edge/SW caching for covers & synced lyrics, Offline Sanctuary status bar, and a Stale-While-Revalidate Service Worker (`the-song-drop-v49`).
- **Dynamic OpenGraph Drop Links (`functions/d/t/[id].js`):**
  Edge-rendered `/d/t/<track_id>` share links resolve real track title, artist, album, and cover art from both Compact Catalog v3 and `POABM_KV` for rich Telegram/WhatsApp/X previews before deep-linking directly into playback.
- **Collector Profile, Listening Passport & Playlist Studio:**
  Local/Telegram identity sheet with Collector Tiers, Listening DNA, shareable PNG Passport & Story Noir cards, personal playlist studio with 2×2 cover mosaics, and JSON v2 library backup/restore.
- **Edge-Cached Cover Art & Lyrics Proxies (`functions/api/cover.js`, `functions/api/lyrics.js`):**
  Allowlisted HTTPS image proxy backed by a 30-day Edge Cache (`immutable`) plus LRCLIB synced-lyrics proxy with positive and negative Edge caching.
- **Cryptographic Telegram Mini App Auth (`functions/api/admin.js`, `functions/api/send-track.js`):**
  Verifies Telegram `initData` using Web Crypto `HMAC-SHA256` (`WebAppData`) with `auth_date` replay protection (24h window), trusted-origin CORS enforcement, and `X-Telegram-Bot-Api-Secret-Token` webhook verification.
- **Desktop & Mobile OS Integration:**
  Full `navigator.mediaSession` metadata, `setPositionState`, `seekto`/`seekbackward`/`seekforward` lock-screen controls, live `Sleep Timer` countdown, Smart Radio 2-Skip Pivot, and Telegram `BackButton` + Haptics integration.
- **Self-Hosted Typography & Zero-Bloat Assets:**
  Bundled `.woff2` fonts (`Plus Jakarta Sans` + `Vazirmatn`), compiled Tailwind CSS (`public/assets/app.css`), and a 15 KB custom icon runtime (`public/assets/icons.min.js`) replacing the 486 KB full Lucide bundle.
- **Portable Edge Adapter (`deno_server.ts`):**
  Drop-in runtime adapter polyfilling `caches.default` and `POABM_KV` via Web Cache API, `Deno.openKv()`, and an in-memory LRU cache (`1,500` hot keys).

---

## Architecture

```text
  [ Client SPA (PWA / Telegram Mini App) ]
        │
        ├──► IndexedDB (songdrop_audio_db) ──► 0ms Offline Blob Playback
        │
        └──► Edge Runtime (Cloudflare Pages Functions / Deno Adapter)
                ├──► Edge Cache (caches.default) ──► 256KB/512KB Range Chunks + 30d Covers
                ├──► Workers KV / Deno KV (POABM_KV) ──► file_id & Catalog Overrides
                ├──► Optional R2 / External CDN ──► >20 MB Master Audio
                └──► Telegram Bot API ──► Cold Audio Resolution & Webhook Indexing
```

```mermaid
flowchart LR
    Client["Client SPA (PWA / Telegram Mini App)"] -->|"Range 206 / Cover / Lyrics"| Edge["Cloudflare Pages Functions\n(or Deno Deploy Adapter)"]
    Client <-->|"Offline MP3 Blobs"| IDB["IndexedDB\n(songdrop_audio_db)"]
    Edge <-->|"Bounded Chunk & Image Cache"| EdgeCache["Edge Cache\n(caches.default)"]
    Edge <-->|"Track file_id & Overrides"| KV["Workers KV / Deno KV\n(POABM_KV)"]
    Edge -->|"Optional >20MB Audio"| R2["R2 Bucket / External CDN"]
    Edge -->|"Cold File Resolution"| TG["Telegram Bot API\n(Private Vault Channel)"]
```

---

## Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Frontend** | Vanilla ES6+ SPA, Tailwind CSS, Lucide Icons, `<audio>` Range Streaming, `MediaSession` API, IndexedDB, Service Worker |
| **Edge Backend** | Cloudflare Pages Functions (ESM Web Fetch API), Cloudflare Workers KV, Cloudflare Edge Cache (`caches.default`), Optional R2 |
| **Portable Runtime** | Deno (`deno_server.ts`, `Deno.openKv()`, `@std/http/file-server`) |
| **Integrations & CI** | Telegram Bot API, Telegram Mini App SDK (`HMAC-SHA256` `initData`), LRCLIB Synced Lyrics, Node.js `--test`, GitHub Actions |

---

## Project Structure

```text
├── .github/workflows/ci.yml  # Automated test suite on push/PR
├── functions/
│   ├── api/
│   │   ├── auth/telegram.js  # Official Telegram Login Widget HMAC-SHA256 verification (Web/PWA)
│   │   ├── stream.js         # HTTP 206 Range audio streaming proxy + Edge Cache + self-heal + R2
│   │   ├── cover.js          # Allowlisted 30-day edge-cached cover art proxy
│   │   ├── lyrics.js         # Synced lyrics lookup & positive/negative edge caching
│   │   ├── admin.js          # HMAC-authenticated catalog overrides & curation API
│   │   ├── webhook.js        # Telegram bot webhook (/start deep-links, /id, channel indexing)
│   │   ├── send-track.js     # Authenticated direct-to-chat track delivery
│   │   ├── new-tracks.js     # Edge-cached recently indexed tracks feed
│   │   └── health.js         # Service & binding diagnostics endpoint
│   └── d/t/[id].js           # Dynamic OpenGraph drop links for shared tracks (Catalog + KV)
├── public/
│   ├── index.html            # Production SPA shell
│   ├── sw.js                 # Offline-first Service Worker
│   ├── manifest.json         # PWA manifest
│   ├── _headers              # Edge & browser cache headers
│   ├── assets/               # Compiled Tailwind CSS, self-hosted woff2 fonts, covers, icons
│   └── data/                 # Curated catalog metadata (catalog.json)
├── tests/api.test.mjs        # Automated Edge API, auth & PWA sanity tests
├── deno_server.ts            # Portable Deno runtime adapter (Edge Cache + Deno KV + LRU)
└── deno.json                 # Deno tasks & deployment config
```

---

## Testing

Zero-dependency test suite using the native Node.js test runner (`Node 22+`):

```bash
node --test tests/api.test.mjs
```

---

## Deployment & Environment Variables

### Cloudflare Pages (Primary)
1. Connect this repository to **Cloudflare Pages** with build output directory set to `public` (no build command required).
2. Bind a Workers KV namespace named **`POABM_KV`**.
3. Configure the following environment variables in **Settings → Environment variables**:
   - `BOT_TOKEN` *(Secret)* — Telegram Bot token
   - `VAULT_CHAT_ID` — Private Telegram vault channel/supergroup ID
   - `CHANNEL_ID` — Source Telegram channel username or ID
   - `ADMIN_SECRET` *(Secret)* — Admin console passcode
   - `ADMIN_USER_ID` — Authorized Telegram admin user ID
   - `TELEGRAM_WEBHOOK_SECRET` *(Optional Secret)* — Webhook verification header token
   - `LARGE_AUDIO_BASE_URL` / `TG_BOT_API_URL` / `R2_BUCKET` *(Optional)* — >20 MB audio routing

### Portable Runtime (Deno)
```bash
deno task start
```

---

## Security & Privacy Notes
- All secrets are injected exclusively via runtime environment variables; no credentials are committed to the repository.
- Telegram `initData` payloads are cryptographically verified via `HMAC-SHA256` with strict 24-hour `auth_date` expiration.
- External cover proxying is strictly restricted to an explicit CDN hostname allowlist over HTTPS.
