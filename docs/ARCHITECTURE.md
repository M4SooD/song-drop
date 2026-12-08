# The Song Drop — Technical Architecture Reference

## 1. Build & Asset Pipeline
- **Builder:** `build_cloudflare_public.py` (portable via `BASE_DIR = os.path.dirname(os.path.abspath(__file__))`).
  - Reads `curated_catalog.json`, `artwork_cache.json`, `assets/highres_covers/`, and `assets/`.
  - Generates `public/index.html` (~648 KB monolithic SPA shell) and `public/data/catalog.json` (~2,161 KB Compact Catalog v3).
- **CSS:** `public/assets/app.css` (compiled Tailwind v3.4.15 + P0 utility sync) + inline `<style>` in `build_cloudflare_public.py`.
- **Icons:** `public/assets/icons.min.js` (15 KB custom inline-SVG Lucide subset, 84 icons).
- **Fonts:** Self-hosted `.woff2` (`Plus Jakarta Sans` + `Vazirmatn`) precached in `public/sw.js`.

## 2. Compact Catalog v3 Schema (`public/data/catalog.json`)
Columnar format cutting raw JSON payload by ~54%:
- `v`: `3`
- `pl_names`: `string[]` (playlist index table)
- `g_names`: `string[]` (genre index table)
- `t_rows`: Array of 13-element tuples:
  `[short_id, message_id, title, artist, album, year, duration, cover_url_packed, pl_indices[], genre_indices[], subfilters_by_pl_idx, legacy_sub_filter, hidden_int]`
  - Cover URL packing: `dz:` → `https://cdn-images.dzcdn.net/images/cover/`, `ez:` → `https://e-cdns-images.dzcdn.net/images/cover/`.
- `a_rows`: `[name, track_count, packed_img_url]`
- Client hydrates via `hydrateCompactCatalog(raw)` (returns shallow clone so IndexedDB `catalog_v7` stores ONLY compact `raw` without bloat).

## 3. Edge API Endpoints (`functions/`)

| Endpoint | Method | Purpose & Bindings |
| :--- | :--- | :--- |
| `functions/api/stream.js` | `GET`/`HEAD`/`OPTIONS` | HTTP `206` Range audio proxy (`256 KB`/`512 KB` Edge Cache windows, `POABM_KV` `meta_<id>` cache, `fetchWithSelfHeal` on 404 across single & multi-chunk streams, optional `R2_BUCKET` / `LARGE_AUDIO_BASE_URL` / `TG_BOT_API_URL`). |
| `functions/api/auth/telegram.js` | `GET`/`POST` | 1-Tap Bot Deep-Link Auth (`POST {action:"start"}` → KV `auth_tok_<tok>` 5m TTL → `GET ?token=<tok>` poll), Telegram Login Widget HMAC-SHA256 verification, and 24h Edge-cached Telegram avatar proxy (`GET ?avatar=<uid>`). |
| `functions/api/webhook.js` | `POST` | Telegram Bot webhook (`X-Telegram-Bot-Api-Secret-Token`): handles `/start auth_<token>` 1-tap connect handshake, `/start track_<id>` deep-links, `/id`, and Vault channel auto-indexing. |
| `functions/api/cover.js` | `GET`/`OPTIONS` | Allowlisted HTTPS cover art proxy (SSRF-protected, 30-day immutable Edge Cache, omits `image/avif` to protect Canvas export). |
| `functions/api/lyrics.js` | `GET` | LRCLIB synced/plain lyrics proxy with 24h positive & 1h negative Edge caching. |
| `functions/api/admin.js` | `GET`/`POST`/`OPTIONS` | Trusted-origin CORS + Telegram `initData` HMAC-SHA256 / `x-admin-secret` auth for `catalog_overrides` & `new_tracks_list` in `POABM_KV`. |
| `functions/api/new-tracks.js` | `GET` | Edge-cached (`s-maxage=30, stale-while-revalidate=120`) feed of KV-indexed tracks & overrides. |
| `functions/api/send-track.js` | `POST` | Telegram `initData`-authenticated direct-to-chat track delivery. |
| `functions/api/health.js` | `GET` | Binding & runtime diagnostics. |
| `functions/d/t/[id].js` | `GET` | Dynamic OpenGraph Drop Links resolving title, artist, album & cover from Compact Catalog v3 + `POABM_KV` fallback, redirecting to `/?track=<id>`. |

## 4. Service Worker & Offline Vault (`public/sw.js`)
- Current version: `the-song-drop-v60`.
- **Precache:** Shell, fonts, icons, `app.css?v=2`, `icons.min.js?v=1`, `telegram-web-app.js`.
- **Media Cache (`the-song-drop-media-v1`):** Cache-First bounded to 400 entries for `/api/cover`.
- **SWR:** `/api/lyrics`, `/data/catalog.json`, `/data/visuals.json`, `/assets/*` (returns safe `503` Response when uncached + offline).
- **Audio Bypass:** Range requests & `/api/stream` bypass SW completely to protect iOS Safari `<audio>` streaming; offline tracks are stored as Blobs in IndexedDB (`songdrop_audio_db`).

## 5. Required Cloudflare Pages Bindings & Env Vars
- **KV Namespace:** `POABM_KV`
- **Env Vars:** `BOT_TOKEN`, `VAULT_CHAT_ID`, `ADMIN_USER_ID`, `ADMIN_SECRET`, `TELEGRAM_WEBHOOK_SECRET`, optional `BOT_USERNAME`, `APP_URL`, `CHANNEL_ID`, `TG_BOT_API_URL`, `LARGE_AUDIO_BASE_URL`, optional R2 binding `R2_BUCKET`.
