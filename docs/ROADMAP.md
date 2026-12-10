# The Song Drop — Master Roadmap v2 (Production v2 Architecture & Launch Plan)

**Last Updated:** December 10, 2026  
**Production Baseline (`main`):** `HEAD a836e7b` · `sw.js` `the-song-drop-v77` · `catalog.json?v=14` (`2,277 KB` compact v3) · `boot.json?v=1` (`30 KB`) · `visuals.json?v=5` (`656` curated visuals) · `app.css?v=3` · `COVER_VERSION = v=11` · `8,942` unique visible tracks (`100.0%` official cover art) · `7` collections · `45` listening rooms · `20` eras · Modular `src/` + lazy Admin CMS (`-100 KB` off consumer bundle) · `14/14` API & invariant tests passing.

---

## 1. Completed Foundation (v1.x Archive Summary)

All catalog curation, visual branding, and v1.x stability milestones are **100% complete** on `main`:
- **Catalog & Media Integrity:** `8,942` unique visible tracks (`0` duplicates, `0` missing covers, `0` era mismatches, `0` genre-vs-room clashes, `0` missing/stale sub-filters, strict bidirectional Persian quarantine including zero Persian tracks in Era playlists). `656` YouTube Live & Music Video screenings (`352` Live + `304` Music Videos) cleanly classified into 5 broad genres.
- **Visual Identity & Covers:** Warm Obsidian (`#07080c`), Amber Gold (`#f6b856`), Matte Ivory (`#efece1`), self-hosted `Plus Jakarta Sans` + `Vazirmatn`, `65/65` Full-Bleed Option A artist covers (`800×800 .jpg` + `400×400 .webp`).
- **Home & Cold-Boot Hardening:** `boot.json` (`30 KB`) progressive cold-boot hydration, Editorial Vinyl Liner-Note **The Daily Pressing** (deterministic 365-day cycle + full-listen Passport stamp), **Blind Listen** darkroom reveal, artist-diverse 32-track **Fresh Drops**, lazy `IntersectionObserver` **Screening Room**, O(k) Fisher–Yates sampling, and CWV CLS/LCP/INP hardening.
- **Modularization & Edge API:** Monolith extracted into `src/` (`styles/`, `templates/`, `js/01..06`, lazy `admin-console.js`); 10 Cloudflare Pages Functions (`stream.js`, `webhook.js`, `auth/telegram.js`, `admin.js`, `cover.js`, `lyrics.js`, `d/t/[id].js`, `new-tracks.js`, `send-track.js`, `health.js`) live on `https://poabm-music.pages.dev`.

---

## 2. Target Production Stack (v2 — Performance-First & Resume-Grade)

> **Migration Strategy:** Build v2 cleanly on branch **`feat/react-ts-v2`** while `main` remains 100% live and untouched. Merge to `main` only after full feature parity, Lighthouse CWV verification, and automated test gates pass.

### A. Frontend Stack & Strict Bundle Budget

| Layer | Technology | Gzip Budget | Concrete Performance & Engineering ROI |
| :--- | :--- | :---: | :--- |
| **Core & Bundler** | **React 19 + TypeScript 5.8 (`strict: true`) + Vite 6** | ~45 KB | True route & modal Code-Splitting (`React.lazy`); Home route loads only Home code (~85–95 KB total gzipped vs. ~145 KB monolithic inline script). |
| **Styling** | **Tailwind CSS v4 (`@tailwindcss/vite`)** | ~14 KB | Rust Oxide engine, zero CSS drift forever, native `@theme` tokens for Warm Obsidian / Amber Gold / Matte Ivory. |
| **Accessible UI Primitives** | **Radix UI** (micro-packages only: `Dialog`, `Slider`, `Tabs`, `Tooltip`) | ~8 KB | Zero imposed styling (preserves 100% bespoke vinyl aesthetic) + production focus trapping, Escape/backdrop dismiss, keyboard a11y, and precision seek/volume sliders. |
| **Icons** | **`lucide-react`** | ~6 KB | ES-module tree-shaking (bundles only ~40 imported icons); eliminates runtime `data-lucide` DOM scanning completely. |
| **Routing** | **React Router v7 (SPA mode)** | ~12 KB | Clean URL/hash routing compatible with Telegram Mini App `BackButton`, deep links (`/d/t/:id`, `?track=`), and lazy route chunks. |
| **Client & Audio State** | **Zustand** (`usePlayerStore`, `useLibraryStore`, `useUiStore`) | ~1.2 KB | Atomic selector subscriptions — toggling Play/Pause or Like re-renders ONLY the affected button (sub-millisecond INP, zero manual cross-page DOM syncing). |
| **Server & Async State** | **TanStack Query (`@tanstack/react-query`)** | ~13 KB | Declarative SWR caching, deduplication, and retries for `boot.json`, `catalog.json`, `visuals.json`, `/api/lyrics`, `/api/new-tracks`, and `/api/user/sync`. |
| **List Virtualization** | **TanStack Virtual (`@tanstack/react-virtual`)** | ~3.5 KB | Renders only ~14 visible rows in 770-track rooms (`Concrete & Cadence`) and 2,000+ Artist grids → ~10× faster opening & locked 60fps mobile scroll. |
| **Off-Main-Thread Compute** | **Native Web Worker (`src/workers/catalog.worker.ts`)** | **0 KB** | Offloads 8,942-track Compact v3 hydration + diacritics/Persian-folded Levenshtein fuzzy search off the UI thread → **INP < 16ms** while typing. |
| **Offline Storage** | **`idb`** (thin promise wrapper over IndexedDB) | ~1.2 KB | Clean typed persistence for `catalog_v14`, `songdrop_audio_db` offline tracks, and user state fallback. |
| **PWA & Offline Audio** | **Custom Service Worker (`vite-plugin-pwa` `injectManifest`)** | ~2 KB | Automatic hashed asset precaching + **SW `206 Partial Content` Range responder** directly from IndexedDB (eliminates iOS Safari Blob URL RAM spikes!). |
| **Quality, Lint & Tests** | **Biome + Vitest + React Testing Library + Playwright** | **0 KB prod** | Single Rust binary for lint/format; unit/integration tests + E2E smoke tests + **CI Bundle Budget Gate** (fails if Home initial JS > 100 KB gzipped). |

### B. Backend Stack (Cloudflare Edge — Zero Server Cost)

| Layer | Technology | Concrete ROI |
| :--- | :--- | :--- |
| **Runtime** | **Cloudflare Pages Functions (Workers Edge)** | `$0/month`, zero cold starts, 300+ global edge PoPs, native `Cache API` + `POABM_KV`. |
| **Language & Contracts** | **TypeScript (`functions/**/*.ts`) + `shared/types.ts`** | **End-to-End Type Safety** shared directly between React frontend and Edge APIs. |
| **Router & Middleware** | **Hono (`~12 KB`) + Zod** | Unified CORS allowlist, Telegram `initData` HMAC-SHA256 verification middleware, structured error handling, strict Zod payload validation, and typed Hono RPC client. |
| **User Cloud Sync** | **`POABM_KV` (`/api/user/sync`)** | Cross-device sync of Likes, Personal Playlists, Taste Profile, and Daily Pressing Stamps keyed by verified Telegram User ID (`user:<tg_id>`). |

### C. Explicitly Rejected Bloat (Do NOT Introduce)
- **❌ Next.js:** Adds SSR/Edge runtime complexity and hurts offline-first continuous audio SPA ergonomics; OpenGraph SEO is already solved cleanly at the edge by `functions/d/t/[id].js`.
- **❌ MUI / Ant Design / Chakra UI:** +150–300 KB bloat and clashes with our bespoke Warm Obsidian vinyl-collector aesthetic.
- **❌ Full Framer Motion (`~40 KB`):** Use GPU-composited CSS animations + native Pointer Events / CSS View Transitions for 60–120fps motion at ~0 KB.
- **❌ Backblaze B2 / Cloudflare R2 Migration (Deferred):** Explicitly deferred by user due to storage/operational cost; keep Telegram Bot API streaming (`stream.js` Range proxy + Edge Cache + 404 Self-Heal) for v2.0 launch.

---

## 3. Target Repository Blueprint (`feat/react-ts-v2`)

```text
song-drop/
├── shared/
│   └── types.ts                  # Shared Track, Playlist, Visual, UserSync, ApiResponse types
├── functions/
│   ├── api/
│   │   ├── [[route]].ts          # Hono Edge Router (CORS, HMAC Auth, Zod validation, /user/sync, /admin, /lyrics, /new-tracks, /auth/telegram)
│   │   ├── stream.ts             # Dedicated raw HTTP 206 Range streaming + Edge Cache + Self-Heal
│   │   ├── cover.ts              # Allowlisted HTTPS cover proxy (SSRF-safe, 30d Edge Cache)
│   │   └── webhook.ts            # Telegram Bot webhook (/start, auth_<token>, channel indexing)
│   └── d/t/[id].ts               # Dynamic OpenGraph drop links
├── src/
│   ├── main.tsx                  # React 19 entry + QueryClient + RouterProvider
│   ├── styles/
│   │   └── index.css             # Tailwind v4 @import + @theme Warm Obsidian tokens
│   ├── workers/
│   │   └── catalog.worker.ts     # Compact v3 hydration + fuzzy Persian/Latin search engine
│   ├── stores/
│   │   ├── playerStore.ts        # Zustand audio engine, queue, shuffle/repeat, volume micro-ramps, sleep timer
│   │   ├── libraryStore.ts       # Favorites, personal playlists, Daily Stamps, offline vault, tasteProfile v2
│   │   └── uiStore.ts            # Cinema PiP modal, Profile sheet, dialogs, toasts
│   ├── services/
│   │   ├── audioEngine.ts        # Singleton HTMLAudioElement + MediaSession + iOS Stall Watchdog (ZERO WebAudio!)
│   │   ├── catalogClient.ts      # boot.json fast-path + catalog.json background hydration + idb cache
│   │   ├── offlineVault.ts       # IndexedDB songdrop_audio_db + SW 206 Range support
│   │   └── telegram.ts           # Telegram WebApp SDK bridge, Haptics, BackButton, 1-Tap Auth
│   ├── components/
│   │   ├── layout/               # TopNav, MobileNav, AmbientGlow, SplashFade
│   │   ├── player/               # MiniPlayer, FullscreenPlayer, LyricsPanel, QueuePanel, EchoesPanel, VolumeBar
│   │   ├── cards/                # RoomCard, TrackRow, DailyPressingCard, BlindListenCard, CinemaCard
│   │   └── overlays/             # CinemaModal (YouTube IFrame + PiP), ProfilePassportSheet, StoryShareModal, SleepTimerModal
│   ├── routes/
│   │   ├── HomePage.tsx          # Eager chunk (LCP-optimized)
│   │   ├── VaultPage.tsx         # Lazy chunk (Collections, Rooms, Eras, Visuals — TanStack Virtual)
│   │   ├── SearchPage.tsx        # Lazy chunk (Web Worker fuzzy search + Recent Searches + Genre cards)
│   │   ├── LibraryPage.tsx       # Lazy chunk (Liked, Personal Playlists, On Repeat, Forgotten Gems, Offline)
│   │   ├── PlaylistDetailPage.tsx# Lazy chunk (Sticky header, Sub-filters, Inline Search, Virtualized tracks)
│   │   ├── ArtistDetailPage.tsx  # Lazy chunk (Word-boundary Visuals + Virtualized tracks)
│   │   ├── GenreDetailPage.tsx   # Lazy chunk (Parity with PlaylistDetailPage)
│   │   └── AdminPage.tsx         # Lazy chunk (Admin CMS — never downloaded by regular listeners)
│   └── sw.ts                     # Custom Service Worker (precaching + SWR media cache + 206 offline Range)
├── scripts/
│   └── build_catalog.py          # Python catalog compiler (curated_catalog.json → public/data/catalog.json + boot.json)
└── tests/
    ├── api.test.mjs              # Edge API & security tests (Node 22)
    └── unit/*.test.ts            # Vitest unit tests (stores, search worker, pacing, Daily Pressing)
```

---

## 4. Granular 5-Phase Execution Plan

### Phase 1 — v2 Foundation, Audio Core & Web Worker (`feat/react-ts-v2`)
- **Tasks:**
  1. Create branch `feat/react-ts-v2`; scaffold `package.json`, `vite.config.ts`, `tsconfig.json` (`strict: true`), `biome.json`, Tailwind v4 `@theme` tokens, and `shared/types.ts`.
  2. Extract Python catalog compiler (`build_cloudflare_public.py` data logic → `scripts/build_catalog.py`) emitting `public/data/catalog.json` + `public/data/boot.json`.
  3. Build `src/workers/catalog.worker.ts` (Compact v3 hydration + diacritics/Persian-folded Levenshtein fuzzy search + curated room pacing).
  4. Build `src/services/catalogClient.ts` (`boot.json` <300ms fast boot + background `catalog.json` hydration + `idb` cache) and `src/services/telegram.ts`.
  5. Build `src/services/audioEngine.ts` + `src/stores/playerStore.ts`:
     - Safe `audioEl.volume` **120ms micro-ramps** on Pause/Skip and **3s fade** on Sleep Timer end (zero `AudioContext`, 100% iOS lock-screen safe).
     - iOS Stall Watchdog, MediaSession metadata/controls, artist-spaced `shuffleArray`, `originalQueue` preservation, and `songdrop_taste_v2` (play counts + 21-day decay timestamps).
- **Acceptance Criteria:** `npm run build` succeeds, `tsc --noEmit` + `biome check` + Vitest unit tests for worker & audio store pass with 0 errors.

### Phase 2 — Home, Mini-Player & Fullscreen Listening Studio
- **Tasks:**
  1. Implement `AppShell` (`TopNav`, `MobileNav`, `AmbientGlow`, Radix `Dialog` toast/modal layers) + `React Router v7` routes with `React.lazy`.
  2. Port **HomePage** with 100% visual & CWV parity: `Jump Back In`, `Context Switcher & Hero Spotlight`, Editorial Vinyl Liner-Note **The Daily Pressing** (full-listen stamp), artist-diverse 32-track **Fresh Drops**, lazy **Screening Room** rail, **By Era** strip, and **Blind Listen**.
  3. Port **MiniPlayer** (seekable bar, Prev/Play/Next, swipe-up to expand — NO horizontal swipe-to-skip) and **FullscreenPlayer**:
     - Add missing **"Add to Playlist"** button directly in Fullscreen Player!
     - Add tactile `touchmove` horizontal swipe-to-skip physics with subtle tilt + haptic feedback on artwork sleeve.
     - Radix `Slider` for precision scrubbing & volume with floating timecode tooltip.
     - Companion panels: **Synced Lyrics** (tap-to-seek + haptic), **Up Next Queue**, and **Echoes 2.0** (with Smart Radio 2-Skip Pivot & Start Radio).
- **Acceptance Criteria:** Initial Home JS gzipped `< 100 KB`, Lighthouse Mobile Performance ≥ 95, CLS = `0.000`, INP < 50ms, continuous audio playback across route transitions.

### Phase 3 — Virtualized Vault, Worker Search, Library & Screening Room
- **Tasks:**
  1. **VaultPage** (Collections, 45 Rooms, 20 Eras, 656 Visuals with search + clear `×` button + 5 genre filters).
  2. **PlaylistDetailPage, ArtistDetailPage & GenreDetailPage** with full UI parity (sticky scroll headers, inline search, sub-filter pills, `.pl-play-cta`, word-boundary Artist→Visuals matching, and **`TanStack Virtual`** for instant 60fps rendering of 700+ track lists).
  3. **SearchPage** powered by `catalog.worker.ts` (instant non-blocking typing, `"Did you mean"` fuzzy suggestions, `PERSIAN_SEARCH_ALIASES`, Recent Searches recorded on mobile tap, and Cross-Entity Bridge Chips).
  4. **LibraryPage** (Liked Songs, Personal Playlists with safe overflow `⋯` menu instead of exposed mobile delete icon, `On Repeat` & `Forgotten Gems` auto-mixes using `songdrop_taste_v2`, and Offline Vault).
  5. **CinemaModal** (YouTube IFrame API, uncropped 16:9 with transient chrome veil masks, Mini-Video PiP with audio mutual exclusion, human-readable quality labels `480p`/`360p`).
- **Acceptance Criteria:** Opening 770-track `Concrete & Cadence` renders in < 16ms; typing in Search has zero dropped frames on mobile throttling.

### Phase 4 — Collector Profile, Offline SW `206` Range, Lazy Admin & Backend v2 (Hono + Cloud Sync)
- **Tasks:**
  1. Port **Vinyl Passport Profile Sheet** (Tier progress, serial number, Share Card PNG with `navigator.share({ files })` Telegram WebView fallback, Backup/Restore v2, PWA Install CTA) + **1-Tap Telegram App Connect**.
  2. Upgrade Service Worker (`src/sw.ts`) with **IndexedDB `206 Partial Content` Range responder** for offline tracks (eliminating iOS Safari Blob URL RAM pressure).
  3. Port **AdminPage** as a strict lazy route chunk (never loaded by regular users).
  4. **Backend v2 Upgrade (`functions/`):**
     - Migrate Edge APIs to **TypeScript + Hono + Zod** (`functions/api/[[route]].ts`) sharing `shared/types.ts`, keeping `stream.ts`, `cover.ts`, `webhook.ts`, and `d/t/[id].ts` ultra-lean.
     - Ship **`GET/PUT /api/user/sync`** backed by `POABM_KV` (`user:<tg_id>`) + TanStack Query background sync so Telegram-authenticated listeners keep Likes, Personal Playlists, Daily Stamps, and Taste Profile synced across all devices!
- **Acceptance Criteria:** Cross-device Telegram Cloud Sync verified; offline playback works in Airplane Mode with seeking; Admin chunk stays 100% isolated.

### Phase 5 — CI Hardening, E2E Verification & Production Cutover (`main`)
- **Tasks:**
  1. Upgrade `.github/workflows/ci.yml` with 5 mandatory gates: `tsc --noEmit`, `biome check`, `vitest run`, `node --test tests/api.test.mjs`, and **Bundle Size Budget check** (Home chunk ≤ 100 KB gzipped).
  2. Add Playwright E2E smoke tests (Cold Boot from `boot.json`, Play track, Switch tabs, Search, Blind Listen, Daily Pressing).
  3. Final visual & real-device audit (Desktop, Mobile Safari iOS, Android Chrome, Telegram Mini App).
  4. Merge `feat/react-ts-v2` → `main` and deploy to Cloudflare Pages (`https://poabm-music.pages.dev`).

---

## 5. Future Post-Launch Signature Ideas (v2.1+ Backlog)
- **"Drop a Song" Personal Envelope:** Share links with a 1-line dedication (`/d/t/[id]?n=...&from=...`) opening a sealed-sleeve preview.
- **Telegram Inline Bot (`@TheSongDropBot <song>`) + `tg.shareToStory()`:** Instant in-chat song drops & 1-tap Story cards.
- **Session-Adaptive "Drift Radio" Slider:** 3-stop Echoes control (*Stay Close · Balanced · Far Out*).
- **Collector Profile "Sonic Compass":** 4-axis ambient radar rendered onto the shareable Vinyl Passport PNG.
- **Optional Mediascale (when budget allows):** Execute `docs/MEDIA_MIGRATION_BLUEPRINT.md` (Backblaze B2 + Cloudflare CDN + `-14 LUFS` normalization).
