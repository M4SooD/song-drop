# The Song Drop — Complete Project History, Open Backlog & Master Roadmap

**Last Updated:** December 8, 2026  
**Baseline:** `HEAD 49352ff` · `sw.js v60` · `catalog.json?v=7` (`2,161 KB` compact v3) · `COVER_VERSION = v=11` · `8,598` unique visible tracks · `509` curated visuals · `7` collections · `45` listening rooms · `20` eras · `14/14` automated tests passing.

---

## Part 1 — What We Built From Day 1 (Completed Milestones)

### Foundation & Stages 1–7 (Brand, Covers, Home, Player & Echoes)
- **Visual Identity & Branding:** Warm Obsidian (`#07080c`), Amber Gold (`#f6b856`), Matte Ivory (`#efece1`). Self-hosted `Plus Jakarta Sans` + `Vazirmatn` `.woff2` fonts.
- **Full-Bleed Option A Cover Art System (65/65 unique artist portraits):** Generated all 45 room + 20 era covers (`800×800` `.jpg` + `400×400` `thumb/*.webp`). Replaced legacy split-bar covers; upgraded `Kinetic Indie` (Fontaines D.C.), `Duets & Broken Hearts` (Nick Cave & PJ Harvey *Henry Lee* kiss with 2 separate clickable artist links), `Persian Classics` (vintage 1969 monochrome Googoosh stage photo; removed Tara Tiba), `Albion & Britrock` (Oasis), `Punk & 90s Alt` (Nirvana), and fixed `City Pop` (`Feat. Miki Matsubara`).
- **Vault Collection Restructure:** Added 7th Collection **`The Persian Sanctuary`** (3 Persian rooms, strictly quarantined from global Home/Echoes mixes) and moved `3AM Piano & Rain` to `The Nocturnes`.
- **Stage 7 Player & Echoes 2.0:** Matte-ivory Play CTA, full-width cinematic Mini-Player, unified warm palette across player/modals/tags, deleted dead `master-audio-modal`, `Start Radio` in Echoes, bidirectional Persian quarantine.

### Waves A–D (Audit Remediation, Performance, Search & Signature Features)
- **Wave A (`30692f0`, `f12ea67`):** Fixed uncompiled Tailwind classes, Screening Room mobile CSS, audio/video mutual pause, `openQuickSearch()`, `?track=` deep-links, `cover.js` dropped `image/avif`, Library Saved Playlists, artist-spaced `shuffleArray` + `originalQueue` preservation, bounded SW offline `/api/cover` + `/api/lyrics` caching, removed hardcoded admin secrets & locked down `admin.js` CORS, added `pumpMultiChunks` 10s timeout + 1x retry + client Stall Watchdog.
- **Wave B (`df0d096`):** Deleted dead `tailwind.min.js` (407 KB), replaced `lucide.min.js` (486 KB) with custom 15 KB `public/assets/icons.min.js` (84 icons), eliminated Home Play/Pause DOM thrashing (`syncTrackRowsInContainer`), chunked `renderGenreDetail()`, removed 350ms `/api/new-tracks` first-paint block.
- **Wave C (`87657f2`):** Renamed 5 rooms (`Quietude`, `Strange Frequencies`, `Grand Odysseys`, `Reimagined`, `Cinema & Scores`), built `paceCuratedOrder()` Curated Pacing Engine, Search 2.0 (diacritics + Persian folding + weighted ranking + 509 Visuals in Search & Artist pages), Vault Artists pagination.
- **Wave D (`d35a67d`):** Smart Mutual-Exclusion Mini-Video PiP (`body.cinema-pip-active`), Blind Listen darkroom blur-reveal, `songdrop_taste_v1` + Listening DNA. *(Night Drive OLED was shipped then removed per user preference.)*

### Buckets 1–3 (Profile, Search 2.5, Compact Catalog & OG Drop Links)
- **Bucket 1 (`c2993dc`):** Collector User Profile Sheet (Tier, Passport + Share Card PNG, Default Shuffle, Offline Storage, Backup/Restore v2, PWA Install CTA), unified Library subtabs, Offline Sanctuary pill, live `Sleep Timer` `mm:ss` countdown, `navigator.vibrate` fallback, padded `icon-512-maskable.png`, `stream.js` `fetchWithSelfHeal`, `webhook.js` `/start` deep-links.
- **Bucket 2 (`489f280`):** Search 2.5 (`PERSIAN_SEARCH_ALIASES`, Levenshtein fuzzy `"Did you mean"`, `Recent Searches`), `On Repeat` & `Forgotten Gems` auto-mixes in Library, Smart Radio 2-Skip Pivot.
- **Bucket 3 (`87f1f8d`):** Compact Catalog v3 columnar schema (`-54.4%` raw size + `hydrateCompactCatalog`), Dynamic OpenGraph Drop Links (`functions/d/t/[id].js`), Backblaze B2 Migration Blueprint (`docs/MEDIA_MIGRATION_BLUEPRINT.md`).

### Council Audit v3 P0 Pack, UX Craft & 8,598-Track Vault Expansion (`1eab330` → `49352ff`)
- **P0 Pack (`1eab330`, `789aab6`, `49b1d35`, `349a252`):** Synced 32 missing Tailwind utilities in `app.css`, fixed `telegram-web-app.js` non-deferred load + Haptics `selectionChanged()`, fixed Search `safeEnc` decoding, fixed `seekAudio()`, fixed iOS Stall Watchdog `loadedmetadata` resume, fixed `Space` key routing for open Cinema video, fixed `sw.js` offline SWR safety, fixed `webhook.js` `track_` prefix, added `POABM_KV` fallback in `d/t/[id].js`, fixed `stream.js` `fetchWithSelfHeal` across multi-chunk & no-Range paths, negative-cached `lyrics.js`, short-cached `new-tracks.js`, scoped `.hidden` overrides safely so desktop `md:flex` navbar stays intact.
- **1-Tap Telegram App Connect + Avatar Proxy (`7f2b527`, `3f73fb3`):** Zero-phone-number Web/PWA login via `POST /api/auth/telegram` (`action: "start"`) → `https://t.me/<bot>?start=auth_<token>` → `webhook.js` KV handshake → polling + Edge-cached `/api/auth/telegram?avatar=<id>` profile photo proxy.
- **UI & Player Craft (`cd6ed3b`, `9388833`, `8531eb1`, `df7a71f`):** Cinematic Vinyl Passport redesign of `#user-profile-sheet` (vinyl grooves, glowing avatar ring, Tier progress bar, serial number, room cover thumbnails, custom toggle switch), centered Vault/Library tabs, smooth `resetRailScroll` across all filter switches, scrollable `Curated for Right Now` rail (removed refresh button), mobile-safe Blind Listen card, seekable Mini-Player progress bar + mobile Prev button (removed redundant equalizer & horizontal swipe skip), Screening Room Shuffle + removed all YouTube channel names + uncropped native 16:9 with transient chrome veil masks.
- **Catalog Overhaul & 8,598-Track Expansion (`c1e82c2`, `5bb12f4`, `49352ff`):** Rebalanced all 18 bloated rooms (zero 200–400 track catch-all sub-filters), restored 60+ original release years on remasters/compilations + re-synced 666 Era playlists, cleaned 613 genre tags + 45 corrupted track-level genres, normalized 36 case-split artists, merged & hidden 189 exact+fuzzy duplicate tracks, imported **1,086** brand-new unique tracks from Telegram Vault export, fetched **5,505** official Deezer covers + **466** artist portraits (**99.95%** cover coverage!). Exported remaining 38 missing tracks to `C:\Users\m4soo\Downloads\poabm\STILL_MISSING_38.csv` and upgraded `The_Song_Drop_Auto_Uploader.ipynb` (smart 8-candidate duration matching + auto `<19.2 MB` compression).

---

## Part 2 — Remaining Open Issues & Technical Debt (P1 Backlog)

### A. UI / UX & Design System
1. **Fullscreen Player Missing "Add to Playlist" Button:** Users must collapse Fullscreen Player to add the current track to a personal playlist.
2. **Modal Enter/Exit Motion:** Dialog, Sleep Timer, Story Share, and Cinema Modal still snap via `.hidden` instead of 260ms spring entrance / 180ms exit (Profile Sheet already has spring motion).
3. **Fullscreen Artwork Swipe Feedback:** `#fs-sleeve-box` swipe-to-skip lacks `touchmove` horizontal drag + subtle tilt + haptic feedback.
4. **Detail Page Parity (Artist & Genre vs. Playlist):** Artist and Genre pages lack sticky scroll headers, inline search, and `.pl-play-cta` styling. On 360px phones, `.pl-inline-search.is-open` (`215px`) crowds sub-filter pills.
5. **Mobile Playlist Accidental Delete:** Trash-can delete icon is permanently visible on personal playlist covers on mobile — move into an overflow `⋯` menu.
6. **Minor Polish:**
   - `.mini-ctrl-btn` (`34px`) and mobile `.cinema-ctrl-btn` (`28px`) below 44px touch ergonomics.
   - `setCinemaQuality` toasts raw YouTube enum (`"large"`/`"medium"`) instead of `"480p"`/`"360p"`.
   - Clicking `#unmarked-pressing-card` body does nothing (only `Play Blind` button works).
   - `#vault-visual-search` lacks a clear `×` button.
   - `#toast-banner` (`z-[120]`) should be bumped to `z-[250]` above `#cinema-modal`.
   - Add keyboard focus trapping inside open modals.
   - Consolidate `:root` semantic color tokens & add automated Tailwind class-drift build gate in `build_cloudflare_public.py`.

### B. Audio Engine & Media Infrastructure
1. **Telegram 20 MB Limit & Throttling:** Streaming still relies on Telegram Bot API (`stream.js`). Execute Backblaze B2 + Cloudflare CDN zero-egress migration (`docs/MEDIA_MIGRATION_BLUEPRINT.md`).
2. **Loudness Normalization (`-14 LUFS`):** Volume varies across decades (1960s classics vs. 2026 releases). Normalize all audio to `-14 LUFS` during B2 migration.
3. **Soft `audioEl.volume` Micro-Ramps:** Add 120ms fade on Pause/Skip and 3s fade on Sleep Timer end (without WebAudio, preserving iOS lock-screen safety).
4. **`stream.js` iOS Range Caching & R2 Headers:** Add block-aligned (512 KB / 1 MB) Edge caching for Case C (iOS large Range), parallelize `findR2ObjectKey`, and add `Cache-Control` in `serveFromR2`.
5. **Offline Blob RAM Pressure on iOS:** Upgrade IndexedDB Blob URLs to a Service Worker `206 Partial Content` Range responder.
6. **Consumer Bundle Split:** Extract ~1,400 lines of Admin CMS out of `public/index.html` (`648 KB`) into `/admin`.

### C. Catalog, Search & Personalization
1. **38 Still-Missing Tracks:** Run `STILL_MISSING_38.csv` through upgraded `The_Song_Drop_Auto_Uploader.ipynb` and import.
2. **False-Positive Artist-to-Visuals Matching:** Replace `.includes(folded)` with word-boundary artist matching + Cyrillic `ӧ → o` folding (`Bjӧrk`).
3. **Recent Searches on Mobile Tap:** Call `recordRecentSearch` when tapping a search result (not just pressing `Enter`).
4. **`songdrop_taste_v2` Timestamps & Decay:** Add `{ plays, lastPlayedAt, skips }` so `On Repeat` requires `plays >= 2` with 21-day half-life decay, and `Forgotten Gems` enforces a >14-day staleness gate.
5. **Cross-Device Cloud Sync:** Sync likes, personal playlists, and `tasteProfile` per Telegram user ID in `POABM_KV` (now that 1-Tap Telegram Auth is live!).
6. **Telegram WebView PNG Download Fallback:** Use `navigator.share({ files })` fallback when `<a download>` on `blob:` URLs fails inside Telegram WebViews.

---

## Part 3 — Strategic Roadmap (Phases 1 → 4)

| Phase | Goal | Key Milestones |
| :--- | :--- | :--- |
| **Phase 1 — Craft & Audio Polish** | Close all P1 UX & data rough edges | Fullscreen "Add to Playlist", `audioEl.volume` micro-ramps, modal spring motion, artwork swipe physics, word-boundary Artist→Visuals matching, `songdrop_taste_v2`, `#toast-banner` `z-[250]`, import final 38 tracks. |
| **Phase 2 — Media Independence** | Leave Telegram 20 MB & speed limits permanently | Execute `docs/MEDIA_MIGRATION_BLUEPRINT.md`: Backblaze B2 + Cloudflare Bandwidth Alliance zero-egress CDN + `-14 LUFS` loudness normalization + instant Edge Range caching. |
| **Phase 3 — Cloud Sync & Retention** | Turn visitors into daily returning collectors | Per-Telegram-ID cloud sync (`POABM_KV`) for likes/playlists/taste; launch **The Daily Pressing**, **Drop a Song Envelopes**, **Darkroom Develop** Blind Listen choreography, and **Telegram Inline Bot**. |
| **Phase 4 — Architecture v2** | Sub-second cold boot & hi-fi playback engine | Decouple `/admin` from consumer `index.html`; split `catalog.json` into ~120 KB `boot.json` + lazy shards; Dual-Deck (`deckA`/`deckB`) gapless/crossfade engine + SW `206` offline Range responder; `:root` token system + CSS drift build gate. |

---

## Part 4 — Executive Council Creative Signature Ideas Vault (13 Ideas)

1. **"The Daily Pressing" (PM):** One curated track per 24 hours on a numbered digital sleeve with a 1-sentence curator liner note; 60s listen stamps the user's Listening Passport.
2. **"Drop a Song" Personal Envelope (Growth):** Share links with a 1-line dedication (`/d/t/[id]?n=...&from=...`) opening a tactile sealed-sleeve preview.
3. **Telegram Inline Bot (`@TheSongDropBot <song>`) + `tg.shareToStory()` (Growth):** Instant in-chat song drops & 1-tap Telegram Story cards.
4. **"Darkroom Develop" Blind Listen Choreography (Sonic/Motion):** Film-grain vignette during 30s countdown + `notificationOccurred('success')` haptic + warm amber aperture flash on reveal.
5. **Session-Adaptive "Drift Radio" Slider (ML/Discovery):** 3-stop Echoes control (*Stay Close · Balanced · Far Out*) tuning genre/era exploration distance live.
6. **"Listening Rooms by Flight" (PM):** Guided 30-minute 3-act journeys (*Warm-up → Peak → Cooldown*) across 3 rooms with progress arc.
7. **Curator's "Vinyl Side" Arc Pacing (ML/Discovery):** Deterministic daily seed pacing rooms like Side A / Side B of a vinyl record.
8. **Collector Profile "Sonic Compass" (Product Designer):** 4-axis ambient radar (*Nocturnal ↔ Kinetic*, *Acoustic ↔ Electronic*, *Vintage ↔ Modern*, *Deep Cuts ↔ Anthems*) rendered onto the shareable Passport PNG.
9. **Inline Mini-Player Queue Peek (Product Designer):** Pulling Mini-Player slightly up reveals a glassmorphic 3-track "Up Next" ribbon.
10. **Cross-Entity "Bridge Search" Graph Chips (Catalog/Search):** Artist searches surface 1-tap bridge pills (rooms + eras + live screenings).
11. **Tactile Scrubber Detents & Lyric-Tap Ripple (Sonic/Motion):** Floating timecode pill above thumb while scrubbing + `selection` haptic across synced lyric verses.
12. **Telegram Stars Patronage — "Vault Patron" (Growth):** Optional non-extractive supporter badge (zero ads, zero paywalled music) unlocking custom Passport vinyl colors.
13. **"Obsidian Glass" 3-Tier Material System (Design Systems):** Named `--glass-recessed` / `--glass-card` / `--glass-floating` elevations cutting mobile GPU overdraw.
