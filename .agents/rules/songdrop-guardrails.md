---
trigger: always_on
description: Core engineering guardrails and verification invariants for The Song Drop workspace.
---

# The Song Drop — Workspace Guardrails

1. **Edit Source, Not Build Artifacts:** Always edit `build_cloudflare_public.py` (not `public/index.html`) and `curated_catalog.json` (not `public/data/catalog.json`). Run `python build_cloudflare_public.py` after every change.
2. **Mandatory Pre-Push Gate:** Before any `git commit` or `git push`, run and verify exit code 0 on:
   - `python build_cloudflare_public.py`
   - `python test_js_syntax.py`
   - `node --test tests/api.test.mjs`
3. **CSS & Responsive Safety:**
   - Never add a global `.hidden { display: none !important; }` rule (breaks `hidden md:flex` desktop nav).
   - Never use uncompiled Tailwind classes without verifying they exist in `public/assets/app.css` or `<style>`.
4. **Cache Versioning:** Bump `CACHE_NAME` in `public/sw.js` on every UI/JS/CSS push; bump `catalog.json?v=N` + `catalog_vN` + `tests/api.test.mjs` on every catalog update; bump `COVER_VERSION` on every cover image update.
5. **Respect User Product Decisions:** Never re-propose Night Drive OLED, `.ir` domains, YouTube channel names on videos, video scaling/cropping, or horizontal swipe-to-skip on Mini-Player.
6. **Communication:** Respond in concise, natural Persian with clickable `file://` links.
