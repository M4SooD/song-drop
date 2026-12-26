# The Song Drop — Master Roadmap (v2.0 Live & Post-Launch Backlog)

**Last Updated:** December 26, 2026  
**Production Deployment (`main`):** `https://the-song-drop.masdood123.workers.dev` · Cloudflare Workers + Static Assets (`SONGDROP_KV`) · React 19 + TypeScript (strict) + Vite 7 + Tailwind CSS v4 · `8,935+` curated tracks · `43` listening rooms · `20` sonic eras · `656` Screening Room visuals.

---

## 1. Completed Milestones (v2.0 Launch + Council Sprints 1–3)

### v2.0 Core Migration (Shipped to `main`)
- **Frontend Stack:** Full rewrite to React 19, strict TypeScript, Vite 7, Tailwind CSS v4, React Router v7, Zustand, TanStack Query v5, TanStack Virtual, Radix UI (headless), `idb`, and dedicated Catalog Web Worker (`catalog.worker.ts`).
- **Cold Boot & Bundle Discipline:** `30 KB` `boot.json` first-paint hydration + background Compact Catalog v3 hydration + CI-enforced Home bundle budget (`<= 30 KB` App JS / `<= 120 KB` total gzipped).
- **Audio & Listening Studio:** Zero-Hz root re-render isolation, iOS lock-screen safe `HTMLAudioElement` engine (zero `createMediaElementSource`), Media Session controls, LRCLIB synced lyrics, offline IndexedDB Audio Vault + Service Worker `/offline-audio/` responder, and 1-Tap Telegram Cloud Sync (`SONGDROP_KV`).
- **4-Layer CI Gate:** `tsc --noEmit`, Biome, Vitest + Testing Library, Node 22 Edge API tests, Playwright E2E (Chromium + Mobile WebKit), and Bundle Budget gate.

### Council Sprint 1 — Resilience, Ergonomics & Audio Polish (Shipped)
- Equal-power volume ramps, bounded self-healing on stale streams, `512 KB` next-track pre-warm, and LRCLIB `[offset:]` + pulsing interlude dots.
- Mobile `390×844` tap-target and focus hygiene (`>= 40px` hit areas, `>= 16px` mobile inputs, zero nested buttons, `RouteErrorBoundary` keyed by `pathname`).

### Council Sprint 2 — 10/10 Signature Craft (Shipped)
- **Sealed Drop Dedications:** Personalized share links (`/d/t/:id?n=...&from=...`) opening `SealedDropOverlay` with 1-tap unseal & playback.
- **Telegram Inline Bot:** `@TheSongDropBot` inline search directly inside Telegram chats.
- **Daily Pressing 7-Day Wax Seal Streak** & **1080×1080 RTL/LTR Vinyl Passport & Lyric Share Cards**.
- **Dual-Orb CSS Houdini Aura** (`@property --accent-r/g/b`), **WAAPI FLIP Picture-in-Picture** in `CinemaModal`, **Echoes 3.2** IDF sonic graph, and **Blind Listen 2.0**.

### Council Sprint 3 — Edge Unification, Route Splitting & Stress Verification (Shipped)
- **Edge Unification (`functions/_shared/`):** Consolidated `auth.js` (uniform 24h `auth_date`, constant-time secret compare, `Cache-Control: no-store`) and `catalogMemo.js` (5-min `O(1)` `WeakMap` catalog index for `/d/t/:id` & `/d/og`), CSP headers + expanded rate limiting + oldest-entry eviction in `worker/index.ts`, HTML-escaped `waitUntil` webhook acks, 30s memoized `/api/health`, and sanitized `trackStats` sync.
- **Frontend Modularity & A11y:** Split `DetailPages.tsx` into `DetailShared.tsx`, `PlaylistDetailPage.tsx`, `ArtistDetailPage.tsx`, and `GenreDetailPage.tsx`; Back-navigation scroll restoration (`useNavigationType() !== 'POP'`); bounded `libraryStore` `trackStats` (2,000 cap); roving-focus Search scope `tablist`; labeled Admin input.
- **Ultra-Lite & Stress Tests:** `/lite/` `boot.json` fast-path + Service Worker offline SWR caching, `tests/unit/offlineVault.test.ts`, and `tests/e2e/stress.spec.ts` (Home `CLS <= 0.05` + real offline banner verification).

---

## 2. Clean Post-Launch Backlog (v2.1+ Candidates)

- **Session-Adaptive "Drift Radio" Control:** 3-stop Echoes 3.2 knob (*Stay Close · Balanced · Far Out*) adjusting IDF genre/era radius on the fly.
- **Collector Profile "Sonic Compass":** 4-axis taste radar rendered onto the shareable `1080×1080` Vinyl Passport PNG.
- **Playwright Visual Regression Baselines:** Automated screenshot diffs on `390×844` and `1440×900` for Home, FullscreenPlayer, and PlaylistDetailPage.
- **Bundle Headroom Watch:** Extend `scripts/check-bundle-budget.mjs` to track CSS gzip size and warn when total JS headroom drops below `5 KB`.
- **Telegram Story Sharing (`tg.shareToStory`):** 1-tap story export for Vinyl Passport & Lyric Cards inside Telegram Mini App.

---

## 3. Permanently Rejected Ideas (Do NOT Re-Propose)
- Night Drive OLED mode · `.ir` domains · horizontal swipe-to-skip on MiniPlayer · YouTube channel names under Screening Room videos · scaling/cropping Screening Room videos · raw track count in Home Hero subtitle · phone-number Telegram Login Widget · Next.js / MUI / heavy Framer Motion · paid B2/R2 storage while deferred.
