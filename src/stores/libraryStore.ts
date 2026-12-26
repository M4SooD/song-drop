import type { PersonalPlaylist, TasteProfileV2 } from '@shared/types';
import { create } from 'zustand';
import { persist } from 'zustand/middleware';

export interface LibraryState {
  favorites: string[];
  pinnedRooms: string[];
  personalPlaylists: PersonalPlaylist[];
  dailyStamps: string[];
  recentPlaylists: string[];
  recentSearches: string[];
  tasteProfile: TasteProfileV2;

  toggleFavorite: (trackId: string) => boolean;
  togglePinnedRoom: (roomName: string) => boolean;
  recordRecentPlaylist: (playlistName: string) => void;
  recordRecentSearch: (query: string) => void;
  removeRecentSearch: (query: string) => void;
  clearRecentSearches: () => void;
  markDailyStamp: (dateKey: string) => boolean;
  recordTrackPlay: (trackId: string) => void;
  recordTrackSkip: (trackId: string) => void;
  recordBlindReveal: () => void;
  createPersonalPlaylist: (name: string) => PersonalPlaylist;
  renamePersonalPlaylist: (playlistId: string, name: string) => void;
  addTrackToPersonalPlaylist: (playlistId: string, trackId: string) => void;
  removeTrackFromPersonalPlaylist: (playlistId: string, trackId: string) => void;
  deletePersonalPlaylist: (playlistId: string) => void;
}

const DEFAULT_TASTE: TasteProfileV2 = {
  version: 2,
  trackStats: {},
  blindReveals: 0,
  dailyStamps: 0,
};

const TRACK_STATS_PRUNE_THRESHOLD = 2200;
const TRACK_STATS_MAX_ENTRIES = 2000;

function pruneTrackStats(stats: TasteProfileV2['trackStats']): TasteProfileV2['trackStats'] {
  const keys = Object.keys(stats);
  if (keys.length <= TRACK_STATS_PRUNE_THRESHOLD) return stats;
  const sorted = keys
    .map((id) => [id, stats[id]] as const)
    .sort((a, b) => (b[1]?.lastPlayedAt ?? 0) - (a[1]?.lastPlayedAt ?? 0))
    .slice(0, TRACK_STATS_MAX_ENTRIES);
  return Object.fromEntries(sorted) as TasteProfileV2['trackStats'];
}

export const useLibraryStore = create<LibraryState>()(
  persist(
    (set, get) => ({
      favorites: [],
      pinnedRooms: [],
      personalPlaylists: [],
      dailyStamps: [],
      recentPlaylists: [],
      recentSearches: [],
      tasteProfile: DEFAULT_TASTE,

      toggleFavorite: (trackId) => {
        const exists = get().favorites.includes(trackId);
        set((state) => ({
          favorites: exists
            ? state.favorites.filter((id) => id !== trackId)
            : [trackId, ...state.favorites],
        }));
        return !exists;
      },

      togglePinnedRoom: (roomName) => {
        if (!roomName) return false;
        const exists = get().pinnedRooms.includes(roomName);
        set((state) => ({
          pinnedRooms: exists
            ? state.pinnedRooms.filter((r) => r !== roomName)
            : [roomName, ...state.pinnedRooms].slice(0, 24),
        }));
        return !exists;
      },

      recordRecentPlaylist: (playlistName) => {
        if (!playlistName) return;
        set((state) => ({
          recentPlaylists: [
            playlistName,
            ...state.recentPlaylists.filter((p) => p !== playlistName),
          ].slice(0, 12),
        }));
      },

      recordRecentSearch: (query) => {
        const clean = query.trim();
        if (clean.length < 2) return;
        set((state) => ({
          recentSearches: [
            clean,
            ...state.recentSearches.filter((q) => q.toLowerCase() !== clean.toLowerCase()),
          ].slice(0, 8),
        }));
      },

      removeRecentSearch: (query) =>
        set((state) => ({
          recentSearches: state.recentSearches.filter(
            (q) => q.toLowerCase() !== query.toLowerCase(),
          ),
        })),

      clearRecentSearches: () => set({ recentSearches: [] }),

      markDailyStamp: (dateKey) => {
        if (get().dailyStamps.includes(dateKey)) return false;
        set((state) => ({
          dailyStamps: [...state.dailyStamps, dateKey].slice(-365),
          tasteProfile: {
            ...state.tasteProfile,
            dailyStamps: state.tasteProfile.dailyStamps + 1,
          },
        }));
        return true;
      },

      recordTrackPlay: (trackId) => {
        set((state) => {
          const prev = state.tasteProfile.trackStats[trackId] ?? {
            plays: 0,
            lastPlayedAt: 0,
            skips: 0,
          };
          const nextStats = pruneTrackStats({
            ...state.tasteProfile.trackStats,
            [trackId]: {
              ...prev,
              plays: prev.plays + 1,
              lastPlayedAt: Date.now(),
            },
          });
          return {
            tasteProfile: {
              ...state.tasteProfile,
              trackStats: nextStats,
            },
          };
        });
      },

      recordTrackSkip: (trackId) => {
        set((state) => {
          const prev = state.tasteProfile.trackStats[trackId] ?? {
            plays: 0,
            lastPlayedAt: 0,
            skips: 0,
          };
          const nextStats = pruneTrackStats({
            ...state.tasteProfile.trackStats,
            [trackId]: {
              ...prev,
              skips: prev.skips + 1,
            },
          });
          return {
            tasteProfile: {
              ...state.tasteProfile,
              trackStats: nextStats,
            },
          };
        });
      },

      recordBlindReveal: () => {
        set((state) => ({
          tasteProfile: {
            ...state.tasteProfile,
            blindReveals: (state.tasteProfile.blindReveals || 0) + 1,
          },
        }));
      },

      createPersonalPlaylist: (name) => {
        const now = Date.now();
        const item: PersonalPlaylist = {
          id: `pl_${now}_${Math.random().toString(36).slice(2, 6)}`,
          name: name.trim().slice(0, 80),
          trackIds: [],
          createdAt: now,
          updatedAt: now,
        };
        set((state) => ({ personalPlaylists: [item, ...state.personalPlaylists] }));
        return item;
      },

      renamePersonalPlaylist: (playlistId, name) => {
        const clean = name.trim().slice(0, 80);
        if (!clean) return;
        set((state) => ({
          personalPlaylists: state.personalPlaylists.map((pl) =>
            pl.id === playlistId ? { ...pl, name: clean, updatedAt: Date.now() } : pl,
          ),
        }));
      },

      addTrackToPersonalPlaylist: (playlistId, trackId) => {
        set((state) => ({
          personalPlaylists: state.personalPlaylists.map((pl) =>
            pl.id === playlistId && !pl.trackIds.includes(trackId)
              ? { ...pl, trackIds: [...pl.trackIds, trackId], updatedAt: Date.now() }
              : pl,
          ),
        }));
      },

      removeTrackFromPersonalPlaylist: (playlistId, trackId) => {
        set((state) => ({
          personalPlaylists: state.personalPlaylists.map((pl) =>
            pl.id === playlistId
              ? {
                  ...pl,
                  trackIds: pl.trackIds.filter((id) => id !== trackId),
                  updatedAt: Date.now(),
                }
              : pl,
          ),
        }));
      },

      deletePersonalPlaylist: (playlistId) => {
        set((state) => ({
          personalPlaylists: state.personalPlaylists.filter((pl) => pl.id !== playlistId),
        }));
      },
    }),
    {
      name: 'songdrop_library_v2',
    },
  ),
);
