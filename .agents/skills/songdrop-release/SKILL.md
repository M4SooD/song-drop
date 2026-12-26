---
name: songdrop-release
description: Standard build, cache-bust, test, Cloudflare Workers deploy, and rollback workflow for The Song Drop (v2). Activate whenever preparing a build, bumping cache versions, deploying, or pushing changes to GitHub.
---

# The Song Drop — Release, Deploy & Rollback Runbook (Workers v2)

## 1. Version Bumps (Only Bump What Changed)
- **UI / JS / CSS / SW changed:** Increment `CACHE_NAME` in `public/sw.js` (`the-song-drop-vXXX`) and update the matching assertion in `tests/e2e/pwa.spec.ts`.
- **Catalog (`public/data/catalog.json`) changed:** Increment `catalog.json?v=N`, `CATALOG_CACHE_KEY`, and `CATALOG_CACHED_FLAG` in `src/services/catalogClient.ts`.
- **Playlist covers changed:** Increment `COVER_VERSION` in `src/data/homeContexts.ts`.

## 2. Mandatory Pre-Push Verification Gate (Windows PowerShell 5.1)
```powershell
npm run check
npm run build
npm run budget
npx playwright test --workers=2
```
All 4 commands MUST exit `0` before committing (`App JS gzip <= 30 KB`, `Total initial JS gzip <= 120 KB`).

## 3. Commit, Push & Deploy
- Check `git status -s` — never commit `.secrets.env`, `.bak.json`, or temporary artifacts.
- Use Conventional Commits (`feat(...)`, `fix(...)`, `perf(...)`, `chore(...)`).
- Push to `origin main`, then deploy to Cloudflare Workers:
  ```powershell
  cf deploy --secrets-file .secrets.env
  ```
- Verify live healthcheck after deploy: `GET https://the-song-drop.masdood123.workers.dev/api/health` (or custom domain) returns `200` with `{ "ok": true, "kv_ok": true }`.

## 4. Instant Rollback Procedure
1. **Worker Rollback:** Open Cloudflare Dashboard → Workers & Pages → `the-song-drop` → **Deployments** → **Rollback** to the previous known-good Version ID.
2. **Client SW Cache Healing:** If a broken client bundle was cached by `public/sw.js`, increment `CACHE_NAME` in `public/sw.js` and push/deploy a hotfix (`sw.js` is served with `max-age=0, must-revalidate` and calls `skipWaiting()` + `clients.claim()`).
3. **Post-Rollback Verification:** Confirm `GET /api/health` returns `200 { ok: true }` and verify Home renders on mobile (`390×844`) and desktop (`1440×900`).
