<div align="center">

# The Song Drop

**A boutique vinyl-collector music streaming PWA & Telegram Mini App — engineered for instant cold-boot, cinema-grade playback, and zero-server-cost Edge streaming.**

[![CI](https://github.com/M4SooD/song-drop/actions/workflows/ci.yml/badge.svg)](https://github.com/M4SooD/song-drop/actions/workflows/ci.yml)
[![Live App](https://img.shields.io/badge/Live-Cloudflare%20Workers-f6b856?style=flat&logo=cloudflare&logoColor=07080c)](https://the-song-drop.masdood123.workers.dev)
[![React 19](https://img.shields.io/badge/React-19-149eca?style=flat&logo=react&logoColor=white)](https://react.dev)
[![TypeScript](https://img.shields.io/badge/TypeScript-Strict-3178c6?style=flat&logo=typescript&logoColor=white)](https://www.typescriptlang.org)
[![License: MIT](https://img.shields.io/badge/License-MIT-efece1.svg)](LICENSE)

**[Launch Live App →](https://the-song-drop.masdood123.workers.dev)**

</div>

---

## Highlights

- **8,935+ Curated Drops · 43 Listening Rooms · 20 Sonic Eras · 656 Screening Room Visuals** — organized with balanced sub-filters, original release-year metadata, and strict Persian sanctuary isolation.
- **Instant Cold-Boot Architecture:** Loads a `30 KB` `boot.json` payload on first paint while hydrating the full Compact Catalog v3 off the main thread in a dedicated Web Worker (`src/workers/catalog.worker.ts`) backed by IndexedDB.
- **Strict Performance Budget (CI-Enforced):** Initial Home JS is hard-gated at **`<= 30 KB` App JS** and **`<= 120 KB` total gzipped** via `npm run budget`, with route-level code splitting for Vault, Search, Library, Detail Pages, Cinema PiP, and Admin Console.
- **Sub-15ms Off-Main-Thread Search:** Pre-folded `WeakMap` index with multi-token cross-field queries (`"radiohead 1997"`), Persian/Arabic numeral & alias folding (`"گوگوش"`, `"۲۰۲۵"`), Levenshtein typo suggestions, scoped result tabs, and an editorial Top Result card.
- **Cinema-Grade Audio Engine (iOS Lock-Screen Safe):** Zero-Hz root re-render playback architecture, gapless queue transitions, `audioEl.volume` ramps (never `createMediaElementSource`), synced LRCLIB lyrics, Media Session lock-screen controls, and a 60/120fps `requestAnimationFrame` 30-second **Blind Listen** wax-seal reveal.
- **Collector's Crate & Offline Sanctuary:** Pin listening rooms, build personal crates with 2×2 cover mosaics, earn Daily Pressing stamps (`90%` listen integrity), cache audio locally in IndexedDB for zero-signal playback, and sync across devices via 1-Tap Telegram Connect (`SONGDROP_KV`).
- **Floating Screening Room PiP:** Persistent single-mount YouTube player with smooth GPU transitions, corner Picture-in-Picture mini-player, and automatic pause/resume coordination with the audio engine.

---

## Architecture

```mermaid
flowchart LR
  subgraph Client["Browser / PWA / Telegram Mini App"]
    UI["React 19 + Tailwind v4 + Radix UI"]
    Store["Zustand Stores (Player / Library / UI / Auth)"]
    Worker["Catalog Web Worker (Hydration + Search Index)"]
    Audio["AudioEngine (HTML5 Audio + Media Session)"]
    IDB["IndexedDB (Catalog Cache + Offline Audio Vault)"]
    SW["Service Worker (SWR + Offline Audio Intercept)"]
  end

  subgraph Edge["Cloudflare Workers + Static Assets"]
    Router["worker/index.ts"]
    Stream["/api/stream (HTTP 206 Range Proxy + Edge Cache)"]
    Auth["/api/auth/telegram (1-Tap Bot Handshake + HMAC)"]
    Sync["/api/user/sync (Cross-Device Library Sync)"]
    Meta["/api/cover · /api/lyrics · /api/admin · /d/t/:id"]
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
  Router --> Stream & Auth & Sync & Meta
  Auth & Sync & Meta <--> KV
```

Deep-dive technical docs:
- **[`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)** — Data contracts, Compact Catalog v3 schema, API surface, and caching strategy.
- **[`docs/PLAYER_ARCHITECTURE.md`](docs/PLAYER_ARCHITECTURE.md)** — Zero-Hz audio isolation, Blind Listen rAF loop, Echoes 3.1 sonic graph, and stamp integrity.

---

## Tech Stack

| Layer | Technology |
| :--- | :--- |
| **UI & Styling** | React 19 · TypeScript (strict) · Vite 7 · Tailwind CSS v4 · Radix UI (headless) · `lucide-react` |
| **State & Data** | Zustand (persisted) · TanStack Query v5 · TanStack Virtual · `idb` · Web Worker |
| **Edge & Storage** | Cloudflare Workers + Static Assets (`@cloudflare/vite-plugin` + `cf` CLI) · Workers KV (`SONGDROP_KV`) · Cache API |
| **Quality & CI** | Biome (lint & format) · Vitest + Testing Library · Node 22 API test runner · Playwright E2E · Bundle Budget Gate |

---

## Project Structure

```text
├── index.html                  # v2 SPA entry (sync Telegram WebApp script + boot.json preload)
├── cloudflare.config.ts        # Cloudflare Workers & SONGDROP_KV binding config
├── worker/
│   └── index.ts                # Edge Worker router bridging Static Assets + /api/* + /d/t/:id
├── functions/
│   ├── api/                    # Edge handlers: stream, cover, lyrics, auth/telegram, user/sync, admin, webhook
│   └── d/t/[id].js             # Dynamic OpenGraph drop links (/d/t/:id)
├── shared/
│   └── types.ts                # Shared TypeScript contracts (Catalog v3, Track, Sync, Search)
├── src/
│   ├── routes/                 # Lazy routes: HomePage, VaultPage, DetailPages, SearchPage, LibraryPage, AdminPage
│   ├── components/             # Player studio, MiniPlayer, VirtualTrackList, CinemaModal, Passport & Crate dialogs
│   ├── services/               # audioEngine, blindListenEngine, catalogClient, cloudSync, offlineVault
│   ├── stores/                 # playerStore, libraryStore, uiStore, authStore
│   └── workers/                # catalog.worker.ts, catalogEngine.ts, catalogSearch.ts
├── public/
│   ├── sw.js                   # Offline-first Service Worker + /offline-audio/ interceptor
│   ├── manifest.json           # PWA manifest
│   └── data/                   # boot.json (30 KB), catalog.json (v3 compact), visuals.json
├── scripts/
│   └── check-bundle-budget.mjs # CI Home bundle size budget gate
└── tests/
    ├── unit/                   # Vitest unit & component tests
    ├── integration/            # Audio engine & Blind Listen flow tests
    ├── e2e/                    # Playwright mobile & desktop smoke tests
    └── api.test.mjs            # Zero-dependency Node 22 Edge API & PWA invariant tests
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
Configure secrets in `.secrets.env` (never committed) or via `cf`:
- `BOT_TOKEN` · `BOT_USERNAME` · `CHANNEL_ID` · `VAULT_CHAT_ID` · `ADMIN_USER_ID` · `ADMIN_SECRET`
- KV Namespace binding: `SONGDROP_KV`

```bash
npx cf deploy --secrets-file .secrets.env
```

---

## License

[MIT](LICENSE) © 2026 Masood (`M4SooD`)
