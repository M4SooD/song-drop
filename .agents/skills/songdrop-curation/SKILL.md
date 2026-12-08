---
name: songdrop-curation
description: Catalog curation, original release year rules, fuzzy deduplication, balanced sub-filter taxonomy, and Full-Bleed Option A cover art pipeline for The Song Drop. Activate when importing tracks, fixing room placements, or regenerating covers.
---

# The Song Drop — Catalog & Cover Curation Skill

## 1. Vault Structure
- **7 Collections:** The Groove Drops, The Riff Drops, The Nocturnes, The Blue Note Salon, The Flow Drops, The Boutiques, The Persian Sanctuary.
- **45 Listening Rooms** + **20 Eras** (`Classics` <=1989, `90s`, `2000s`, `2010`–`2026`).
- **Renamed Rooms (always map legacy names):**
  - `Feel Peace` → `Quietude`
  - `Avant-Garde & Oddities` → `Strange Frequencies`
  - `Sonic Epics (7 Min+)` → `Grand Odysseys`
  - `Cover Versions` → `Reimagined`
  - `Soundtracks` → `Cinema & Scores`

## 2. Track Quality Invariants
- **Zero Fuzzy Duplicates:** Deduplicate by normalized `(core_artist, core_title)` stripping `- Remastered`, `(feat. ...)`, `Radio Edit`, `Single Version`, and diacritics. Keep the cleanest original title/earliest year and merge playlists onto the keeper.
- **Original Release Year:** Remasters, reissues, and Greatest Hits compilations MUST carry their **original release year** and matching Era room.
- **Balanced Sub-Filters:** No sub-filter should exceed ~200 tracks. Large rooms (>150 tracks) use 3–6 musically distinct sub-filters (`playlist_subfilters[room]`), with zero orphaned keys.
- **Track-Level Placement:** Judge room fit by the individual track's sound/mood (not just artist stereotype). Persian tracks stay quarantined in `The Persian Sanctuary` (3 Persian rooms) and never leak into global Home/Echoes mixes.
- **Covers:** Every visible track must have a verified `https://` Deezer album cover (`500x500`).

## 3. Full-Bleed Option A Cover Standard
- Output BOTH `public/assets/covers/<slug>.jpg` (`800×800`, quality 92) AND `public/assets/covers/thumb/<slug>.webp` (`400×400`, quality 84), plus `assets/highres_covers/<slug>.jpg`.
- Style: Full-bleed high-res artist portrait, subtle warm obsidian vignette, bottom-left editorial serif + italic gold title with thin vertical accent rule and hairline border. Never use the legacy black bottom split bar.
- Always update `PLAYLIST_COVER_META` (supports `artist` string or `artists` array for duets like `["Nick Cave", "PJ Harvey"]`) and bump `COVER_VERSION`.
