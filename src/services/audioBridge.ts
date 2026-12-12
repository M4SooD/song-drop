import { audioEngine } from '@/services/audioEngine';
import { useLibraryStore } from '@/stores/libraryStore';
import { usePlayerStore } from '@/stores/playerStore';

let bridgeInitialized = false;
let stallWatchdogTimer: ReturnType<typeof setTimeout> | null = null;
let sleepCheckTimer: ReturnType<typeof setInterval> | null = null;
let lastRecordedPlayId: string | null = null;

function clearStallWatchdog(): void {
  if (stallWatchdogTimer !== null) {
    clearTimeout(stallWatchdogTimer);
    stallWatchdogTimer = null;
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
    if (cur && cur.id !== lastRecordedPlayId) {
      lastRecordedPlayId = cur.id;
      useLibraryStore.getState().recordTrackPlay(cur.id);
    }
  });

  audio.addEventListener('pause', () => {
    clearStallWatchdog();
    usePlayerStore.getState().setPlaybackFlags({ isPlaying: false, isBuffering: false });
  });

  audio.addEventListener('canplay', () => {
    clearStallWatchdog();
    usePlayerStore.getState().setPlaybackFlags({ isBuffering: false });
  });

  audio.addEventListener('waiting', () => {
    usePlayerStore.getState().setPlaybackFlags({ isBuffering: true });
    clearStallWatchdog();
    // iOS Stall Watchdog: if stalled > 8s while user expects playback, gently recover
    stallWatchdogTimer = setTimeout(() => {
      const state = usePlayerStore.getState();
      const cur = state.queue[state.currentIndex];
      if (!cur || audio.paused || audio.readyState >= 3) return;
      const resumeAt = audio.currentTime || 0;
      audio.load();
      audio.addEventListener(
        'loadedmetadata',
        () => {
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
    const dur = Number.isFinite(audio.duration)
      ? audio.duration
      : usePlayerStore.getState().duration;
    usePlayerStore.getState().setProgress(audio.currentTime || 0, dur);
  });

  audio.addEventListener('loadedmetadata', () => {
    if (Number.isFinite(audio.duration) && audio.duration > 0) {
      usePlayerStore.getState().setProgress(audio.currentTime || 0, audio.duration);
    }
  });

  audio.addEventListener('ended', () => {
    clearStallWatchdog();
    usePlayerStore.getState().nextTrack();
  });

  audio.addEventListener('error', () => {
    clearStallWatchdog();
    usePlayerStore.getState().setPlaybackFlags({ isPlaying: false, isBuffering: false });
  });

  // Lock-screen & headset MediaSession controls
  if ('mediaSession' in navigator) {
    try {
      navigator.mediaSession.setActionHandler('play', () => {
        void usePlayerStore.getState().togglePlay();
      });
      navigator.mediaSession.setActionHandler('pause', () => {
        void usePlayerStore.getState().togglePlay();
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
