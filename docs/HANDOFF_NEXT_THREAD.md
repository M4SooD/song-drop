# Next-Thread Handoff — The Song Drop

## Current Checkpoint (Dec 10, 2026)
- **Workspace:** `C:\WORK\Projects\SongDrop` (set this folder as your active workspace in Antigravity)
- **GitHub:** `https://github.com/M4SooD/song-drop` (`main` at `a836e7b`, working tree clean)
- **Live URL:** `https://poabm-music.pages.dev`
- **Active Versions (`main`):** `sw.js` = `the-song-drop-v77` · `catalog.json?v=14` (`catalog_v14`, `2,277 KB`) · `boot.json?v=1` (`30 KB`) · `visuals.json?v=5` · `COVER_VERSION` = `v=11` · `app.css?v=3`
- **Vault Size:** `8,942` unique visible tracks (`100.0%` official cover art, `0` duplicates, `0` genre/era/sub-filter clashes, strict Persian quarantine) · `656` curated visuals (`352` Live + `304` Music Videos) · `7` collections · `45` listening rooms · `20` eras
- **Current Architecture (`main`):** Modular `src/` (`src/styles/app-custom.css`, `src/templates/*.html`, `src/js/01..06-*.js`, lazy `src/js/admin-console.js`) assembled by `build_cloudflare_public.py` (`public/index.html` = `562 KB` + lazy Admin `81 KB`) · `14/14` tests passing (`node --test tests/api.test.mjs`)
- **Approved Next Major Milestone (see `docs/ROADMAP.md`):**
  - **v2 Stack Migration on branch `feat/react-ts-v2`** (keep `main` live and untouched until v2 reaches 100% parity):
    - **Frontend:** `React 19 + TypeScript (strict) + Vite 6 + Tailwind CSS v4 + React Router v7 + Zustand + TanStack Query + TanStack Virtual + Radix UI (headless) + lucide-react + Web Worker (catalog/search) + idb + Biome + Vitest`
    - **Backend (Phase 4):** Upgrade `functions/` on Cloudflare Pages Functions to `TypeScript + Hono + Zod + shared/types.ts` + new `/api/user/sync` on `POABM_KV`
    - **Note:** Backblaze B2 / Cloudflare R2 migration is explicitly deferred due to cost.

---

## Ready-to-Paste Starter Prompt for Your New Thread

Copy and paste this into your brand-new Antigravity thread after opening `C:\WORK\Projects\SongDrop` as your active workspace:

```text
سلام! قبل از هر کاری AGENTS.md، docs/HANDOFF_NEXT_THREAD.md و docs/ROADMAP.md رو بخون.
آماده باش که فاز ۱ مهاجرت v2 (راه‌اندازی اسکلت React 19 + TypeScript + Vite 6 + Tailwind v4 + React Router v7 + Zustand + TanStack Query + Web Worker) رو روی شاخه feat/react-ts-v2 شروع کنیم.
```
