import type { Track } from '@shared/types';
import { create } from 'zustand';

export type FullscreenPanelTab = 'lyrics' | 'queue' | 'echoes';

interface UiState {
  fullscreenOpen: boolean;
  fullscreenTab: FullscreenPanelTab;
  sleepModalOpen: boolean;
  addToPlaylistTrack: Track | null;
  toastMessage: string | null;

  openFullscreen: (tab?: FullscreenPanelTab) => void;
  closeFullscreen: () => void;
  setFullscreenTab: (tab: FullscreenPanelTab) => void;
  setSleepModalOpen: (open: boolean) => void;
  openAddToPlaylist: (track: Track) => void;
  closeAddToPlaylist: () => void;
  showToast: (msg: string) => void;
}

let toastTimer: ReturnType<typeof setTimeout> | null = null;

export const useUiStore = create<UiState>((set) => ({
  fullscreenOpen: false,
  fullscreenTab: 'lyrics',
  sleepModalOpen: false,
  addToPlaylistTrack: null,
  toastMessage: null,

  openFullscreen: (tab) =>
    set((s) => ({ fullscreenOpen: true, fullscreenTab: tab ?? s.fullscreenTab })),
  closeFullscreen: () => set({ fullscreenOpen: false }),
  setFullscreenTab: (tab) => set({ fullscreenTab: tab }),
  setSleepModalOpen: (open) => set({ sleepModalOpen: open }),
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
}));
