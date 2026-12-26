---
trigger: always_on
---

# The Song Drop — Workspace Guardrails (v2)

1. **Source of Truth (`main` v2.0):** Always edit modular TypeScript/React source in `src/`, Edge Worker/API code in `worker/` & `functions/`, or shared contracts in `shared/types.ts` — never compiled build output in `dist/` or `.cloudflare/`. For catalog updates, follow `.agents/skills/songdrop-curation/SKILL.md`.
2. **Mandatory Pre-Push Gate:** Every commit/push to `main` MUST pass with exit code `0`:
   - `npm run check` (`tsc --noEmit` + `biome check .` + `vitest run` + `node --test tests/api.test.mjs`)
   - `npm run build` (Client + Cloudflare Worker SSR build)
   - `npm run budget` (Home initial JS `<= 30 KB` App gzip / `<= 120 KB` total gzip)
3. **Architecture & Mobile Ergonomics (`390×844`):**
   - Keep `<script src="/assets/telegram-web-app.js">` synchronous in root `index.html` (never `defer`).
   - Never attach `AudioContext.createMediaElementSource(audioEl)` — use safe `audioEl.volume` ramps only (iOS lock-screen audio safety).
   - Never add a global `.hidden { display: none !important; }` rule (breaks `hidden md:flex` desktop nav).
   - All `<input>` fields MUST use `text-base sm:text-sm` (`>= 16px` on mobile) to prevent iOS Safari auto-zoom; never nest interactive `<button>` elements (WCAG 4.1.2 — use stretched-button overlays); keep tap targets `>= 40px`.
4. **Cache Versioning & Persian Quarantine:**
   - Bump `CACHE_NAME` in `public/sw.js` (`the-song-drop-vXXX`, and matching E2E expectation in `tests/e2e/pwa.spec.ts`) on every UI/JS/CSS/SW change.
   - Bump `catalog.json?v=N` + `catalog_vN` + `sd_cat_vN` in `src/services/catalogClient.ts` on every catalog update; bump `COVER_VERSION` in `src/data/homeContexts.ts` on every cover update.
   - Persian tracks (`Persian Classics`, `Persian Indie & Alt`, `Persian Rap`) MUST NEVER be placed in global rooms OR Era playlists (`Classics`, `90s`, `2000s`, `2010`–`2026`).
5. **Secrets & Deploy Safety:** Deploy via `cf deploy --secrets-file .secrets.env` (see `.secrets.env.example`); never commit `.secrets.env` or untracked local artifacts.
6. **Respect User Product Decisions:** Never re-propose Night Drive OLED, `.ir` domains, YouTube channel names on videos, video scaling/cropping, horizontal swipe-to-skip on MiniPlayer, raw track count in Home Hero subtitle, phone-number Telegram Login Widget, Next.js/MUI/heavy Framer Motion, or paid B2/R2 storage while deferred.
7. **Communication:** Respond in concise, natural Persian with clickable `file://` links.
