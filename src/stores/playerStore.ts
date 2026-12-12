import type { RepeatMode, Track } from '@shared/types';
import { create } from 'zustand';
import { audioEngine } from '@/services/audioEngine';
import { useLibraryStore } from '@/stores/libraryStore';
import { artistSpacedShuffle } from '@/workers/catalogEngine';

export interface PlayerState {
  queue: Track[];
  originalQueue: Track[];
  currentIndex: number;
  isPlaying: boolean;
  isBuffering: boolean;
  isShuffle: boolean;
  repeatMode: RepeatMode;
  volume: number;
  currentTime: number;
  duration: number;
  bufferedEnd: number;
  sourceLabel: string;
  sourcePlaylist: string;
  sleepTimerEndsAt: number | null;

  playTracks: (
    tracks: Track[],
    startIndex?: number,
    meta?: { sourceLabel?: string; sourcePlaylist?: string },
  ) => void;
  togglePlay: () => Promise<void>;
  nextTrack: (isAutoEnded?: boolean) => void;
  prevTrack: () => void;
  toggleShuffle: () => void;
  cycleRepeat: () => void;
  setVolume: (vol: number) => void;
  seek: (seconds: number) => void;
  setProgress: (currentTime: number, duration: number) => void;
  setBufferedEnd: (bufferedEnd: number) => void;
  setPlaybackFlags: (flags: { isPlaying?: boolean; isBuffering?: boolean }) => void;
  setSleepTimer: (minutes: number | null) => void;
}

export const usePlayerStore = create<PlayerState>((set, get) => ({
  queue: [],
  originalQueue: [],
  currentIndex: -1,
  isPlaying: false,
  isBuffering: false,
  isShuffle: false,
  repeatMode: 'off',
  volume: 1,
  currentTime: 0,
  duration: 0,
  bufferedEnd: 0,
  sourceLabel: '',
  sourcePlaylist: '',
  sleepTimerEndsAt: null,

  playTracks: (tracks, startIndex = 0, meta) => {
    if (!tracks.length) return;
    const { isShuffle } = get();
    const safeIdx = Math.max(0, Math.min(tracks.length - 1, startIndex));
    const chosen = tracks[safeIdx];
    if (!chosen) return;

    let finalQueue = [...tracks];
    let finalIdx = safeIdx;
    if (isShuffle && tracks.length > 1) {
      const rest = tracks.filter((t) => t.id !== chosen.id);
      finalQueue = [chosen, ...artistSpacedShuffle(rest)];
      finalIdx = 0;
    }

    set({
      originalQueue: [...tracks],
      queue: finalQueue,
      currentIndex: finalIdx,
      sourceLabel: meta?.sourceLabel ?? '',
      sourcePlaylist: meta?.sourcePlaylist ?? '',
      currentTime: 0,
      duration: chosen.duration || 0,
      bufferedEnd: 0,
    });
    if (typeof window !== 'undefined') {
      audioEngine.loadTrack(chosen, true);
    }
  },

  togglePlay: async () => {
    const { queue, currentIndex, isPlaying } = get();
    if (!queue[currentIndex]) return;
    if (isPlaying) {
      await audioEngine.pauseWithFade(120);
      set({ isPlaying: false });
    } else {
      await audioEngine.playWithFade(100);
      set({ isPlaying: true });
    }
  },

  nextTrack: (isAutoEnded = false) => {
    const { queue, currentIndex, repeatMode, currentTime, duration } = get();
    if (!queue.length) return;
    const cur = queue[currentIndex];
    if (
      !isAutoEnded &&
      cur &&
      currentTime > 1 &&
      currentTime < 20 &&
      (duration <= 0 || currentTime / duration < 0.25)
    ) {
      useLibraryStore.getState().recordTrackSkip(cur.id);
    }
    if (isAutoEnded && repeatMode === 'one') {
      audioEngine.seek(0);
      void audioEngine.playWithFade(80);
      return;
    }
    const nextIdx = currentIndex + 1;
    if (nextIdx < queue.length) {
      const next = queue[nextIdx];
      if (!next) return;
      set({ currentIndex: nextIdx, currentTime: 0, duration: next.duration || 0, bufferedEnd: 0 });
      audioEngine.loadTrack(next, true);
    } else if (repeatMode === 'all') {
      const first = queue[0];
      if (!first) return;
      set({ currentIndex: 0, currentTime: 0, duration: first.duration || 0, bufferedEnd: 0 });
      audioEngine.loadTrack(first, true);
    } else {
      set({ isPlaying: false });
    }
  },

  prevTrack: () => {
    const { queue, currentIndex, currentTime } = get();
    if (!queue.length) return;
    if (currentTime > 3) {
      audioEngine.seek(0);
      set({ currentTime: 0 });
      return;
    }
    const prevIdx = currentIndex > 0 ? currentIndex - 1 : queue.length - 1;
    const prev = queue[prevIdx];
    if (!prev) return;
    set({ currentIndex: prevIdx, currentTime: 0, duration: prev.duration || 0 });
    audioEngine.loadTrack(prev, true);
  },

  toggleShuffle: () => {
    const { isShuffle, queue, originalQueue, currentIndex } = get();
    const cur = queue[currentIndex];
    if (!isShuffle) {
      if (!cur) {
        set({ isShuffle: true });
        return;
      }
      const rest = originalQueue.filter((t) => t.id !== cur.id);
      set({
        isShuffle: true,
        queue: [cur, ...artistSpacedShuffle(rest)],
        currentIndex: 0,
      });
    } else {
      const restoredIdx = cur
        ? Math.max(
            0,
            originalQueue.findIndex((t) => t.id === cur.id),
          )
        : 0;
      set({
        isShuffle: false,
        queue: [...originalQueue],
        currentIndex: restoredIdx,
      });
    }
  },

  cycleRepeat: () => {
    const order: RepeatMode[] = ['off', 'all', 'one'];
    const cur = get().repeatMode;
    const next = order[(order.indexOf(cur) + 1) % order.length] ?? 'off';
    set({ repeatMode: next });
  },

  setVolume: (vol) => {
    const clamped = Math.max(0, Math.min(1, vol));
    audioEngine.setTargetVolume(clamped);
    set({ volume: clamped });
  },

  seek: (seconds) => {
    audioEngine.seek(seconds);
    set({ currentTime: seconds });
  },

  setProgress: (currentTime, duration) => set({ currentTime, duration }),
  setBufferedEnd: (bufferedEnd) => set({ bufferedEnd }),

  setPlaybackFlags: (flags) => set((state) => ({ ...state, ...flags })),

  setSleepTimer: (minutes) => {
    set({ sleepTimerEndsAt: minutes ? Date.now() + minutes * 60_000 : null });
  },
}));
