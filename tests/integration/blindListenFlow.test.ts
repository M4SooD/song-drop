import type { Track } from '@shared/types';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  buildBlindQueue,
  pickContrastBlindTrack,
  pickMatchingBlindTrack,
  registerBlindCatalogProvider,
  resetBlindSessionHistoryForTests,
} from '@/services/blindListenEngine';
import { useLibraryStore } from '@/stores/libraryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';

const makeTrack = (overrides: Partial<Track> & { id: string }): Track => ({
  message_id: 1000,
  title: 'Untitled',
  artist: 'Unknown Artist',
  album: 'Archive',
  year: 2018,
  duration: 240,
  duration_formatted: '4:00',
  cover_url: '',
  playlists: ['3AM Piano & Rain', '2018'],
  genres: ['Ambient & Jazz'],
  sub_filter: '',
  hidden: false,
  ...overrides,
});

const CATALOG: Track[] = [
  makeTrack({
    id: 'jazz_1',
    title: 'Blue Rain',
    artist: 'Chet Baker',
    year: 1958,
    playlists: ['3AM Piano & Rain', 'Classics'],
    genres: ['Jazz'],
  }),
  makeTrack({
    id: 'jazz_2',
    title: 'Velvet Trumpet',
    artist: 'Bill Evans',
    year: 1961,
    playlists: ['3AM Piano & Rain', 'Classics'],
    genres: ['Jazz'],
  }),
  makeTrack({
    id: 'indie_1',
    title: 'Electric Youth',
    artist: 'Phoenix',
    year: 2009,
    playlists: ['Kinetic Indie', '2000s'],
    genres: ['Indie Pop'],
  }),
  makeTrack({
    id: 'synth_1',
    title: 'Neon Drive',
    artist: 'Kavinsky',
    year: 2013,
    playlists: ['Neon Pulse', '2013'],
    genres: ['Synthwave'],
  }),
  makeTrack({
    id: 'persian_1',
    title: 'Shab',
    artist: 'Pallett',
    year: 2015,
    playlists: ['Persian Indie & Alt'],
    genres: ['Persian Indie'],
  }),
];

describe('Integration — Adaptive Blind Listen Crate-Digging Flow', () => {
  beforeEach(() => {
    resetBlindSessionHistoryForTests();
    registerBlindCatalogProvider(() => CATALOG);
    useLibraryStore.setState({
      favorites: [],
      personalPlaylists: [],
      dailyStamps: [],
      recentPlaylists: [],
      tasteProfile: { version: 2, trackStats: {}, blindReveals: 0, dailyStamps: 0 },
    });
    useUiStore.setState({
      fullscreenOpen: true,
      blindMaskedTrackId: null,
      toastMessage: null,
    });
    usePlayerStore.setState({
      queue: [],
      originalQueue: [],
      currentIndex: 0,
      isPlaying: false,
      currentTime: 0,
      duration: 0,
      sourceLabel: '',
      sourcePlaylist: '',
    });
  });

  it('Case 1 (Skip before 30s reveal): stays Blind, records skip, and pivots to a contrasting room/genre', () => {
    const seed = CATALOG[0]!; // jazz_1 (3AM Piano & Rain / Jazz)
    useUiStore.getState().setBlindMaskedTrackId(seed.id);
    const queue = buildBlindQueue(seed, CATALOG);
    usePlayerStore.getState().playTracks(queue, 0, {
      sourceLabel: 'Blind Listen',
      sourcePlaylist: '3AM Piano & Rain',
    });
    usePlayerStore.setState({ currentTime: 8 });

    // User rejects jazz_1 before 30s by hitting Next
    usePlayerStore.getState().nextTrack(false);

    const player = usePlayerStore.getState();
    const nextTrack = player.queue[player.currentIndex]!;
    const ui = useUiStore.getState();
    const lib = useLibraryStore.getState();

    // Must remain in Blind Listen and mask the newly pivoted track
    expect(player.sourceLabel).toBe('Blind Listen');
    expect(ui.blindMaskedTrackId).toBe(nextTrack.id);
    expect(nextTrack.id).not.toBe(seed.id);
    // Contrast Pivot must move away from Jazz / 3AM Piano & Rain and exclude Persian tracks
    expect(nextTrack.id).not.toBe('jazz_2');
    expect(nextTrack.id).not.toBe('persian_1');
    expect(['indie_1', 'synth_1']).toContain(nextTrack.id);
    // Rejected track is recorded as a skip in Taste Profile
    expect(lib.tasteProfile.trackStats[seed.id]?.skips).toBe(1);
  });

  it('Case 2 Path A (Revealed >= 30s -> Next): unlocks into an unmasked Echoes trail matching the revealed track', () => {
    const seed = CATALOG[0]!; // jazz_1
    useUiStore.getState().setBlindMaskedTrackId(seed.id);
    const queue = buildBlindQueue(seed, CATALOG);
    usePlayerStore.getState().playTracks(queue, 0, {
      sourceLabel: 'Blind Listen',
      sourcePlaylist: '3AM Piano & Rain',
    });

    // Simulate 30s reveal completing
    useUiStore.getState().setBlindMaskedTrackId(null);
    usePlayerStore.setState({ currentTime: 42 });

    // User enjoyed jazz_1 and hits Next -> should flow into matching Echoes trail (jazz_2 first)
    usePlayerStore.getState().nextTrack(false);

    const player = usePlayerStore.getState();
    const nextTrack = player.queue[player.currentIndex]!;
    expect(player.sourceLabel).toBe('Echoes');
    expect(useUiStore.getState().blindMaskedTrackId).toBeNull();
    expect(nextTrack.id).toBe('jazz_2');
  });

  it('Case 2 Path B ("Next Blind" after reveal): draws a matching-vibe track for another Blind pressing', () => {
    const seed = CATALOG[0]!; // jazz_1
    const match = pickMatchingBlindTrack(seed, CATALOG);
    expect(match?.id).toBe('jazz_2');

    // Contrast pick still avoids the same room/genre when rejecting
    const contrast = pickContrastBlindTrack(seed, CATALOG);
    expect(['indie_1', 'synth_1']).toContain(contrast?.id);
  });
});
