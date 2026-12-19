import type { RepeatMode, Track } from '@shared/types';
import { create } from 'zustand';
import { getPrimaryRoom } from '@/data/homeContexts';
import { audioEngine } from '@/services/audioEngine';
import {
  buildBlindQueue,
  getRegisteredBlindCatalog,
  markBlindTrackSeen,
  pickContrastBlindTrack,
} from '@/services/blindListenEngine';
import { useLibraryStore } from '@/stores/libraryStore';
import { useUiStore } from '@/stores/uiStore';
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
    meta?: { sourceLabel?: string; sourcePlaylist?: string; shuffle?: boolean },
  ) => void;
  jumpToQueueIndex: (index: number) => void;
  playNext: (track: Track) => void;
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

    // Deduplicate by track.id while preserving order so no track ever appears twice in queue
    const seen = new Set<string>();
    const uniqueTracks: Track[] = [];
    for (const t of tracks) {
      if (!seen.has(t.id)) {
        seen.add(t.id);
        uniqueTracks.push(t);
      }
    }
    const uniqueIdx = Math.max(
      0,
      uniqueTracks.findIndex((t) => t.id === chosen.id),
    );

    const wantShuffle = meta?.shuffle ?? isShuffle;
    let finalQueue = [...uniqueTracks];
    let finalIdx = uniqueIdx;
    if (wantShuffle && uniqueTracks.length > 1) {
      if (meta?.shuffle && startIndex === 0) {
        finalQueue = artistSpacedShuffle(uniqueTracks);
        finalIdx = 0;
      } else {
        const rest = uniqueTracks.filter((t) => t.id !== chosen.id);
        finalQueue = [chosen, ...artistSpacedShuffle(rest)];
        finalIdx = 0;
      }
    }
    const activeTrack = finalQueue[finalIdx] ?? chosen;

    set({
      originalQueue: [...uniqueTracks],
      queue: finalQueue,
      currentIndex: finalIdx,
      isShuffle: wantShuffle,
      sourceLabel: meta?.sourceLabel ?? '',
      sourcePlaylist: meta?.sourcePlaylist ?? '',
      currentTime: 0,
      duration: activeTrack.duration || 0,
      bufferedEnd: 0,
      isBuffering: true,
    });
    if (typeof window !== 'undefined') {
      audioEngine.loadTrack(activeTrack, true);
    }
  },

  jumpToQueueIndex: (index) => {
    const { queue, currentIndex } = get();
    if (!queue.length || index < 0 || index >= queue.length) return;
    if (index === currentIndex) {
      void get().togglePlay();
      return;
    }
    const target = queue[index];
    if (!target) return;
    // Preserve exact queue, originalQueue, shuffle state, sourceLabel & sourcePlaylist!
    set({
      currentIndex: index,
      currentTime: 0,
      duration: target.duration || 0,
      bufferedEnd: 0,
      isBuffering: true,
    });
    if (typeof window !== 'undefined') {
      audioEngine.loadTrack(target, true);
    }
  },

  playNext: (track) => {
    const { queue, currentIndex } = get();
    if (!queue.length || currentIndex < 0) {
      get().playTracks([track], 0, { sourceLabel: 'Up Next' });
      return;
    }
    // Keep played prefix (0..currentIndex), deduplicate upcoming suffix, insert track right after currentIndex
    const prefix = queue.slice(0, currentIndex + 1);
    const upcoming = queue.slice(currentIndex + 1).filter((t) => t.id !== track.id);
    set({ queue: [...prefix, track, ...upcoming] });
  },

  togglePlay: async () => {
    const { queue, currentIndex, isPlaying } = get();
    if (!queue[currentIndex]) return;
    if (isPlaying) {
      set({ isPlaying: false });
      try {
        await audioEngine.pauseWithFade(100);
      } catch {
        // Non-fatal audio pause interruption
      }
    } else {
      set({ isPlaying: true });
      try {
        await audioEngine.playWithFade(100);
      } catch {
        set({ isPlaying: false });
      }
    }
  },

  nextTrack: (isAutoEnded = false) => {
    const { queue, currentIndex, repeatMode, currentTime, duration, sourceLabel } = get();
    if (!queue.length) return;
    const cur = queue[currentIndex];
    const ui = useUiStore.getState();

    // Adaptive Blind Listen — Case 1: Skipped BEFORE 30s reveal -> Contrast Pivot (stay Blind, new vibe!)
    if (!isAutoEnded && cur && ui.blindMaskedTrackId === cur.id) {
      useLibraryStore.getState().recordTrackSkip(cur.id);
      markBlindTrackSeen(cur.id);
      const allTracks = getRegisteredBlindCatalog();
      const trackStats = useLibraryStore.getState().tasteProfile.trackStats;
      const nextBlind = pickContrastBlindTrack(cur, allTracks, trackStats);
      if (nextBlind) {
        markBlindTrackSeen(nextBlind.id);
        ui.setBlindMaskedTrackId(nextBlind.id);
        const blindQueue = buildBlindQueue(nextBlind, allTracks, trackStats);
        set({
          queue: blindQueue,
          originalQueue: [...blindQueue],
          currentIndex: 0,
          sourceLabel: 'Blind Listen',
          sourcePlaylist: getPrimaryRoom(nextBlind),
          currentTime: 0,
          duration: nextBlind.duration || 0,
          bufferedEnd: 0,
        });
        if (typeof window !== 'undefined') {
          audioEngine.loadTrack(nextBlind, true);
        }
        return;
      }
    }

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
      void audioEngine.playWithFade(80).catch(() => {});
      return;
    }
    const nextIdx = currentIndex + 1;
    if (nextIdx < queue.length) {
      const next = queue[nextIdx];
      if (!next) return;
      // Adaptive Blind Listen & Daily Pressing: advancing past the centerpiece flows into Echoes Trail
      const isCenterpieceSource =
        sourceLabel === 'Blind Listen' ||
        sourceLabel === 'The Daily Pressing' ||
        sourceLabel === 'Daily Pressing';
      const nextSourceLabel =
        isCenterpieceSource && ui.blindMaskedTrackId !== next.id ? 'Echoes' : sourceLabel;
      set({
        currentIndex: nextIdx,
        sourceLabel: nextSourceLabel,
        currentTime: 0,
        duration: next.duration || 0,
        bufferedEnd: 0,
      });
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
    const { queue, currentIndex } = get();
    const cur = queue[currentIndex];
    // Lock seeking while Blind Listen is masked (blocks UI, keyboard, and lock-screen MediaSession)
    if (cur && useUiStore.getState().blindMaskedTrackId === cur.id) return;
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
