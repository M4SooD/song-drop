---
name: songdrop-release
description: Standard build, cache-bust, test, and Cloudflare Pages deploy workflow for The Song Drop. Activate whenever preparing a build, bumping cache versions, or pushing changes to GitHub.
---

# The Song Drop — Release & Deploy Runbook

## 1. Version Bumps (Only Bump What Changed)
- **HTML / CSS / JS / SW changed:** Increment `CACHE_NAME` in `public/sw.js` (`the-song-drop-vXX`).
- **`public/assets/app.css` changed:** Increment `app.css?v=N` in both `build_cloudflare_public.py` and `public/sw.js`.
- **`curated_catalog.json` changed:** Increment `catalog.json?v=N` (preload + fetch), `catalog_vN` (IndexedDB get/put) in `build_cloudflare_public.py`, and the regex assertion in `tests/api.test.mjs`.
- **Playlist covers changed:** Increment `COVER_VERSION = 'v=N'` in `build_cloudflare_public.py`.

## 2. Mandatory Verification Gate (Windows PowerShell 5.1)
```powershell
python build_cloudflare_public.py
python test_js_syntax.py
node --test tests/api.test.mjs
```
All 3 commands MUST succeed with 0 failures before committing.

## 3. Clean Commit & Push
- Check `git status -s` — never stage `.bak.json`, `.ipynb`, or orphaned cover files.
- Use Conventional Commits (`feat(...)`, `fix(...)`, `perf(...)`, `chore(...)`).
- Push to `origin main` → Cloudflare Pages auto-deploys in ~30 seconds.
- For UI/layout changes, verify live on `https://poabm-music.pages.dev` at both mobile (`390×844`) and desktop (`1280×800`).
