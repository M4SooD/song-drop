import type { Track, VisualItem } from '@shared/types';
import { create } from 'zustand';
import type { HomeContextKey } from '@/data/homeContexts';

export type FullscreenPanelTab = 'lyrics' | 'queue' | 'echoes';

interface CinemaState {
  open: boolean;
  minimized: boolean;
  items: VisualItem[];
  originalItems: VisualItem[];
  index: number;
  category: 'live' | 'videos';
  shuffled: boolean;
  activeGenre: string | null;
}

interface UiState {
  fullscreenOpen: boolean;
  fullscreenTab: FullscreenPanelTab;
  sleepModalOpen: boolean;
  profileSheetOpen: boolean;
  addToPlaylistTrack: Track | null;
  toastMessage: string | null;
  blindMaskedTrackId: string | null;
  homeContext: HomeContextKey;
  cinema: CinemaState;

  openFullscreen: (tab?: FullscreenPanelTab) => void;
  closeFullscreen: () => void;
  setFullscreenTab: (tab: FullscreenPanelTab) => void;
  setSleepModalOpen: (open: boolean) => void;
  setProfileSheetOpen: (open: boolean) => void;
  openAddToPlaylist: (track: Track) => void;
  closeAddToPlaylist: () => void;
  showToast: (msg: string) => void;
  setBlindMaskedTrackId: (id: string | null) => void;
  setHomeContext: (ctx: HomeContextKey) => void;
  openCinema: (items: VisualItem[], index: number, category: 'live' | 'videos') => void;
  setCinemaMinimized: (minimized: boolean) => void;
  stepCinema: (delta: number) => void;
  toggleCinemaShuffle: () => void;
  filterCinemaByGenre: (genre: string | null) => void;
  closeCinema: () => void;
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;

function shuffleRest(items: VisualItem[], keepId: string): VisualItem[] {
  const cur = items.find((x) => x.id === keepId);
  const rest = items.filter((x) => x.id !== keepId);
  for (let i = rest.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = rest[i];
    rest[i] = rest[j] as VisualItem;
    rest[j] = tmp as VisualItem;
  }
  return cur ? [cur, ...rest] : rest;
}

export const useUiStore = create<UiState>((set) => ({
  fullscreenOpen: false,
  fullscreenTab: 'lyrics',
  sleepModalOpen: false,
  profileSheetOpen: false,
  addToPlaylistTrack: null,
  toastMessage: null,
  blindMaskedTrackId: null,
  homeContext: 'auto',
  cinema: {
    open: false,
    minimized: false,
    items: [],
    originalItems: [],
    index: 0,
    category: 'live',
    shuffled: false,
    activeGenre: null,
  },

  openFullscreen: (tab) =>
    set((s) => ({ fullscreenOpen: true, fullscreenTab: tab ?? s.fullscreenTab })),
  closeFullscreen: () => set({ fullscreenOpen: false }),
  setFullscreenTab: (tab) => set({ fullscreenTab: tab }),
  setSleepModalOpen: (open) => set({ sleepModalOpen: open }),
  setProfileSheetOpen: (open) => set({ profileSheetOpen: open }),
  openAddToPlaylist: (track) => set({ addToPlaylistTrack: track }),
  closeAddToPlaylist: () => set({ addToPlaylistTrack: null }),
  showToast: (msg) => {
    if (toastTimer) clearTimeout(toastTimer);
    set({ toastMessage: msg });
    toastTimer = setTimeout(() => {
      set({ toastMessage: null });
      toastTimer = null;
    }, 2600);
  },
  setBlindMaskedTrackId: (id) => set({ blindMaskedTrackId: id }),
  setHomeContext: (homeContext) => set({ homeContext }),
  openCinema: (items, index, category) =>
    set({
      cinema: {
        open: true,
        minimized: false,
        items,
        originalItems: items,
        index,
        category,
        shuffled: false,
        activeGenre: null,
      },
    }),
  setCinemaMinimized: (minimized) => set((s) => ({ cinema: { ...s.cinema, minimized } })),
  stepCinema: (delta) =>
    set((s) => {
      const len = s.cinema.items.length;
      if (!len) return s;
      const next = (s.cinema.index + delta + len) % len;
      return { cinema: { ...s.cinema, index: next } };
    }),
  toggleCinemaShuffle: () =>
    set((s) => {
      const { items, originalItems, index, shuffled, activeGenre } = s.cinema;
      const current = items[index];
      if (!current || items.length <= 1) return s;
      const basePool = activeGenre
        ? originalItems.filter((v) => v.g === activeGenre)
        : originalItems;
      if (!shuffled) {
        return {
          cinema: {
            ...s.cinema,
            items: shuffleRest(basePool, current.id),
            index: 0,
            shuffled: true,
          },
        };
      }
      const restoredIdx = Math.max(
        0,
        basePool.findIndex((v) => v.id === current.id),
      );
      return {
        cinema: {
          ...s.cinema,
          items: basePool,
          index: restoredIdx,
          shuffled: false,
        },
      };
    }),
  filterCinemaByGenre: (genre) =>
    set((s) => {
      const { originalItems, items, index, shuffled, activeGenre } = s.cinema;
      const current = items[index];
      const nextGenre = genre && genre !== activeGenre ? genre : null;
      const pool = nextGenre ? originalItems.filter((v) => v.g === nextGenre) : originalItems;
      if (!pool.length) return s;
      const nextItems = shuffled && current ? shuffleRest(pool, current.id) : pool;
      const nextIndex = current
        ? Math.max(
            0,
            nextItems.findIndex((v) => v.id === current.id),
          )
        : 0;
      return {
        cinema: {
          ...s.cinema,
          items: nextItems,
          index: nextIndex,
          activeGenre: nextGenre,
        },
      };
    }),
  closeCinema: () => set((s) => ({ cinema: { ...s.cinema, open: false, minimized: false } })),
}));
