---
trigger: always_on
---

# The Song Drop — Workspace Guardrails

1. **Edit Source, Not Build Artifacts:** On `main` (v1.x), always edit modular files in `src/` (`src/styles/`, `src/templates/`, `src/js/`) or `curated_catalog.json` — never `public/index.html`, `public/assets/admin.js`, `public/data/catalog.json`, or `public/data/boot.json` directly. Run `python build_cloudflare_public.py` after every change.
2. **v2 Migration Branch Discipline:** Build the approved v2 stack (**React 19 + TypeScript + Vite 6 + Tailwind v4 + React Router v7 + Zustand + TanStack Query + TanStack Virtual + Radix UI + Web Worker + Hono/Zod**) exclusively on branch `feat/react-ts-v2` (see `docs/ROADMAP.md`) so `main` stays 100% live and stable until cutover.
3. **Mandatory Pre-Push Gate:** Before any `git commit` or `git push` on `main`, run and verify exit code 0 on:
   - `python build_cloudflare_public.py`
   - `python test_js_syntax.py`
   - `node --test tests/api.test.mjs`
   (On `feat/react-ts-v2`, also pass `tsc --noEmit`, `biome check`, `vitest run`, and the Home bundle budget gate ≤ 100 KB gzipped.)
4. **CSS & Responsive Safety:**
   - Never add a global `.hidden { display: none !important; }` rule (breaks `hidden md:flex` desktop nav).
   - On `main`, never use uncompiled Tailwind classes without verifying they exist in `public/assets/app.css` or `src/styles/app-custom.css`.
5. **Cache Versioning & Persian Quarantine:**
   - Bump `CACHE_NAME` in `public/sw.js` on every UI/JS/CSS push; bump `catalog.json?v=N` + `catalog_vN` + `tests/api.test.mjs` on every catalog update; bump `COVER_VERSION` on every cover update.
   - Persian tracks MUST NEVER be placed in global rooms OR Era playlists (`Classics`, `90s`, `2000s`, `2010`–`2026`).
6. **Respect User Product Decisions:** Never re-propose Night Drive OLED, `.ir` domains, YouTube channel names on videos, video scaling/cropping, horizontal swipe-to-skip on Mini-Player, Next.js/MUI/heavy Framer Motion, or paid B2/R2 storage while deferred.
7. **Communication:** Respond in concise, natural Persian with clickable `file://` links.
