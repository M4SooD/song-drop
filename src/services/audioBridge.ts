import { audioEngine } from '@/services/audioEngine';
import { useLibraryStore } from '@/stores/libraryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';

let bridgeInitialized = false;
let stallWatchdogTimer: ReturnType<typeof setTimeout> | null = null;
let sleepCheckTimer: ReturnType<typeof setInterval> | null = null;
let lastRecordedPlayId: string | null = null;
let lastWarmedMsgId: string | null = null;
let trackedId: string | null = null;
let lastTickPos = 0;
let accumulatedSec = 0;

function clearStallWatchdog(): void {
  if (stallWatchdogTimer !== null) {
    clearTimeout(stallWatchdogTimer);
    stallWatchdogTimer = null;
  }
}

function getBufferedEnd(audio: HTMLAudioElement): number {
  const b = audio.buffered;
  if (!b || b.length === 0) return 0;
  const t = audio.currentTime || 0;
  for (let i = 0; i < b.length; i++) {
    if (b.start(i) <= t + 0.5 && b.end(i) >= t) return b.end(i);
  }
  return b.end(b.length - 1);
}

function syncBuffered(audio: HTMLAudioElement): void {
  const next = getBufferedEnd(audio);
  const prev = usePlayerStore.getState().bufferedEnd;
  if (Math.abs(next - prev) >= 0.25) {
    usePlayerStore.getState().setBufferedEnd(next);
  }
}

/**
 * Connects the singleton HTMLAudioElement, iOS Stall Watchdog, MediaSession
 * hardware/lock-screen controls, and Sleep Timer 3s micro-fade to Zustand.
 */
export function initAudioBridge(): void {
  if (bridgeInitialized || typeof window === 'undefined') return;
  bridgeInitialized = true;

  const audio = audioEngine.getElement();

  audio.addEventListener('playing', () => {
    clearStallWatchdog();
    const state = usePlayerStore.getState();
    state.setPlaybackFlags({ isPlaying: true, isBuffering: false });
    const cur = state.queue[state.currentIndex];
    if (cur && cur.id !== trackedId) {
      trackedId = cur.id;
      accumulatedSec = 0;
      lastTickPos = audio.currentTime || 0;
    }
  });

  audio.addEventListener('pause', () => {
    clearStallWatchdog();
    usePlayerStore.getState().setPlaybackFlags({ isPlaying: false, isBuffering: false });
  });

  audio.addEventListener('canplay', () => {
    clearStallWatchdog();
    usePlayerStore.getState().setPlaybackFlags({ isBuffering: false });
    syncBuffered(audio);
  });

  audio.addEventListener('progress', () => {
    syncBuffered(audio);
  });

  audio.addEventListener('waiting', () => {
    usePlayerStore.getState().setPlaybackFlags({ isBuffering: true });
    clearStallWatchdog();
    // iOS Stall Watchdog: if stalled > 8s while user expects playback, gently recover
    stallWatchdogTimer = setTimeout(() => {
      const state = usePlayerStore.getState();
      const cur = state.queue[state.currentIndex];
      if (!cur || audio.paused || audio.readyState >= 3) return;
      const stalledTrackId = cur.id;
      const resumeAt = audio.currentTime || 0;
      audio.load();
      audio.addEventListener(
        'loadedmetadata',
        () => {
          const latest = usePlayerStore.getState();
          const latestCur = latest.queue[latest.currentIndex];
          if (!latestCur || latestCur.id !== stalledTrackId || !latest.isPlaying) return;
          if (resumeAt > 1 && Number.isFinite(audio.duration) && resumeAt < audio.duration - 1) {
            audio.currentTime = resumeAt;
          }
          void Promise.resolve(audio.play()).catch(() => {});
        },
        { once: true },
      );
    }, 8000);
  });

  audio.addEventListener('timeupdate', () => {
    const state = usePlayerStore.getState();
    const pos = audio.currentTime || 0;
    const dur = Number.isFinite(audio.duration) ? audio.duration : state.duration;
    state.setProgress(pos, dur);
    syncBuffered(audio);

    // Track true continuous playback seconds (immune to seek-cheating, survives route navigation)
    const cur = state.queue[state.currentIndex];
    if (cur) {
      if (cur.id !== trackedId) {
        trackedId = cur.id;
        lastRecordedPlayId = null;
        accumulatedSec = 0;
        lastTickPos = pos;
      } else {
        const delta = pos - lastTickPos;
        if (delta > 0 && delta < 3) accumulatedSec += delta;
        lastTickPos = pos;
      }

      // Record a real play after >= 30s (or >= 50% of tracks shorter than 60s)
      const playThreshold = dur > 0 && dur < 60 ? dur * 0.5 : 30;
      if (accumulatedSec >= playThreshold && cur.id !== lastRecordedPlayId) {
        lastRecordedPlayId = cur.id;
        useLibraryStore.getState().recordTrackPlay(cur.id);
      }

      // Global Blind Listen 30s auto-reveal (smooth visual crossfade, no jarring toast)
      const ui = useUiStore.getState();
      if (ui.blindMaskedTrackId === cur.id && accumulatedSec >= 30) {
        ui.setBlindMaskedTrackId(null);
        audioEngine.updateMediaSession(cur, false);
        useLibraryStore.getState().recordBlindReveal();
      }

      // Global Daily Pressing Stamp — requires 90% real continuous listening (immune to seeking)
      if (state.sourceLabel === 'The Daily Pressing' || state.sourceLabel === 'Daily Pressing') {
        const stampTarget = dur > 0 ? dur * 0.9 : 54;
        if (accumulatedSec >= stampTarget) {
          const todayKey = new Date().toISOString().slice(0, 10);
          const lib = useLibraryStore.getState();
          if (!lib.dailyStamps.includes(todayKey)) {
            lib.markDailyStamp(todayKey);
            ui.showToast('Daily Pressing stamped in your Passport!');
          }
        }
      }
    }

    // Update lock-screen position scrubber
    if (
      'mediaSession' in navigator &&
      typeof navigator.mediaSession.setPositionState === 'function'
    ) {
      if (Number.isFinite(dur) && dur > 0 && pos <= dur) {
        try {
          navigator.mediaSession.setPositionState({
            duration: dur,
            playbackRate: audio.playbackRate || 1,
            position: pos,
          });
        } catch {
          // Ignore invalid MediaSession state
        }
      }
    }

    // Gapless-feel next-track pre-warming (?warm=1 warms KV + data-saver-safe 256KB Range preload)
    if (pos > 12 || (dur > 0 && dur - pos < 25)) {
      const nextItem = state.queue[state.currentIndex + 1];
      const nextMsgId = nextItem ? String(nextItem.message_id) : null;
      if (nextMsgId && nextMsgId !== lastWarmedMsgId) {
        lastWarmedMsgId = nextMsgId;
        const streamUrl = `/api/stream?msg_id=${encodeURIComponent(nextMsgId)}`;
        void fetch(`${streamUrl}&warm=1`, {
          priority: 'low',
        } as RequestInit).catch(() => {});

        const conn = (
          navigator as Navigator & {
            connection?: { saveData?: boolean; effectiveType?: string };
          }
        ).connection;
        const isConstrained =
          Boolean(conn?.saveData) ||
          conn?.effectiveType === '2g' ||
          conn?.effectiveType === 'slow-2g';
        if (!isConstrained) {
          void fetch(streamUrl, {
            headers: { Range: 'bytes=0-262143' },
            priority: 'low',
          } as RequestInit).catch(() => {});
        }
      }
    }
  });

  audio.addEventListener('loadedmetadata', () => {
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      usePlayerStore.getState().setProgress(audio.currentTime || 0, audio.duration);
    }
  });

  audio.addEventListener('ended', () => {
    clearStallWatchdog();
    lastRecordedPlayId = null;
    accumulatedSec = 0;
    usePlayerStore.getState().nextTrack(true);
  });

  audio.addEventListener('error', () => {
    clearStallWatchdog();
    usePlayerStore.getState().setPlaybackFlags({ isPlaying: false, isBuffering: false });
  });

  // Lock-screen & headset MediaSession controls (explicit play/pause to avoid AirPods inversion)
  if ('mediaSession' in navigator) {
    try {
      navigator.mediaSession.setActionHandler('play', () => {
        if (audio.paused) {
          void audioEngine.playWithFade(100).catch(() => {});
        }
      });
      navigator.mediaSession.setActionHandler('pause', () => {
        if (!audio.paused) {
          void audioEngine.pauseWithFade(120).catch(() => {});
        }
      });
      navigator.mediaSession.setActionHandler('previoustrack', () => {
        usePlayerStore.getState().prevTrack();
      });
      navigator.mediaSession.setActionHandler('nexttrack', () => {
        usePlayerStore.getState().nextTrack();
      });
      navigator.mediaSession.setActionHandler('seekto', (details) => {
        if (typeof details.seekTime === 'number') {
          usePlayerStore.getState().seek(details.seekTime);
        }
      });
    } catch {
      // Partial MediaSession support
    }
  }

  // Sleep Timer 1s watcher with 3-second gentle volume fade-out
  sleepCheckTimer = setInterval(() => {
    const { sleepTimerEndsAt, isPlaying, setSleepTimer, setPlaybackFlags } =
      usePlayerStore.getState();
    if (!sleepTimerEndsAt) return;
    if (Date.now() >= sleepTimerEndsAt) {
      setSleepTimer(null);
      if (isPlaying) {
        void audioEngine.pauseWithFade(3000).then(() => {
          setPlaybackFlags({ isPlaying: false });
        });
      }
    }
  }, 1000);
}

export function teardownAudioBridgeForTests(): void {
  clearStallWatchdog();
  if (sleepCheckTimer !== null) {
    clearInterval(sleepCheckTimer);
    sleepCheckTimer = null;
  }
  bridgeInitialized = false;
  lastRecordedPlayId = null;
}
