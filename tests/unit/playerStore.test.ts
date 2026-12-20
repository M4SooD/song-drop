import type { Track } from '@shared/types';
import { beforeEach, describe, expect, it } from 'vitest';
import { useLibraryStore } from '@/stores/libraryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';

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

    const pl = useLibraryStore.getState().createPersonalPlaylist('Late Night Vinyl');
    useLibraryStore.getState().addTrackToPersonalPlaylist(pl.id, 't1');
    useLibraryStore.getState().addTrackToPersonalPlaylist(pl.id, 't1');
    expect(useLibraryStore.getState().personalPlaylists[0]?.trackIds).toEqual(['t1']);

    useLibraryStore.getState().deletePersonalPlaylist(pl.id);
    expect(useLibraryStore.getState().personalPlaylists).toHaveLength(0);
  });

  it('handles nextTrack/prevTrack across repeat modes and >3s restart threshold', () => {
    usePlayerStore.getState().playTracks(MOCK_TRACKS, 2);
    expect(usePlayerStore.getState().currentIndex).toBe(2);

    // Repeat off at end of queue stops playback
    usePlayerStore.getState().setPlaybackFlags({ isPlaying: true });
    usePlayerStore.getState().nextTrack();
    expect(usePlayerStore.getState().isPlaying).toBe(false);

    // Repeat all wraps back to track 0
    usePlayerStore.getState().cycleRepeat();
    usePlayerStore.getState().nextTrack();
    expect(usePlayerStore.getState().currentIndex).toBe(0);

    // prevTrack when >3s resets currentTime to 0 without changing track
    usePlayerStore.getState().setProgress(15, 200);
    usePlayerStore.getState().prevTrack();
    expect(usePlayerStore.getState().currentIndex).toBe(0);
    expect(usePlayerStore.getState().currentTime).toBe(0);

    // prevTrack when <=3s wraps to last track
    usePlayerStore.getState().prevTrack();
    expect(usePlayerStore.getState().currentIndex).toBe(2);
  });

  it('jumpToQueueIndex advances without resetting, reshuffling, or re-adding previous tracks to Up Next', () => {
    const store = usePlayerStore.getState();
    store.playTracks(MOCK_TRACKS, 0, {
      sourceLabel: 'Kinetic Indie',
      sourcePlaylist: 'Kinetic Indie',
    });
    usePlayerStore.getState().toggleShuffle();
    const shuffledOrder = usePlayerStore.getState().queue.map((t) => t.id);
    const prevId = shuffledOrder[0];
    const targetId = shuffledOrder[2];

    // Jump to index 2 in the shuffled queue
    usePlayerStore.getState().jumpToQueueIndex(2);
    const after = usePlayerStore.getState();
    expect(after.currentIndex).toBe(2);
    expect(after.queue[after.currentIndex]?.id).toBe(targetId);
    // Queue order, originalQueue, shuffle state & source metadata MUST remain intact
    expect(after.queue.map((t) => t.id)).toEqual(shuffledOrder);
    expect(after.originalQueue.map((t) => t.id)).toEqual(['t1', 't2', 't3']);
    expect(after.isShuffle).toBe(true);
    expect(after.sourceLabel).toBe('Kinetic Indie');
    expect(after.sourcePlaylist).toBe('Kinetic Indie');
    // Previously played track MUST NOT appear in upcoming tracks after currentIndex
    const upcomingIds = after.queue.slice(after.currentIndex + 1).map((t) => t.id);
    expect(upcomingIds).not.toContain(prevId);
  });

  it('playTracks deduplicates duplicate track IDs cleanly', () => {
    const [t1, t2, t3] = MOCK_TRACKS;
    if (!t1 || !t2 || !t3) throw new Error('Mock tracks missing');
    usePlayerStore.getState().playTracks([t1, t2, t1, t3], 1);
    const st = usePlayerStore.getState();
    expect(st.queue.map((t) => t.id)).toEqual(['t1', 't2', 't3']);
    expect(st.currentIndex).toBe(1);
  });

  it('playNext inserts track right after currentIndex without duplicates and togglePinnedRoom persists rooms', () => {
    const [t1, t2, t3] = MOCK_TRACKS;
    if (!t1 || !t2 || !t3) throw new Error('Mock tracks missing');
    usePlayerStore.getState().playTracks([t1, t2, t3], 0);
    // Queue t3 next -> [t1, t3, t2] with no duplicate t3
    usePlayerStore.getState().playNext(t3);
    expect(usePlayerStore.getState().queue.map((t) => t.id)).toEqual(['t1', 't3', 't2']);
    expect(usePlayerStore.getState().currentIndex).toBe(0);

    expect(useLibraryStore.getState().togglePinnedRoom('Velvet Soul & R&B')).toBe(true);
    expect(useLibraryStore.getState().pinnedRooms).toEqual(['Velvet Soul & R&B']);
    expect(useLibraryStore.getState().togglePinnedRoom('Velvet Soul & R&B')).toBe(false);
    expect(useLibraryStore.getState().pinnedRooms).toEqual([]);
  });

  it('queues and shuffles ALL 200 tracks without a 40-track cap and hydrates boot queues seamlessly', () => {
    const bigPlaylist: Track[] = Array.from({ length: 200 }, (_, i) => ({
      id: `big_${i}`,
      message_id: 3000 + i,
      title: `Track ${i}`,
      artist: `Artist ${i % 25}`,
      album: 'Archive',
      year: 2020,
      duration: 180,
      duration_formatted: '3:00',
      cover_url: '',
      playlists: ['Massive Room'],
      genres: ['Electronic'],
      sub_filter: '',
      hidden: false,
    }));

    usePlayerStore.getState().playTracks(bigPlaylist, 0, {
      sourceLabel: 'Massive Room',
      sourcePlaylist: 'Massive Room',
      shuffle: true,
    });
    const st = usePlayerStore.getState();
    expect(st.isShuffle).toBe(true);
    expect(st.queue).toHaveLength(200);
    expect(st.originalQueue).toHaveLength(200);
    expect(new Set(st.queue.map((t) => t.id)).size).toBe(200);

    // Boot-catalog hydration: start with 10 tracks, then hydrate remaining 190
    usePlayerStore.getState().playTracks(bigPlaylist.slice(0, 10), 0, {
      sourceLabel: 'Massive Room',
      sourcePlaylist: 'Massive Room',
      shuffle: true,
    });
    expect(usePlayerStore.getState().queue).toHaveLength(10);
    usePlayerStore.getState().hydrateQueueTracks('Massive Room', bigPlaylist);
    expect(usePlayerStore.getState().queue).toHaveLength(200);
    expect(usePlayerStore.getState().originalQueue).toHaveLength(200);
  });

  it('preserves playNext tracks across toggleShuffle and enforces Blind Listen prevTrack/source-switch guards', () => {
    const [t1, t2, t3] = MOCK_TRACKS;
    if (!t1 || !t2 || !t3) throw new Error('Mock tracks missing');
    usePlayerStore.getState().playTracks([t1, t2], 0, { sourceLabel: 'Kinetic Indie' });
    usePlayerStore.getState().playNext(t3);
    usePlayerStore.getState().toggleShuffle();
    expect(usePlayerStore.getState().originalQueue.map((t) => t.id)).toContain('t3');
    usePlayerStore.getState().toggleShuffle();
    expect(usePlayerStore.getState().queue.map((t) => t.id)).toEqual(['t1', 't3', 't2']);

    // Blind Listen prevTrack guard
    useUiStore.getState().setBlindMaskedTrackId('t1');
    usePlayerStore.getState().playTracks([t1, t2], 0, { sourceLabel: 'Blind Listen' });
    usePlayerStore.setState({ currentTime: 10 });
    usePlayerStore.getState().prevTrack();
    expect(usePlayerStore.getState().currentIndex).toBe(0);
    expect(usePlayerStore.getState().currentTime).toBe(10);

    // Switching to a normal playlist clears stale blindMaskedTrackId
    usePlayerStore.getState().playTracks([t2, t3], 0, { sourceLabel: 'Kinetic Indie' });
    expect(useUiStore.getState().blindMaskedTrackId).toBeNull();
  });
});
