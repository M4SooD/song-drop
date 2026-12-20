import type { Track } from '@shared/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initAudioBridge, teardownAudioBridgeForTests } from '@/services/audioBridge';
import { audioEngine } from '@/services/audioEngine';
import { useLibraryStore } from '@/stores/libraryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';

const makeTrack = (overrides: Partial<Track> & { id: string }): Track => ({
  message_id: 2000,
  title: 'Untitled',
  artist: 'Radiohead',
  album: 'In Rainbows',
  year: 2007,
  duration: 240,
  duration_formatted: '4:00',
  cover_url: 'https://cdn.example.com/cover.jpg',
  playlists: ['Midnight Drive', '2000s'],
  genres: ['Alternative Rock'],
  sub_filter: 'Art Rock',
  hidden: false,
  ...overrides,
});

const TRACK_A = makeTrack({ id: 'tr_a', message_id: 2001, title: 'Weird Fishes', duration: 200 });
const TRACK_B = makeTrack({
  id: 'tr_b',
  message_id: 2002,
  title: 'Nude',
  artist: 'Radiohead; Thom Yorke',
  duration: 220,
});
const TRACK_C = makeTrack({ id: 'tr_c', message_id: 2003, title: 'Reckoner', duration: 180 });

function simulateTimeUpdate(audio: HTMLAudioElement, seconds: number, duration = 200): void {
  Object.defineProperty(audio, 'duration', { value: duration, configurable: true });
  Object.defineProperty(audio, 'currentTime', { value: seconds, configurable: true, writable: true });
  audio.dispatchEvent(new Event('timeupdate'));
}

describe('Integration — Full Player Lifecycle (audioBridge + audioEngine + Stores)', () => {
  beforeEach(() => {
    teardownAudioBridgeForTests();
    initAudioBridge();
    useLibraryStore.setState({
      favorites: [],
      personalPlaylists: [],
      dailyStamps: [],
      recentPlaylists: [],
      tasteProfile: { version: 2, trackStats: {}, blindReveals: 0, dailyStamps: 0 },
    });
    useUiStore.setState({
      fullscreenOpen: false,
      blindMaskedTrackId: null,
      toastMessage: null,
    });
    usePlayerStore.setState({
      queue: [],
      originalQueue: [],
      currentIndex: 0,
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
    });
  });

  afterEach(() => {
    teardownAudioBridgeForTests();
    vi.restoreAllMocks();
  });

  it('handles full queue navigation, prevTrack >3s restart, shuffle/unshuffle, and repeat cycle', () => {
    const store = usePlayerStore.getState();
    store.playTracks([TRACK_A, TRACK_B, TRACK_C], 0, {
      sourceLabel: 'Midnight Drive',
      sourcePlaylist: 'Midnight Drive',
    });

    // Next moves to Track B
    usePlayerStore.getState().nextTrack();
    expect(usePlayerStore.getState().queue[usePlayerStore.getState().currentIndex]?.id).toBe('tr_b');

    // prevTrack when > 3s restarts Track B instead of jumping back to Track A
    usePlayerStore.setState({ currentTime: 12 });
    usePlayerStore.getState().prevTrack();
    expect(usePlayerStore.getState().queue[usePlayerStore.getState().currentIndex]?.id).toBe('tr_b');
    expect(usePlayerStore.getState().currentTime).toBe(0);

    // prevTrack when <= 3s jumps back to Track A
    usePlayerStore.getState().prevTrack();
    expect(usePlayerStore.getState().queue[usePlayerStore.getState().currentIndex]?.id).toBe('tr_a');

    // Shuffle preserves active track at index 0; unshuffle restores original order
    usePlayerStore.getState().toggleShuffle();
    expect(usePlayerStore.getState().isShuffle).toBe(true);
    expect(usePlayerStore.getState().queue[0]?.id).toBe('tr_a');

    usePlayerStore.getState().toggleShuffle();
    expect(usePlayerStore.getState().isShuffle).toBe(false);
    expect(usePlayerStore.getState().queue.map((t) => t.id)).toEqual(['tr_a', 'tr_b', 'tr_c']);

    // Repeat cycle: off -> all -> one -> off
    usePlayerStore.getState().cycleRepeat();
    expect(usePlayerStore.getState().repeatMode).toBe('all');
    usePlayerStore.getState().cycleRepeat();
    expect(usePlayerStore.getState().repeatMode).toBe('one');

    // Auto-ended on repeat 'one' stays on Track A
    usePlayerStore.getState().nextTrack(true);
    expect(usePlayerStore.getState().queue[usePlayerStore.getState().currentIndex]?.id).toBe('tr_a');

    usePlayerStore.getState().cycleRepeat();
    expect(usePlayerStore.getState().repeatMode).toBe('off');
  });

  it('enforces 90% real continuous listening for Daily Pressing stamp (anti-seek-cheat) and records replays', () => {
    const audio = audioEngine.getElement();
    usePlayerStore.getState().playTracks([TRACK_A, TRACK_B], 0, {
      sourceLabel: 'Daily Pressing',
      sourcePlaylist: 'Midnight Drive',
    });

    const todayKey = new Date().toISOString().slice(0, 10);

    // Seeking straight to 98% (39s / 40s) MUST NOT stamp Daily Pressing
    simulateTimeUpdate(audio, 2, 40);
    simulateTimeUpdate(audio, 39, 40);
    expect(useLibraryStore.getState().dailyStamps).not.toContain(todayKey);

    // Reset back to 0 and listen continuously up to 85% (34s / 40s) -> still MUST NOT stamp
    simulateTimeUpdate(audio, 0, 40);
    for (let s = 2; s <= 34; s += 2) {
      simulateTimeUpdate(audio, s, 40);
    }
    expect(useLibraryStore.getState().tasteProfile.trackStats.tr_a?.plays).toBe(1);
    expect(useLibraryStore.getState().dailyStamps).not.toContain(todayKey);

    // Continue listening to 90% (36s / 40s) -> NOW stamps Daily Pressing!
    simulateTimeUpdate(audio, 36, 40);
    expect(useLibraryStore.getState().dailyStamps).toContain(todayKey);
    expect(useUiStore.getState().toastMessage).toContain('Daily Pressing stamped');

    // Switch to TRACK_B briefly (skip < 20s) then return to TRACK_A and listen >30s -> records 2nd play!
    usePlayerStore.getState().nextTrack();
    simulateTimeUpdate(audio, 4, 220);
    usePlayerStore.setState({ currentTime: 4 });
    usePlayerStore.getState().prevTrack(); // restarts TRACK_B
    usePlayerStore.getState().prevTrack(); // back to TRACK_A

    for (let s = 0; s <= 32; s += 2) {
      simulateTimeUpdate(audio, s, 200);
    }
    expect(useLibraryStore.getState().tasteProfile.trackStats.tr_a?.plays).toBe(2);
  });

  it('locks seeking while Blind Listen is masked and auto-reveals at 30s with ZERO toast', () => {
    const audio = audioEngine.getElement();
    const mediaSpy = vi.spyOn(audioEngine, 'updateMediaSession');

    useUiStore.getState().setBlindMaskedTrackId(TRACK_A.id);
    usePlayerStore.getState().playTracks([TRACK_A], 0, {
      sourceLabel: 'Blind Listen',
      sourcePlaylist: 'Midnight Drive',
    });

    // Attempting to seek forward during Blind Listen is blocked
    usePlayerStore.setState({ currentTime: 5 });
    usePlayerStore.getState().seek(45);
    expect(usePlayerStore.getState().currentTime).toBe(5);
    expect(useUiStore.getState().blindMaskedTrackId).toBe(TRACK_A.id);

    for (let s = 0; s <= 30; s += 2) {
      simulateTimeUpdate(audio, s, 200);
    }

    expect(useUiStore.getState().blindMaskedTrackId).toBeNull();
    expect(useUiStore.getState().toastMessage).toBeNull();
    expect(useLibraryStore.getState().tasteProfile.blindReveals).toBe(1);
    expect(mediaSpy).toHaveBeenCalledWith(TRACK_A, false);
  });

  it('cancels in-flight pauseWithFade if loadTrack switches tracks mid-fade (sleep timer safety)', async () => {
    const audio = audioEngine.getElement();
    Object.defineProperty(audio, 'paused', { value: false, configurable: true });
    const pauseSpy = vi.spyOn(audio, 'pause').mockImplementation(() => {});

    // Start a 200ms fade-out, then immediately load a new track before fade completes
    const fadePromise = audioEngine.pauseWithFade(200);
    audioEngine.loadTrack(TRACK_B, true);
    await fadePromise;

    // Because loadTrack incremented rampSeq, the superseded pauseWithFade must NOT pause TRACK_B
    expect(pauseSpy).not.toHaveBeenCalled();
  });

  it('teardownAudioBridgeForTests removes listeners cleanly and audio error clears wantPlay with toast', () => {
    const audio = audioEngine.getElement();
    teardownAudioBridgeForTests();
    initAudioBridge();
    teardownAudioBridgeForTests();

    // After teardown, dispatching playing must not mutate store
    usePlayerStore.setState({ isPlaying: false });
    audio.dispatchEvent(new Event('playing'));
    expect(usePlayerStore.getState().isPlaying).toBe(false);

    // Re-init once and verify error event clears wantPlay and shows toast
    initAudioBridge();
    usePlayerStore.getState().playTracks([TRACK_A], 0);
    expect(audioEngine.wantsPlay()).toBe(true);
    audio.dispatchEvent(new Event('error'));
    expect(audioEngine.wantsPlay()).toBe(false);
    expect(usePlayerStore.getState().isPlaying).toBe(false);
    expect(useUiStore.getState().toastMessage).toContain('Stream unavailable');
  });
});
