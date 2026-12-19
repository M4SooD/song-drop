# AGENTS.md — The Song Drop Engineering Harness (v2)

> **Project:** **The Song Drop** (`https://the-song-drop.masdood123.workers.dev` · `https://github.com/M4SooD/song-drop`)
> **Workspace Root:** `C:\WORK\Projects\SongDrop`
> **Stack (`main` v2.0):** React 19 + TypeScript (strict) + Vite 7 + Tailwind CSS v4 + React Router v7 + Zustand + TanStack Query + TanStack Virtual + Radix UI (headless) + `lucide-react` + Web Worker (`catalog.worker.ts`) + `idb` + Biome + Vitest + Playwright · Edge Runtime: Cloudflare Workers + Static Assets (`worker/index.ts`, `functions/`) + `SONGDROP_KV`.

---

## 1. Progressive Disclosure Map

- **Technical Architecture & API Contracts:** `docs/ARCHITECTURE.md`
- **Player, Blind Listen & Echoes Engine:** `docs/PLAYER_ARCHITECTURE.md`
- **Roadmap & Backlog:** `docs/ROADMAP.md`
- **Catalog Curation & Cover Art Spec:** `.agents/skills/songdrop-curation/SKILL.md`
- **Release & Deploy Runbook:** `.agents/skills/songdrop-release/SKILL.md`

---

## 2. Mandatory Pre-Push Verification Gate

Every push to `main` **MUST** pass all checks with exit code `0`:

```powershell
npm run check      # tsc --noEmit + biome check + vitest + node --test tests/api.test.mjs
npm run build      # Production client + Worker SSR build
npm run budget     # Home JS bundle budget (<= 30 KB app gzip / <= 120 KB total gzip)
```

- **Shell:** Windows PowerShell 5.1 (`;` not `&&`; avoid nested double quotes in `python -c`).
- **CI:** `.github/workflows/ci.yml` runs `typecheck`, `lint`, `test`, `build`, `budget`, `test:api`, and Playwright `test:e2e` on Node 22.
- **Deploy:** `cf deploy --secrets-file .secrets.env` (never commit `.secrets.env`).
- **Commits:** Conventional Commits (`feat(...)`, `fix(...)`, `perf(...)`, `chore(...)`, `docs(...)`).

---

## 3. Non-Negotiable Architecture Invariants

1. **Strict Home Bundle Budget:** Keep Home initial JS `<= 30 KB` app gzip / `<= 120 KB` total gzip. Keep non-Home routes, search indexing (`catalogSearch.ts`), dialogs, and visual modules lazy-loaded.
2. **Keep `telegram-web-app.js` Non-Deferred:** `<script src="/assets/telegram-web-app.js">` in root `index.html` MUST stay synchronous so Telegram Mini App identity works on first frame.
3. **iOS Background Audio Safety:** Never attach `AudioContext.createMediaElementSource(audioEl)` — use safe `audioEl.volume` ramps only.
4. **Mobile-First Ergonomics (`390×844`):** All `<input>` fields MUST use `text-base sm:text-sm` (`>= 16px` on mobile) to prevent iOS Safari auto-zoom; never nest interactive `<button>` elements (WCAG 4.1.2 — use stretched-button overlays); keep tap targets `>= 40px`.
5. **Cache Busting Discipline:**
   - Any UI/JS/CSS/SW change → bump `CACHE_NAME` in `public/sw.js` (`the-song-drop-vXXX`).
   - Any catalog update → bump `catalog.json?v=N` + `catalog_vN` + `sd_cat_vN` in `src/services/catalogClient.ts`.
   - Any cover update → bump `COVER_VERSION` in `src/data/homeContexts.ts`.
6. **Persian Quarantine:** Persian tracks (`Persian Classics`, `Persian Indie & Alt`, `Persian Rap`) MUST NEVER be placed in global rooms OR Era playlists (`Classics`, `90s`, `2000s`, `2010`–`2026`).

---

## 4. User Preferences & Permanently Rejected Ideas (Do NOT Re-Propose)

- **Language:** Communicate with the user in concise, natural Persian with clickable `file://` links.
- **Visual Identity:** Warm Obsidian (`#07080c`), Amber Gold (`#f6b856` / `#e4c08a`), Matte Ivory (`#efece1` / `#f8f4ec`). Boutique vinyl-collector aesthetic.
- **Covers Standard:** Full-Bleed real artist photography (0% AI faces) + minimal gold Song Drop vector emblem + crisp bottom-left serif/condensed typography.
- **Rejected Features:** Night Drive OLED mode · `.ir` domains · horizontal swipe-to-skip on MiniPlayer · YouTube channel names under Screening Room videos · scaling/cropping Screening Room videos · raw track count in Home Hero subtitle · phone-number Telegram Login Widget · Next.js/MUI/heavy Framer Motion · paid B2/R2 storage while deferred.
