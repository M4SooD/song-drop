<div align="center">

# The Song Drop

**A boutique vinyl-collector music streaming PWA & Telegram Mini App — engineered for instant cold-boot, cinema-grade playback, and zero-server-cost Edge streaming.**

[![CI](https://github.com/M4SooD/song-drop/actions/workflows/ci.yml/badge.svg)](https://github.com/M4SooD/song-drop/actions/workflows/ci.yml)
[![Live App](https://img.shields.io/badge/Live-Cloudflare%20Workers-f6b856?style=flat&logo=cloudflare&logoColor=07080c)](https://the-song-drop.masdood123.workers.dev)
[![React 19](https://img.shields.io/badge/React-19-149eca?style=flat&logo=react&logoColor=white)](https://react.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178c6?style=flat&logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![License: MIT](https://img.shields.io/badge/License-MIT-efece1.svg)](LICENSE)

**[Launch Live App →](https://the-song-drop.masdood123.workers.dev)** · **[Ultra-Lite Mode (`/lite/`) →](https://the-song-drop.masdood123.workers.dev/lite/)**

</div>

---

## Highlights

- **8,935+ Curated Drops · 43 Listening Rooms · 20 Sonic Eras · 656 Screening Room Visuals** — organized with balanced sub-filters, original release-year metadata, Full-Bleed Option A artist covers, and strict bidirectional Persian Sanctuary quarantine.
- **Instant Cold-Boot & Strict Bundle Budget (CI-Enforced):** Loads a `30 KB` `boot.json` payload on first paint while hydrating the full Compact Catalog v3 off the main thread in `src/workers/catalog.worker.ts` backed by IndexedDB. Initial Home JS is hard-gated at **`<= 30 KB` App JS** and **`<= 120 KB` total gzipped** via `npm run budget`, with per-route code splitting (`PlaylistDetailPage`, `ArtistDetailPage`, `GenreDetailPage`, `VaultPage`, `SearchPage`, `LibraryPage`, `AdminPage`) and lazy overlays.
- **Sub-15ms Off-Main-Thread Search:** Pre-folded `WeakMap` index with multi-token cross-field queries (`"radiohead 1997"`), Persian/Arabic numeral & alias folding (`"گوگوش"`, `"۲۰۲۵"`), Levenshtein typo suggestions, roving-focus scoped tabs, and an editorial Top Result card.
- **Cinema-Grade Audio Engine (iOS Lock-Screen Safe):** Zero-Hz root re-render playback isolation, equal-power `audioEl.volume` ramps (never `AudioContext.createMediaElementSource`), bounded self-healing on stale Telegram streams, `512 KB` next-track pre-warm, LRCLIB synced lyrics with `[offset:]` support & animated interlude dots, **Blind Listen 2.0** (60/120fps `rAF` 30s wax-seal reveal + Contrast Pivot), **Echoes 3.2** IDF sonic graph, and **Dual-Orb CSS Houdini** cover-tinted ambient aura.
- **Sealed Drop Dedications & Telegram Inline Bot:** Share personalized listening envelopes (`/d/t/:id?n=...&from=...`) that open `SealedDropOverlay` for 1-tap playback, plus instant in-chat track sharing via `@TheSongDropBot` inline queries and dynamic Edge OpenGraph cards (`/d/t/:id`, `/d/og`).
- **Collector's Crate, Wax Seal Streak & Share Cards:** Daily Pressing 7-day Wax Seal streak (`90%` real-listen integrity), pinned rooms, personal crates with 2×2 cover mosaics, `1080×1080` RTL/LTR Canvas **Vinyl Passport** & **Lyric Share Cards**, IndexedDB **Offline Sanctuary** with Service Worker `206` Range playback, and 1-Tap Telegram Cloud Sync (`SONGDROP_KV`).
- **Floating Screening Room PiP & Ultra-Lite `/lite/`:** Persistent single-mount YouTube player with WAAPI FLIP Picture-in-Picture transitions and audio mutual exclusion, plus a zero-framework `/lite/` mode with `boot.json` fast-path and offline Service Worker SWR support.

---

## Architecture

```mermaid
flowchart LR
  subgraph Client["Browser / PWA / Telegram Mini App"]
    UI["React 19 + Tailwind v4 + Radix UI"]
    Store["Zustand Stores (Player / Library / UI / Auth)"]
    Worker["Catalog Web Worker (Compact v3 Hydration + Search)"]
    Audio["AudioEngine (HTML5 Audio + Media Session + 512KB Pre-Warm)"]
    IDB["IndexedDB (Catalog Cache + Offline Audio Vault)"]
    SW["Service Worker (SWR + /lite/ + Offline 206 Intercept)"]
  end

  subgraph Edge["Cloudflare Workers + Static Assets"]
    Router["worker/index.ts (CSP + Rate Limits + Static Assets)"]
    Shared["functions/_shared/ (auth.js + catalogMemo.js)"]
    Stream["/api/stream (HTTP 206 Range Proxy + Edge Cache + Self-Heal)"]
    Auth["/api/auth/telegram (1-Tap Bot Handshake + HMAC)"]
    Sync["/api/user/sync (Sanitized Cross-Device Library Sync)"]
    Meta["/api/cover · /api/lyrics · /api/admin · /api/webhook · /api/health"]
    OG["/d/t/:id · /d/og (Dynamic OpenGraph + Sealed Drops)"]
    KV[("SONGDROP_KV")]
  end

  UI --> Store
  UI --> Worker
  Worker <--> IDB
  Store --> Audio
  Audio <--> SW
  SW <--> IDB
  Audio --> Stream
  UI --> Auth & Sync & Meta
  Router --> Stream & Auth & Sync & Meta & OG
  Auth & Sync & Meta & OG --> Shared
  Auth & Sync & Meta & OG <--> KV
```

Deep-dive technical docs:
- **[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)** — Data contracts, Compact Catalog v3 schema, Edge Worker & shared modules, caching, and security invariants.
- **[`docs/PLAYER_ARCHITECTURE.md`](docs/PLAYER_ARCHITECTURE.md)** — Zero-Hz audio isolation, equal-power ramps, Blind Listen 2.0, Echoes 3.2 IDF, Dual-Orb Houdini aura, and 4-layer test pyramid.
- **[`docs/ROADMAP.md`](docs/ROADMAP.md)** — Completed v2.0 + Council Sprints 1–3 record and post-launch backlog.

---

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **UI & Styling** | React 19 · TypeScript (strict) · Vite 7 · Tailwind CSS v4 · CSS Houdini (`@property`) · Radix UI (headless) · `lucide-react` |
| **State & Data** | Zustand (persisted) · TanStack Query v5 · TanStack Virtual · `idb` · Dedicated Web Worker |
| **Edge & Storage** | Cloudflare Workers + Static Assets (`@cloudflare/vite-plugin` + `cf` CLI) · Workers KV (`SONGDROP_KV`) · Edge Cache API |
| **Quality & CI** | Biome (lint & format) · Vitest + Testing Library · Node 22 Edge API test runner · Playwright E2E (Chromium + WebKit) · Bundle Budget Gate |

---

## Project Structure

```text
├── index.html                        # v2 SPA entry (sync Telegram WebApp SDK + boot.json preload)
├── cloudflare.config.ts              # Cloudflare Workers & SONGDROP_KV binding config
├── .secrets.env.example              # Template for all 7 Cloudflare Workers secrets
├── worker/
│   └── index.ts                      # Edge Worker router (CSP, rate limits, Static Assets, /api/*, /d/*)
├── functions/
│   ├── _shared/                      # Unified auth/HMAC/CORS (auth.js) & 5-min O(1) catalog memo (catalogMemo.js)
│   ├── api/                          # stream, cover, lyrics, auth/telegram, user/sync, admin, webhook, health, new-tracks, send-track
│   └── d/                            # Dynamic OpenGraph & Sealed Drop cards (t/[id].js, og.js)
├── shared/
│   └── types.ts                      # Shared TypeScript contracts (Catalog v3, Track, Sync, Search)
├── src/
│   ├── routes/                       # Lazy routes: HomePage, VaultPage, PlaylistDetailPage, ArtistDetailPage, GenreDetailPage, SearchPage, LibraryPage, AdminPage, NotFoundPage
│   ├── components/
│   │   ├── detail/                   # Shared detail primitives (DetailShared.tsx)
│   │   ├── layout/                   # AppShell (TopNav, MobileNav, AmbientGlow, offline banner, toast)
│   │   ├── lists/                    # VirtualTrackList (TanStack Virtual, WCAG 4.1.2 stretched buttons)
│   │   ├── player/                   # FullscreenPlayer, MiniPlayer, PlayerScrubber, SyncedLyricsPanel, CompanionTabs
│   │   ├── overlays/                 # CinemaModal (WAAPI FLIP PiP), SealedDropOverlay, ProfilePassportSheet, AddToPlaylistDialog, AdminTrackEditorDialog
│   │   ├── cards/                    # RoomCard, DailyPressingCard, BlindListenCard
│   │   └── home/                     # ScreeningRoomSection
│   ├── services/                     # audioEngine, audioBridge, blindListenEngine, catalogClient, cloudSync, offlineVault, heroSessionEngine, pwa, telegram
│   ├── stores/                       # playerStore, libraryStore (bounded trackStats), uiStore, authStore
│   ├── utils/                        # coverColor, shareLyricCard, sharePassportCard, textDirection
│   └── workers/                      # catalog.worker.ts, catalogEngine.ts, catalogSearch.ts
├── public/
│   ├── sw.js                         # Offline-first Service Worker (/offline-audio/ + /lite/ SWR)
│   ├── manifest.json                 # PWA manifest
│   ├── lite/index.html               # Zero-framework Ultra-Lite mode (boot.json fast-path + catalog.json)
│   └── data/                         # boot.json (30 KB), catalog.json (v3 compact), visuals.json
├── scripts/
│   └── check-bundle-budget.mjs       # CI Home bundle size budget gate (<= 30 KB app / <= 120 KB total gzip)
└── tests/
    ├── unit/                         # Vitest unit & component tests (including offlineVault & DetailPages)
    ├── integration/                  # Audio engine & Blind Listen 2.0 flow tests
    ├── e2e/                          # Playwright mobile/desktop E2E + stress/offline/PWA specs
    └── api.test.mjs                  # Zero-dependency Node 22 Edge API & security invariant tests
```

---

## Getting Started

### Prerequisites
- **Node.js `>= 22`**
- **Cloudflare `cf` CLI** (installed as devDependency) for Edge preview/deploy

### Local Development
```bash
npm install
npm run dev
```

### Verification Gate (Run Before Every Push)
```bash
npm run check          # tsc --noEmit + biome check + vitest + Node API tests
npm run build          # Production client + Worker SSR build
npm run budget         # Strict Home JS bundle budget gate (<= 30 KB app / <= 120 KB total gzip)
npm run test:e2e       # Playwright E2E tests (mobile & desktop)
```

### Deploying to Cloudflare Workers
Copy `.secrets.env.example` to `.secrets.env` (never committed) and populate all 7 secrets:
- `BOT_TOKEN` · `BOT_USERNAME` · `CHANNEL_ID` · `VAULT_CHAT_ID` · `ADMIN_USER_ID` · `ADMIN_SECRET` · `TELEGRAM_WEBHOOK_SECRET`
- KV Namespace binding: `SONGDROP_KV`

```bash
npx cf deploy --secrets-file .secrets.env
```

---

## License

[MIT](LICENSE) © 2026 Masood (`M4SooD`)
