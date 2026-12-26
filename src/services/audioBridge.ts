import { audioEngine } from '@/services/audioEngine';
import { useLibraryStore } from '@/stores/libraryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';

let bridgeInitialized = false;
let bridgeAbort: AbortController | null = null;
let sleepUnsubscribe: (() => void) | null = null;
let stallWatchdogTimer: ReturnType<typeof setTimeout> | null = null;
let sleepCheckTimer: ReturnType<typeof setInterval> | null = null;
let lastRecordedPlayId: string | null = null;
let lastWarmedMsgId: string | null = null;
let trackedId: string | null = null;
let lastTickPos = 0;
let accumulatedSec = 0;
let lastPositionSyncTs = 0;
let recoveryTrackId: string | null = null;
let recoveryAttempts = 0;

const MAX_RECOVERY_ATTEMPTS = 2;

export function getAccumulatedListenSeconds(trackId: string | undefined): number {
  return trackId && trackId === trackedId ? accumulatedSec : 0;
}

function clearStallWatchdog(): void {
  if (stallWatchdogTimer !== null) {
    clearTimeout(stallWatchdogTimer);
    stallWatchdogTimer = null;
  }
}

function stopSleepCheckTimer(): void {
  if (sleepCheckTimer !== null) {
    clearInterval(sleepCheckTimer);
    sleepCheckTimer = null;
  }
}

function startSleepCheckTimer(): void {
  if (sleepCheckTimer !== null) return;
  sleepCheckTimer = setInterval(() => {
    const { sleepTimerEndsAt, isPlaying, setSleepTimer, setPlaybackFlags } =
      usePlayerStore.getState();
    if (!sleepTimerEndsAt) {
      stopSleepCheckTimer();
      return;
    }
    if (Date.now() >= sleepTimerEndsAt) {
      setSleepTimer(null);
      stopSleepCheckTimer();
      if (isPlaying) {
        const audio = audioEngine.getElement();
        void audioEngine.pauseWithFade(3000).then(() => {
          if (!audioEngine.wantsPlay() && audio.paused) {
            setPlaybackFlags({ isPlaying: false });
          }
        });
      }
    }
  }, 1000);
}

/**
 * Connects the singleton HTMLAudioElement, iOS Stall Watchdog, MediaSession
 * hardware/lock-screen controls, and Sleep Timer 3s micro-fade to Zustand.
 */
export function initAudioBridge(): void {
  if (bridgeInitialized || typeof window === 'undefined') return;
  bridgeInitialized = true;
  bridgeAbort = new AbortController();
  const { signal } = bridgeAbort;
  let recoveringStall = false;

  const audio = audioEngine.getElement();

  const syncRecoveryTrack = (trackId: string | undefined) => {
    if (trackId && trackId !== recoveryTrackId) {
      recoveryTrackId = trackId;
      recoveryAttempts = 0;
    }
  };

  const attemptRecovery = (isErrorRetry: boolean): boolean => {
    const state = usePlayerStore.getState();
    const cur = state.queue[state.currentIndex];
    if (!cur || !audioEngine.wantsPlay()) return false;
    syncRecoveryTrack(cur.id);
    if (recoveryAttempts >= MAX_RECOVERY_ATTEMPTS) return false;
    if (!isErrorRetry && (audio.paused || audio.readyState >= 3)) return false;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return false;

    recoveryAttempts += 1;
    const stalledTrackId = cur.id;
    const resumeAt = audio.currentTime || 0;
    recoveringStall = true;
    audio.load();
    audio.addEventListener(
      'loadedmetadata',
      () => {
        recoveringStall = false;
        const latest = usePlayerStore.getState();
        const latestCur = latest.queue[latest.currentIndex];
        if (!latestCur || latestCur.id !== stalledTrackId || !audioEngine.wantsPlay()) return;
        if (resumeAt > 1 && Number.isFinite(audio.duration) && resumeAt < audio.duration - 1) {
          audio.currentTime = resumeAt;
        }
        void Promise.resolve(audio.play()).catch(() => {});
      },
      { once: true, signal },
    );
    return true;
  };

  const armStallWatchdog = () => {
    usePlayerStore.getState().setPlaybackFlags({ isBuffering: true });
    clearStallWatchdog();
    // iOS Stall Watchdog: if stalled > 8s while user expects playback, gently recover (max 2 attempts)
    stallWatchdogTimer = setTimeout(() => {
      attemptRecovery(false);
    }, 8000);
  };

  audio.addEventListener(
    'playing',
    () => {
      recoveringStall = false;
      recoveryAttempts = 0;
      lastPositionSyncTs = 0;
      clearStallWatchdog();
      if ('mediaSession' in navigator) {
        navigator.mediaSession.playbackState = 'playing';
      }
      const state = usePlayerStore.getState();
      state.setPlaybackFlags({ isPlaying: true, isBuffering: false });
      const cur = state.queue[state.currentIndex];
      if (cur) {
        recoveryTrackId = cur.id;
        if (cur.id !== trackedId) {
          trackedId = cur.id;
          accumulatedSec = 0;
          lastTickPos = audio.currentTime || 0;
        }
      }
    },
    { signal },
  );

  audio.addEventListener(
    'pause',
    () => {
      clearStallWatchdog();
      // Ignore transient browser pause events fired during src swap or stall recovery
      if (recoveringStall || (audioEngine.wantsPlay() && audio.readyState < 2)) return;
      if ('mediaSession' in navigator) {
        navigator.mediaSession.playbackState = 'paused';
      }
      usePlayerStore.getState().setPlaybackFlags({ isPlaying: false, isBuffering: false });
    },
    { signal },
  );

  audio.addEventListener(
    'canplay',
    () => {
      clearStallWatchdog();
      if (audioEngine.wantsPlay() && audio.paused) {
        void Promise.resolve(audio.play()).catch(() => {});
      }
      usePlayerStore.getState().setPlaybackFlags({ isBuffering: false });
    },
    { signal },
  );

  audio.addEventListener('waiting', armStallWatchdog, { signal });
  audio.addEventListener('stalled', armStallWatchdog, { signal });

  audio.addEventListener(
    'timeupdate',
    () => {
      const state = usePlayerStore.getState();
      const pos = audio.currentTime || 0;
      const dur = Number.isFinite(audio.duration) ? audio.duration : state.duration;
      state.setProgress(pos, dur);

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

        // Global Blind Listen auto-reveal (30s or 80% for tracks shorter than 38s)
        const ui = useUiStore.getState();
        const blindTarget = Math.min(30, dur > 0 ? dur * 0.8 : 30);
        if (ui.blindMaskedTrackId === cur.id && accumulatedSec >= blindTarget) {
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

      // Update lock-screen position scrubber (throttled to ~1Hz)
      const nowTs = Date.now();
      if (
        nowTs - lastPositionSyncTs >= 1000 &&
        'mediaSession' in navigator &&
        typeof navigator.mediaSession.setPositionState === 'function'
      ) {
        if (Number.isFinite(dur) && dur > 0 && pos <= dur) {
          lastPositionSyncTs = nowTs;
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

      // Gapless-feel next-track pre-warming (?warm=1 warms KV + 512KB Cloudflare Edge Cache with 0 audio bytes to client)
      if (pos > 5 || (dur > 0 && dur - pos < 25)) {
        const nextItem = state.queue[state.currentIndex + 1];
        const nextMsgId = nextItem ? String(nextItem.message_id) : null;
        if (nextMsgId && nextMsgId !== lastWarmedMsgId) {
          lastWarmedMsgId = nextMsgId;
          audioEngine.warmStream(nextItem);
        }
      }
    },
    { signal },
  );

  audio.addEventListener(
    'loadedmetadata',
    () => {
      if (Number.isFinite(audio.duration) && audio.duration > 0) {
        usePlayerStore.getState().setProgress(audio.currentTime || 0, audio.duration);
      }
    },
    { signal },
  );

  audio.addEventListener(
    'ended',
    () => {
      clearStallWatchdog();
      lastRecordedPlayId = null;
      accumulatedSec = 0;
      usePlayerStore.getState().nextTrack(true);
    },
    { signal },
  );

  audio.addEventListener(
    'error',
    () => {
      recoveringStall = false;
      clearStallWatchdog();
      // Bounded 1-shot auto-retry on transient network / expired-path MediaError (codes 2 or 4)
      const errCode = audio.error?.code;
      const isTransientError = errCode === 2 || errCode === 4;
      if (isTransientError && recoveryAttempts < 1 && attemptRecovery(true)) {
        usePlayerStore.getState().setPlaybackFlags({ isBuffering: true });
        return;
      }
      audioEngine.clearWantPlay();
      usePlayerStore.getState().setPlaybackFlags({ isPlaying: false, isBuffering: false });
      useUiStore.getState().showToast('Stream unavailable — try skipping');
    },
    { signal },
  );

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
      navigator.mediaSession.setActionHandler('stop', () => {
        void audioEngine.pauseWithFade(80).catch(() => {});
        usePlayerStore.getState().setPlaybackFlags({ isPlaying: false, isBuffering: false });
      });
      navigator.mediaSession.setActionHandler('previoustrack', () => {
        usePlayerStore.getState().prevTrack();
      });
      navigator.mediaSession.setActionHandler('nexttrack', () => {
        usePlayerStore.getState().nextTrack();
      });
      navigator.mediaSession.setActionHandler('seekbackward', (details) => {
        const offset = typeof details?.seekOffset === 'number' ? details.seekOffset : 10;
        const curPos = audio.currentTime || 0;
        usePlayerStore.getState().seek(Math.max(0, curPos - offset));
      });
      navigator.mediaSession.setActionHandler('seekforward', (details) => {
        const offset = typeof details?.seekOffset === 'number' ? details.seekOffset : 10;
        const curPos = audio.currentTime || 0;
        const dur = Number.isFinite(audio.duration) ? audio.duration : curPos + offset;
        usePlayerStore.getState().seek(Math.min(dur, curPos + offset));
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

  // Lazy Sleep Timer 1s watcher — only runs while a sleep timer is active
  if (usePlayerStore.getState().sleepTimerEndsAt) {
    startSleepCheckTimer();
  }
  sleepUnsubscribe = usePlayerStore.subscribe((state, prevState) => {
    if (state.sleepTimerEndsAt === prevState.sleepTimerEndsAt) return;
    if (state.sleepTimerEndsAt) startSleepCheckTimer();
    else stopSleepCheckTimer();
  });
}

export function teardownAudioBridgeForTests(): void {
  clearStallWatchdog();
  stopSleepCheckTimer();
  if (sleepUnsubscribe) {
    sleepUnsubscribe();
    sleepUnsubscribe = null;
  }
  if (bridgeAbort) {
    bridgeAbort.abort();
    bridgeAbort = null;
  }
  bridgeInitialized = false;
  lastRecordedPlayId = null;
  lastWarmedMsgId = null;
  trackedId = null;
  lastTickPos = 0;
  accumulatedSec = 0;
  lastPositionSyncTs = 0;
  recoveryTrackId = null;
  recoveryAttempts = 0;
}
