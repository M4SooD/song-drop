# The Song Drop — Player & Audio Subsystem Architecture

> **Status:** Production (`v2.0` · Cloudflare Workers + Static Assets)
> **Scope:** `FullscreenPlayer`, `MiniPlayer`, `audioEngine`, `audioBridge`, `blindListenEngine`, `CinemaModal` (WAAPI FLIP PiP), `coverColor`, `shareLyricCard`, `sharePassportCard`, and 4-layer test coverage.

---

## 1. Design Philosophy & Performance Invariants

The Song Drop's player is engineered around **boutique vinyl-collector craft** ("Warm Obsidian & Amber Gold") with zero compromise on frame rate, iOS background audio stability, or initial bundle size:

- **0Hz Root Re-Render Isolation:** Neither `FullscreenPlayer` nor `MiniPlayer` subscribes to `currentTime` at the root. High-frequency playback state is quarantined into leaf components (`PlayerScrubber`, `MiniProgressBar`, `BlindCountdownSubtitle`, `SyncedLyricsBody`, `TestPressingSealSleeve`).
- **60/120fps Direct-DOM Animations:** Touch gestures (`MiniPlayer` swipe-up, `FullscreenPlayer` artwork swipe-to-skip & swipe-down dismiss), WAAPI FLIP PiP transitions in `CinemaModal`, and the Blind Listen 30s SVG ring drive inline DOM transforms/offsets inside `requestAnimationFrame` with **zero React state updates per frame**.
- **iOS Background & Lock-Screen Audio Safety:** `audioEngine` uses a singleton `HTMLAudioElement` and **never** calls `AudioContext.createMediaElementSource()` (which breaks iOS Safari lock-screen and AirPods playback). Equal-power fade-ins, pause micro-ramps (`120ms`), and sleep-timer fades (`3000ms`) use `setInterval(16ms)` volume ramps guarded by `rampSeq` + `cancelRamp()` so track switches never leak promises or pause newly loaded tracks. Bounded self-healing recovers automatically from expired Telegram stream URLs without infinite retry loops.
- **Strict Lazy Splitting:** `FullscreenPlayer` (`~20.5 KB` gzipped), `MiniPlayer` (`~3.7 KB` gzipped), `coverColor`, `shareLyricCard` (`~2.1 KB`), and `sharePassportCard` (`~2.1 KB`) are code-split out of the Home initial route (`~26.5 KB` App JS / `~118.6 KB` total gzipped, within the `30 KB / 120 KB` CI budget).

---

## 2. Re-Render & Data-Flow Architecture

```mermaid
flowchart TD
    A["HTMLAudioElement (Singleton)"] -->|timeupdate / waiting / ended| B["audioBridge.ts"]
    B -->|4Hz setProgress| C["playerStore (Zustand)"]
    B -->|30s Play / 90% Stamp / 30s Blind Reveal| D["libraryStore & uiStore"]
    C -->|queue / isPlaying 0Hz| E["FullscreenPlayer & MiniPlayer Roots"]
    C -->|4Hz currentTime| F["PlayerScrubber & MiniProgressBar"]
    C -->|1Hz Math.floor| G["BlindCountdownSubtitle"]
    C -->|activeLyricIdx only| H["SyncedLyricsBody (+ offset & interludes)"]
    A -->|60/120fps rAF micro-interpolated| I["TestPressingSealSleeve SVG Ring"]
```

---

## 3. Adaptive Blind Listen 2.0 & Echoes 3.2 Engine

Implemented in [`src/services/blindListenEngine.ts`](../src/services/blindListenEngine.ts), [`src/workers/catalogEngine.ts`](../src/workers/catalogEngine.ts), and orchestrated by [`src/stores/playerStore.ts`](../src/stores/playerStore.ts) and [`src/services/audioBridge.ts`](../src/services/audioBridge.ts):

```mermaid
stateDiagram-v2
    [*] --> Masked30s: Play Blind Listen
    Masked30s --> ContrastPivot: Next before 30s (Rejected)
    ContrastPivot --> Masked30s: Stay Blind (New Room + Genre + Era + Unplayed)
    Masked30s --> Revealed: 30s Real Listening (1.1s Wax Seal Dissolve + Vinyl Bloom)
    Revealed --> EchoesTrail: Next or Track Ends (Path A — Echoes 3.2 IDF)
    Revealed --> MatchingBlind: Tap "Next Blind" Pill (Path B)
    MatchingBlind --> Masked30s: New Blind Pressing Matching Revealed Vibe
```

### Anti-Cheat & Identity Protection Guarantees
1. **Seek Lock While Masked:** `playerStore.seek()` rejects all seeks when `blindMaskedTrackId === cur.id` (blocking `PlayerScrubber`, `MiniProgressBar`, keyboard arrows, and lock-screen `MediaSession.seekto`).
2. **Lock-Screen Masking:** `audioEngine.updateMediaSession(track, true)` displays `"Blind Listen · Unmarked Pressing"` on OS lock screens until the exact 30s reveal, then refreshes to the real track metadata and artwork.
3. **1.1s Silky Crossfade Reveal:** The real album cover `<img>` and pure-CSS `Vinyl Peek` disc remain pre-rendered underneath at `opacity-0` during countdown and bloom in unison over `1100ms` as the `Test Pressing Wax Seal` dissolves — with zero jarring toast.
4. **Daily Pressing 90% Stamp Integrity & 7-Day Wax Seal Streak:** `audioBridge` accumulates real continuous playback deltas (`0 < delta < 3s`), ignoring seek jumps. A Daily Pressing stamp is only awarded after **90%** real listening, feeding the 7-day Wax Seal streak in `DailyPressingCard` and `ProfilePassportSheet`.

---

## 4. Visual Craft & Utility Pipelines

- **Dual-Orb CSS Houdini Cover Color Engine ([`src/utils/coverColor.ts`](../src/utils/coverColor.ts)):** Extracts primary & secondary palette colors from the already-loaded `<img>` via a singleton `16×16` offscreen `<canvas>` (0 extra network requests), clamps HSL into Warm Obsidian-safe contrast bounds, caches by `track.id`, and writes Houdini-interpolated `--accent-r/g/b` and `--player-accent` CSS custom properties on `:root` to smoothly crossfade the Dual-Orb ambient aura, `AppShell` glow, and progress bars.
- **Liner-Note Lyric & Passport Share Cards ([`src/utils/shareLyricCard.ts`](../src/utils/shareLyricCard.ts), [`src/utils/sharePassportCard.ts`](../src/utils/sharePassportCard.ts)):** Lazy-loaded `1080×1080` Canvas exporters supporting automatic **LTR & RTL (Persian/Arabic)** BiDi typography (`ctx.direction`, `ctx.textAlign`, `Vazirmatn` font readiness), `measureText` truncation, and a resilient `navigator.share` → PNG download → clipboard fallback chain.
- **Synced Lyrics (`SyncedLyricsPanel.tsx`):** Parses LRCLIB LRC timestamps including `[offset:]` headers and renders subtle pulsing interlude dots during long instrumental breaks, with tap-to-seek and haptic feedback.
- **Non-Passive Scroll Lock & WCAG Focus Trap:** `FullscreenPlayer` locks `html`/`body` overflow, registers a native `{ passive: false }` `wheel` listener to block background `<main>` scrolling outside `[data-native-scroll]` regions with zero console warnings, traps `Tab`/`Shift+Tab` inside the dialog, and supports desktop keyboard shortcuts (`Space`, `←/→` ±5s, `Shift+←/→` Prev/Next, `L` Like, `Esc` Collapse).
- **Gapless-Feel `512 KB` Pre-Warm & Echoes 3.2 Trail:** Near track end (`pos > 12s` or `dur - pos < 25s`), `audioBridge` warms Cloudflare KV (`?warm=1`) and preloads the first `512 KB` of the upcoming track on non-constrained connections. Both **Daily Pressing** and **Blind Listen (after reveal)** automatically flow into a tailored **Echoes 3.2** IDF-weighted trail on Next.

---

## 5. Architecture Decision Records (ADRs)

| Decision | Choice | Rejected Alternative & Why |
| :--- | :--- | :--- |
| **Audio Playback** | Singleton `HTMLAudioElement` + equal-power `setInterval(16ms)` volume ramps | `Howler.js` / `AudioContext.createMediaElementSource` — breaks iOS Safari lock-screen/background playback. |
| **Motion & Gestures** | CSS Springs + WAAPI FLIP + `rAF` direct-DOM transforms | Full `framer-motion` (~40 KB gzipped) — unnecessary bundle overhead for 60/120fps gestures. |
| **Progress Scrubber** | Radix UI `@radix-ui/react-slider` (headless) | `wavesurfer.js` — requires decoding full MP3 payloads into RAM, unacceptable for Telegram Range streams. |
| **Modal System** | Centered glass overlay + native `[data-native-scroll]` | Bottom drawer sheets that conflict with iOS Safari bottom bar & swipe gestures. |

---

## 6. 4-Layer Test Pyramid (CI-Enforced)

Every push and pull request runs through [`.github/workflows/ci.yml`](../.github/workflows/ci.yml):

1. **Unit & Component Tests (`tests/unit/`):** Catalog engine, Echoes 3.2 IDF scoring, `playerStore`, `audioEngine`, `offlineVault`, `DetailPages`, `MiniPlayer`, `FullscreenPlayer`, `Phase4AuthSync`.
2. **Multi-Store Integration Tests (`tests/integration/`):**
   - `playerEngineFlow.test.ts` — full queue/shuffle/repeat lifecycle, `audioBridge` 30s play / replay / 90% Daily Pressing anti-seek-cheat, Blind Listen seek-lock + zero-toast reveal, and sleep-fade `cancelRamp()` race safety.
   - `blindListenFlow.test.ts` — Contrast Pivot (`<30s`), Echoes Trail (Path A), and Matching Vibe `Next Blind` (Path B).
3. **Edge Worker API & Security Tests (`tests/api.test.mjs`):** Range streaming, SSRF cover allowlist, Telegram HMAC-SHA256 auth, KV sync sanitization, CSP headers, and OpenGraph tags.
4. **Playwright E2E & Stress Tests (`tests/e2e/`):** Runs in Chromium & Mobile WebKit (`390×844` + `1440×900`) verifying optical Top Bar centering (`<= 2px`), zero overflow, non-passive wheel scroll lock, real `<canvas>` PNG lyric card download, Echoes radio lock, Blind Listen Contrast Pivot, Home `CLS <= 0.05` under rapid Mood switching, real offline banner behavior, `/lite/` fast-path, and **zero console/page errors**.
