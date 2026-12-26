import type { Track } from '@shared/types';
import { useUiStore } from '@/stores/uiStore';

/**
 * iOS-Safe Singleton HTMLAudioElement Engine.
 * NEVER attaches AudioContext.createMediaElementSource() so iOS Safari
 * lock-screen, AirPods, and background playback work without interruption.
 */
class AudioEngine {
  private el: HTMLAudioElement | null = null;
  private rampTimer: ReturnType<typeof setInterval> | null = null;
  private rampResolve: (() => void) | null = null;
  private rampSeq = 0;
  private targetVolume = 1;
  private loadSeq = 0;
  private activeObjectUrl: string | null = null;
  private offlineIds = new Set<string>();
  private offlineSynced = false;
  private warmedMsgIds = new Set<string>();
  private wantPlay = false;
  private volumeWritable: boolean | null = null;

  public wantsPlay(): boolean {
    return this.wantPlay;
  }

  public clearWantPlay(): void {
    this.wantPlay = false;
  }

  /**
   * Synchronously prime the HTMLAudioElement inside a user click/tap gesture
   * before any async import/fetch so mobile Safari/Chrome never rejects play() with NotAllowedError.
   */
  public unlockGesture(): void {
    const audio = this.getElement();
    if (audio.paused && !audio.src) {
      try {
        audio.load();
      } catch {
        // Ignore in JSDOM
      }
    }
  }

  /**
   * Silently pre-warm Cloudflare KV + first 512 KB Edge Cache chunk for a track
   * (zero audio bandwidth to client — returns tiny JSON while Edge caches in waitUntil).
   */
  public warmStream(track: Track | null | undefined): void {
    if (!track || typeof fetch === 'undefined') return;
    if (this.offlineIds.has(track.id)) return;
    const msgId = String(track.message_id);
    if (this.warmedMsgIds.has(msgId)) return;
    this.warmedMsgIds.add(msgId);
    void fetch(`/api/stream?msg_id=${encodeURIComponent(msgId)}&warm=1`, {
      priority: 'low',
    } as RequestInit).catch(() => {
      this.warmedMsgIds.delete(msgId);
    });
  }

  /**
   * Warm in-memory offline track index once in the background so loadTrack() stays
   * 100% synchronous (0ms) for streamed tracks, preserving iOS/Android user-gesture autoplay.
   */
  public syncOfflineIds(): void {
    if (this.offlineSynced || typeof indexedDB === 'undefined') return;
    this.offlineSynced = true;
    void import('@/services/offlineVault')
      .then(({ listOfflineTrackIds }) => listOfflineTrackIds())
      .then((ids) => {
        this.offlineIds = new Set(ids);
      })
      .catch(() => {
        this.offlineSynced = false;
      });
  }

  public markOfflineTrack(trackId: string, saved: boolean): void {
    if (saved) this.offlineIds.add(trackId);
    else this.offlineIds.delete(trackId);
  }

  private cancelRamp(): void {
    if (this.rampTimer !== null) {
      clearInterval(this.rampTimer);
      this.rampTimer = null;
    }
    if (this.rampResolve) {
      const done = this.rampResolve;
      this.rampResolve = null;
      done();
    }
  }

  public getElement(): HTMLAudioElement {
    if (!this.el) {
      this.el = new Audio();
      this.el.preload = 'auto';
      this.el.crossOrigin = 'anonymous';
    }
    return this.el;
  }

  public resolveStreamUrl(track: Track): string {
    return `/api/stream?msg_id=${encodeURIComponent(String(track.message_id))}`;
  }

  public loadTrack(track: Track, autoPlay = true): void {
    const audio = this.getElement();
    const seq = ++this.loadSeq;
    this.wantPlay = autoPlay;
    // Cancel & resolve any in-flight pause/sleep fade so it cannot pause the newly loaded track
    this.rampSeq++;
    this.cancelRamp();
    const streamUrl = this.resolveStreamUrl(track);
    const applySource = (url: string, isObjectUrl = false) => {
      if (seq !== this.loadSeq) {
        if (isObjectUrl) URL.revokeObjectURL(url);
        return;
      }
      if (this.activeObjectUrl && this.activeObjectUrl !== url) {
        URL.revokeObjectURL(this.activeObjectUrl);
        this.activeObjectUrl = null;
      }
      if (isObjectUrl) this.activeObjectUrl = url;
      const targetHref = isObjectUrl ? url : new URL(url, window.location.origin).href;
      if (audio.src !== targetHref) {
        audio.src = url;
      } else {
        audio.currentTime = 0;
      }
      audio.volume = this.targetVolume;
      const isBlindMasked = useUiStore.getState().blindMaskedTrackId === track.id;
      this.updateMediaSession(track, isBlindMasked);
      if (autoPlay) {
        const playPromise = Promise.resolve(audio.play());
        playPromise.catch((err: unknown) => {
          if (seq !== this.loadSeq || !this.wantPlay) return;
          const name = err instanceof Error ? err.name : '';
          if (name === 'NotAllowedError') {
            this.wantPlay = false;
          }
          // Transient AbortError during src swap / cold stream is auto-resumed by audioBridge's canplay listener
        });
      }
    };

    // Synchronous 0ms fast-path for non-offline tracks (preserves mobile user-gesture autoplay!)
    const isOfflineMode = typeof navigator !== 'undefined' && navigator.onLine === false;
    if (isOfflineMode && !this.offlineIds.has(track.id)) {
      this.wantPlay = false;
      useUiStore.getState().showToast('Not saved in Offline Vault');
      return;
    }
    if (!this.offlineIds.has(track.id)) {
      this.syncOfflineIds();
      applySource(streamUrl);
      return;
    }

    const swReady =
      typeof navigator !== 'undefined' && Boolean(navigator.serviceWorker?.controller);
    if (swReady) {
      applySource(`/offline-audio/${encodeURIComponent(track.id)}`);
    } else if (typeof indexedDB !== 'undefined') {
      void import('@/services/offlineVault')
        .then(({ getOfflineTrackBlob }) => getOfflineTrackBlob(track.id))
        .then((blob) => {
          if (blob) {
            applySource(URL.createObjectURL(blob), true);
          } else {
            this.offlineIds.delete(track.id);
            applySource(streamUrl);
          }
        })
        .catch(() => applySource(streamUrl));
    } else {
      applySource(streamUrl);
    }
  }

  public setTargetVolume(vol: number): void {
    this.rampSeq++;
    this.cancelRamp();
    this.targetVolume = Math.max(0, Math.min(1, vol));
    if (this.el) this.el.volume = this.targetVolume;
  }

  private isVolumeWritable(audio: HTMLAudioElement): boolean {
    if (this.volumeWritable !== null) return this.volumeWritable;
    try {
      const prev = audio.volume;
      const probe = prev > 0.5 ? 0.5 : 0.75;
      audio.volume = probe;
      const writable = Math.abs(audio.volume - probe) < 0.01;
      audio.volume = prev;
      this.volumeWritable = writable;
      return writable;
    } catch {
      this.volumeWritable = false;
      return false;
    }
  }

  /**
   * Smooth perceptual equal-power / quadratic volume micro-ramp (e.g. 120ms pause fade
   * or 3000ms sleep-timer fade) purely via HTMLAudioElement.volume (100% iOS lock-screen safe).
   * Skips no-op fade timers on iOS Safari where HTMLAudioElement.volume is read-only.
   */
  public rampVolume(to: number, durationMs = 120): Promise<void> {
    const audio = this.getElement();
    this.cancelRamp();
    if (!this.isVolumeWritable(audio)) {
      return Promise.resolve();
    }
    const startVol = audio.volume;
    const clampedTo = Math.max(0, Math.min(1, to));
    const isHidden = typeof document !== 'undefined' && document.hidden;
    if (isHidden || durationMs <= 0 || Math.abs(startVol - clampedTo) < 0.005) {
      audio.volume = clampedTo;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      this.rampResolve = resolve;
      const startTs = performance.now();
      this.rampTimer = setInterval(() => {
        const progress = Math.min(1, (performance.now() - startTs) / durationMs);
        // Quadratic perceptual curve: gentle swell on fade-in, silky tail on fade-out
        const shaped =
          clampedTo < startVol ? 1 - (1 - progress) * (1 - progress) : progress * progress;
        audio.volume = startVol + (clampedTo - startVol) * shaped;
        if (progress >= 1) {
          this.cancelRamp();
        }
      }, 16);
    });
  }

  public async playWithFade(durationMs = 100): Promise<void> {
    const audio = this.getElement();
    this.wantPlay = true;
    const seq = ++this.rampSeq;
    if (this.isVolumeWritable(audio)) {
      audio.volume = Math.min(audio.volume, 0.15);
    }
    try {
      await audio.play();
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      this.wantPlay = false;
      audio.volume = this.targetVolume;
      throw err;
    }
    if (seq !== this.rampSeq || !this.wantPlay) return;
    await this.rampVolume(this.targetVolume, durationMs);
  }

  public async pauseWithFade(durationMs = 120): Promise<void> {
    const audio = this.getElement();
    this.wantPlay = false;
    if (audio.paused) return;
    const seq = ++this.rampSeq;
    await this.rampVolume(0, durationMs);
    // Abort pause if a new track was loaded or another fade superseded us mid-ramp
    if (seq !== this.rampSeq) return;
    audio.pause();
    audio.volume = this.targetVolume;
  }

  public seek(seconds: number): void {
    const audio = this.getElement();
    if (!Number.isFinite(seconds)) return;
    const dur = Number.isFinite(audio.duration) ? audio.duration : seconds;
    audio.currentTime = Math.max(0, Math.min(dur, seconds));
  }

  public updateMediaSession(track: Track, masked = false): void {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    try {
      if (masked) {
        navigator.mediaSession.metadata = new MediaMetadata({
          title: 'Blind Listen',
          artist: 'Unmarked Pressing',
          album: 'The Song Drop',
          artwork: [{ src: '/assets/icon-512.png?v=6', sizes: '512x512', type: 'image/png' }],
        });
        return;
      }
      const cover = track.cover_url
        ? `/api/cover?url=${encodeURIComponent(track.cover_url)}`
        : '/assets/icon-512.png?v=6';
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.artist.replace(/;/g, ', '),
        album: track.album || 'The Song Drop',
        artwork: [{ src: cover, sizes: '512x512', type: 'image/jpeg' }],
      });
    } catch {
      // MediaSession unsupported in this WebView
    }
  }
}

export const audioEngine = new AudioEngine();
