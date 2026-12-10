import type { Track } from '@shared/types';
import { beforeEach, describe, expect, it } from 'vitest';
import { useLibraryStore } from '@/stores/libraryStore';
import { usePlayerStore } from '@/stores/playerStore';

const MOCK_TRACKS: Track[] = [
  {
    id: 't1',
    message_id: 1,
    title: 'Track One',
    artist: 'Artist A',
    album: 'Album 1',
    year: 2020,
    duration: 200,
    duration_formatted: '3:20',
    cover_url: '',
    playlists: ['Kinetic Indie'],
    genres: ['Indie Rock'],
    sub_filter: '',
    hidden: false,
  },
  {
    id: 't2',
    message_id: 2,
    title: 'Track Two',
    artist: 'Artist B',
    album: 'Album 2',
    year: 2021,
    duration: 210,
    duration_formatted: '3:30',
    cover_url: '',
    playlists: ['Kinetic Indie'],
    genres: ['Indie Rock'],
    sub_filter: '',
    hidden: false,
  },
  {
    id: 't3',
    message_id: 3,
    title: 'Track Three',
    artist: 'Artist C',
    album: 'Album 3',
    year: 2022,
    duration: 220,
    duration_formatted: '3:40',
    cover_url: '',
    playlists: ['Kinetic Indie'],
    genres: ['Indie Rock'],
    sub_filter: '',
    hidden: false,
  },
];

describe('Zustand stores (playerStore & libraryStore)', () => {
  beforeEach(() => {
    usePlayerStore.setState({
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
      sourceLabel: '',
      sourcePlaylist: '',
      sleepTimerEndsAt: null,
    });
    useLibraryStore.setState({
      favorites: [],
      personalPlaylists: [],
      dailyStamps: [],
      recentPlaylists: [],
      tasteProfile: { version: 2, trackStats: {}, blindReveals: 0, dailyStamps: 0 },
    });
  });

  it('preserves originalQueue across shuffle toggle and cycles repeat modes', () => {
    const store = usePlayerStore.getState();
    store.playTracks(MOCK_TRACKS, 1, { sourceLabel: 'Kinetic Indie' });
    expect(usePlayerStore.getState().queue[usePlayerStore.getState().currentIndex]?.id).toBe('t2');

    usePlayerStore.getState().toggleShuffle();
    expect(usePlayerStore.getState().isShuffle).toBe(true);
    expect(usePlayerStore.getState().queue[0]?.id).toBe('t2');

    usePlayerStore.getState().toggleShuffle();
    expect(usePlayerStore.getState().isShuffle).toBe(false);
    expect(usePlayerStore.getState().queue.map((t) => t.id)).toEqual(['t1', 't2', 't3']);
    expect(usePlayerStore.getState().currentIndex).toBe(1);

    usePlayerStore.getState().cycleRepeat();
    expect(usePlayerStore.getState().repeatMode).toBe('all');
    usePlayerStore.getState().cycleRepeat();
    expect(usePlayerStore.getState().repeatMode).toBe('one');
    usePlayerStore.getState().cycleRepeat();
    expect(usePlayerStore.getState().repeatMode).toBe('off');
  });

  it('manages favorites, deduplicated Daily Stamps, and tasteProfile v2 stats', () => {
    expect(useLibraryStore.getState().toggleFavorite('t1')).toBe(true);
    expect(useLibraryStore.getState().favorites).toEqual(['t1']);
    expect(useLibraryStore.getState().toggleFavorite('t1')).toBe(false);
    expect(useLibraryStore.getState().favorites).toEqual([]);

    expect(useLibraryStore.getState().markDailyStamp('2026-12-10')).toBe(true);
    expect(useLibraryStore.getState().markDailyStamp('2026-12-10')).toBe(false);
    expect(useLibraryStore.getState().tasteProfile.dailyStamps).toBe(1);

    useLibraryStore.getState().recordTrackPlay('t2');
    useLibraryStore.getState().recordTrackPlay('t2');
    expect(useLibraryStore.getState().tasteProfile.trackStats.t2?.plays).toBe(2);
  });
});
