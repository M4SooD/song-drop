# The Song Drop

[![CI](https://github.com/M4SooD/song-drop/actions/workflows/ci.yml/badge.svg)](https://github.com/M4SooD/song-drop/actions/workflows/ci.yml)
[![Live Demo](https://img.shields.io/badge/Live%20Demo-poabm--music.pages.dev-f59e0b?style=flat&logo=cloudflarepages&logoColor=white)](https://poabm-music.pages.dev)

> **Serverless Edge Music Streaming PWA & Telegram Mini App** — A curated 7,143+ track music vault built with zero-cost Edge architecture, HTTP `206` Range streaming, IndexedDB offline playback, and cryptographic Telegram WebApp authentication.

**Live App:** [https://poabm-music.pages.dev](https://poabm-music.pages.dev)

---

## Preview

| Listening Rooms & Collections | Playlist Detail & Curator Notes | Personal Library & Playlist Studio |
| :---: | :---: | :---: |
| ![Collections Grid](docs/screenshots/collections-grid.jpg) | ![Playlist Detail](docs/screenshots/playlist-detail.jpg) | ![Personal Library](docs/screenshots/library-personal.png) |

---

## Key Engineering Highlights

- **Serverless HTTP Range (`206 Partial Content`) Audio Engine (`functions/api/stream.js`):**
  Streams audio chunks on demand with bounded Cloudflare Edge Cache (`caches.default`) lookups (`256 KB` / `512 KB` windows), `POABM_KV` file-ID caching, automatic pre-warming of upcoming queue tracks, and optional `R2_BUCKET` / `LARGE_AUDIO_BASE_URL` / `TG_BOT_API_URL` routing for >20 MB master audio files.
- **True Offline-First PWA (`public/sw.js` + IndexedDB):**
  Full-track offline downloads stored directly as `Blob` objects in IndexedDB (`songdrop_audio_db`) with `ReadableStream` progress tracking, cached synced lyrics, and a Stale-While-Revalidate Service Worker (`the-song-drop-v17`).
- **Edge-Cached Cover Art Proxy (`functions/api/cover.js`):**
  Allowlisted HTTPS image proxy backed by a 30-day Edge Cache (`immutable`), eliminating CORS canvas taint and external CDN throttling.
- **Cryptographic Telegram Mini App Auth (`functions/api/admin.js`, `functions/api/send-track.js`):**
  Verifies Telegram `initData` using Web Crypto `HMAC-SHA256` (`WebAppData`) with `auth_date` replay protection (24h window) alongside secret-header admin controls and `X-Telegram-Bot-Api-Secret-Token` webhook verification.
- **Personal Playlist Studio & Crate Digger:**
  In-app playlist creation studio with 6 generative vinyl monogram themes, automatic 2×2 album-art mosaic generation, an embedded live vault search (*Crate Digger*), and zero native browser `alert`/`prompt`/`confirm` dialogs.
- **Desktop & Mobile OS Integration:**
  Full `navigator.mediaSession` metadata, `setPositionState`, `seekto`/`seekbackward`/`seekforward` lock-screen controls, dynamic `document.title` now-playing updates, and Telegram `BackButton` integration.
- **Self-Hosted Typography & Assets:**
  Bundled `.woff2` fonts (`Plus Jakarta Sans` + `Vazirmatn`) and compiled Tailwind CSS (`public/assets/app.css`) with zero external font dependencies.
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
├── functions/api/
│   ├── stream.js             # HTTP 206 Range audio streaming proxy + Edge Cache + KV/R2
│   ├── cover.js              # Allowlisted 30-day edge-cached cover art proxy
│   ├── lyrics.js             # Synced lyrics lookup & caching
│   ├── admin.js              # HMAC-authenticated catalog overrides & curation API
│   ├── webhook.js            # Telegram bot webhook (/start, /id, channel indexing)
│   ├── send-track.js         # Authenticated direct-to-chat track delivery
│   ├── new-tracks.js         # Recently indexed tracks feed
│   └── health.js             # Service & binding diagnostics endpoint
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
