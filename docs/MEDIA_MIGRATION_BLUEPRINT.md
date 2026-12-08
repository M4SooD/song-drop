# The Song Drop — Media Storage & Domain Migration Blueprint (Bucket 3)

## 1. Realistic Storage & Cost Comparison (7,744 Tracks + 509 Videos)

| Archive Format | Est. Size | Backblaze B2 + Cloudflare | Cloudflare R2 | Egress (Streaming) |
|---|---:|---:|---:|---|
| **Audio only — Opus 160 kbps / AAC 192 kbps** *(audiophile transparent)* | ~30 GB | **\$0.12 / mo** *(10 GB free)* | **\$0.30 / mo** *(10 GB free)* | **\$0 (Unlimited Free)** |
| **Audio only — Original MP3 320 kbps** | ~70 GB | **\$0.36 / mo** | **\$0.90 / mo** | **\$0 (Unlimited Free)** |
| **Audio (Opus/AAC) + 509 Videos (720p H.264)** | ~80 GB | **\$0.42 / mo** | **\$1.05 / mo** | **\$0 (Unlimited Free)** |
| **Hybrid Free Tier (Top 1,000 tracks on R2 + rest on Telegram)** | 10 GB | **\$0 / mo** | **\$0 / mo** | **\$0 (Unlimited Free)** |

> **Verdict:** **Backblaze B2 + Cloudflare Bandwidth Alliance** (~\$0.42/mo for 80 GB) or **Cloudflare R2** (~\$1.05/mo, zero extra config — `functions/api/stream.js` already supports `env.R2_BUCKET` natively!).

---

## 2. Clean Cloudflare Account + Custom Domain Plan (Unlocks Edge Cache!)
1. **Fresh Cloudflare Account:** If the old dashboard has an account/free-domain restriction, create a clean Cloudflare account using a stable non-Iran IP, connect the exact GitHub repo `M4SooD/song-drop`, and set the same env vars (`BOT_TOKEN`, `VAULT_CHAT_ID`, `ADMIN_SECRET`, `ADMIN_USER_ID`, `POABM_KV`, and optionally `R2_BUCKET`).
2. **Custom Domain (Do NOT buy `.ir`):**
   - Cheapest reliable: **`.xyz`** (~$1–2 first year on Porkbun/Spaceship) or **`.ovh`** (~$3–4/yr flat renewal).
   - Best long-term: **`.com`** (~$10/yr at Cloudflare Registrar / Porkbun) or **`.fm`**.
   - **Immediate payoff:** Attaching a custom domain zone activates `caches.default` (Cloudflare Edge Cache) for `/api/stream` and `/api/cover`, cutting repeat track startup latency to **<120ms**.

---

## 3. Colab Pipeline to Migrate Audio (and Optional Videos) to R2 / B2
1. **Audio (Colab + `ffmpeg` + `rclone`):**
   - Pull audio files from your Telegram Vault channel via Telethon/Pyrogram (same Colab setup you already used).
   - Optionally transcode MP3 → **AAC 192k (`-c:a aac -b:a 192k -movflags +faststart`)** (universally supported on iOS Safari, Android, Chrome, Desktop, `-55%` smaller than 320k MP3 with identical perceptual quality!).
   - Upload directly to R2/B2 with key `audio/<message_id>.m4a` (or `.mp3`) using `rclone copy --transfers=16` — `functions/api/stream.js` (`findR2ObjectKey`) already checks `audio/<msg_id>.m4a` and `audio/<msg_id>.mp3` first and falls back to Telegram automatically if a file isn't uploaded yet!
2. **Videos (Optional — for YouTube-independent Screening Room):**
   - Download selected performances with `yt-dlp -f "bestvideo[height<=720][ext=mp4]+bestaudio[ext=m4a]/best[height<=720]"` and upload to `video/<yt_id>.mp4` on R2/B2.
   - Add a 10-line `<video>` fallback in `mountCinemaPlayer()` when a video exists on your CDN!
