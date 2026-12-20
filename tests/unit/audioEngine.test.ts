import type { Track } from '@shared/types';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { initAudioBridge, teardownAudioBridgeForTests } from '@/services/audioBridge';
import { audioEngine } from '@/services/audioEngine';
import { useLibraryStore } from '@/stores/libraryStore';
import { usePlayerStore } from '@/stores/playerStore';

const SAMPLE_TRACK: Track = {
  id: 'track_99',
  message_id: 'v_99',
  title: 'Midnight Signal',
  artist: 'Khruangbin',
  album: 'A La Sala',
  year: 2024,
  duration: 240,
  duration_formatted: '4:00',
  cover_url: 'https://cdn-images.dzcdn.net/images/cover/xyz/500x500.jpg',
  playlists: ['Jupiter Jazz'],
  genres: ['Jazz & Blues'],
  sub_filter: 'Modern (1981+)',
  hidden: false,
};

describe('audioEngine & audioBridge', () => {
  beforeEach(() => {
    teardownAudioBridgeForTests();
    usePlayerStore.setState({
      queue: [SAMPLE_TRACK],
      originalQueue: [SAMPLE_TRACK],
      currentIndex: 0,
      isPlaying: false,
      isBuffering: false,
      isShuffle: false,
      repeatMode: 'off',
      volume: 1,
      currentTime: 0,
      duration: 240,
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

  afterEach(() => {
    teardownAudioBridgeForTests();
  });

  it('builds safe encoded /api/stream URLs and clamps volume', () => {
    expect(audioEngine.resolveStreamUrl(SAMPLE_TRACK)).toBe('/api/stream?msg_id=v_99');

    audioEngine.setTargetVolume(1.8);
    expect(audioEngine.getElement().volume).toBe(1);

    audioEngine.setTargetVolume(-0.4);
    expect(audioEngine.getElement().volume).toBe(0);

    audioEngine.setTargetVolume(0.65);
    expect(audioEngine.getElement().volume).toBe(0.65);
  });

  it('ramps volume smoothly without WebAudio AudioContext', async () => {
    audioEngine.setTargetVolume(1);
    await audioEngine.rampVolume(0.2, 0);
    expect(audioEngine.getElement().volume).toBe(0.2);
  });

  it('syncs HTMLAudioElement playing/pause/waiting events into Zustand stores', () => {
    initAudioBridge();
    const audio = audioEngine.getElement();

    audio.dispatchEvent(new Event('waiting'));
    expect(usePlayerStore.getState().isBuffering).toBe(true);

    audio.dispatchEvent(new Event('playing'));
    expect(usePlayerStore.getState().isPlaying).toBe(true);
    expect(usePlayerStore.getState().isBuffering).toBe(false);
    // Instant play should NOT pollute On Repeat stats before 30s real listening
    expect(useLibraryStore.getState().tasteProfile.trackStats.track_99?.plays).toBeUndefined();

    // Simulate 31s of continuous playback in 2s ticks -> records 1 real play
    for (let sec = 2; sec <= 32; sec += 2) {
      audio.currentTime = sec;
      audio.dispatchEvent(new Event('timeupdate'));
    }
    expect(useLibraryStore.getState().tasteProfile.trackStats.track_99?.plays).toBe(1);

    audio.dispatchEvent(new Event('pause'));
    expect(usePlayerStore.getState().isPlaying).toBe(false);
  });

  it('resets currentTime to 0 when replaying the exact same track URL and tracks clearWantPlay', () => {
    const audio = audioEngine.getElement();
    audioEngine.loadTrack(SAMPLE_TRACK, false);
    Object.defineProperty(audio, 'currentTime', { value: 120, configurable: true, writable: true });

    // Re-loading the same track URL must rewind currentTime to 0
    audioEngine.loadTrack(SAMPLE_TRACK, true);
    expect(audio.currentTime).toBe(0);
    expect(audioEngine.wantsPlay()).toBe(true);

    audioEngine.clearWantPlay();
    expect(audioEngine.wantsPlay()).toBe(false);
  });

  it('prevents playWithFade from ramping volume if pauseWithFade supersedes it mid-play', async () => {
    const audio = audioEngine.getElement();
    const pauseSpy = vi.spyOn(audio, 'pause').mockImplementation(() => {});
    let resolvePlay!: () => void;
    vi.spyOn(audio, 'play').mockImplementation(
      () =>
        new Promise<void>((res) => {
          resolvePlay = res;
        }),
    );

    audioEngine.setTargetVolume(1);
    const playPromise = audioEngine.playWithFade(100);
    void audioEngine.pauseWithFade(0);
    resolvePlay();
    await playPromise;

    expect(audioEngine.wantsPlay()).toBe(false);
    pauseSpy.mockRestore();
  });
});
