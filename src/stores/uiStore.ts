import type { Track, VisualItem } from '@shared/types';
import { create } from 'zustand';
import type { HomeContextKey } from '@/data/homeContexts';

export type FullscreenPanelTab = 'lyrics' | 'queue' | 'echoes';

interface CinemaState {
  open: boolean;
  items: VisualItem[];
  index: number;
  category: 'live' | 'videos';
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
  stepCinema: (delta: number) => void;
  shuffleCinema: () => void;
  closeCinema: () => void;
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;

export const useUiStore = create<UiState>((set) => ({
  fullscreenOpen: false,
  fullscreenTab: 'lyrics',
  sleepModalOpen: false,
  profileSheetOpen: false,
  addToPlaylistTrack: null,
  toastMessage: null,
  blindMaskedTrackId: null,
  homeContext: 'auto',
  cinema: { open: false, items: [], index: 0, category: 'live' },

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
  openCinema: (items, index, category) => set({ cinema: { open: true, items, index, category } }),
  stepCinema: (delta) =>
    set((s) => {
      const len = s.cinema.items.length;
      if (!len) return s;
      const next = (s.cinema.index + delta + len) % len;
      return { cinema: { ...s.cinema, index: next } };
    }),
  shuffleCinema: () =>
    set((s) => {
      const len = s.cinema.items.length;
      if (len <= 1) return s;
      const next = Math.floor(Math.random() * len);
      return { cinema: { ...s.cinema, index: next === s.cinema.index ? (next + 1) % len : next } };
    }),
  closeCinema: () => set((s) => ({ cinema: { ...s.cinema, open: false } })),
}));
