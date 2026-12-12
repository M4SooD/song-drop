import type { Track } from '@shared/types';

/**
 * iOS-Safe Singleton HTMLAudioElement Engine.
 * NEVER attaches AudioContext.createMediaElementSource() so iOS Safari
 * lock-screen, AirPods, and background playback work without interruption.
 */
class AudioEngine {
  private el: HTMLAudioElement | null = null;
  private rampRaf: number | null = null;
  private targetVolume = 1;

  public getElement(): HTMLAudioElement {
    if (!this.el) {
      this.el = new Audio();
      this.el.preload = 'metadata';
      this.el.crossOrigin = 'anonymous';
    }
    return this.el;
  }

  public resolveStreamUrl(track: Track): string {
    return `/api/stream?msg_id=${encodeURIComponent(String(track.message_id))}`;
  }

  public loadTrack(track: Track, autoPlay = true): void {
    const audio = this.getElement();
    const streamUrl = this.resolveStreamUrl(track);
    const applySource = (url: string) => {
      if (audio.src !== new URL(url, window.location.origin).href) {
        audio.src = url;
        audio.load();
      }
      audio.volume = this.targetVolume;
      this.updateMediaSession(track);
      if (autoPlay) {
        void Promise.resolve(audio.play()).catch(() => {});
      }
    };

    const swReady =
      typeof navigator !== 'undefined' && Boolean(navigator.serviceWorker?.controller);
    if (swReady) {
      void import('@/services/offlineVault')
        .then(({ hasOfflineTrack }) => hasOfflineTrack(track.id))
        .then((offline) => {
          applySource(offline ? `/offline-audio/${encodeURIComponent(track.id)}` : streamUrl);
        })
        .catch(() => applySource(streamUrl));
    } else {
      applySource(streamUrl);
    }
  }

  public setTargetVolume(vol: number): void {
    this.targetVolume = Math.max(0, Math.min(1, vol));
    if (this.el) this.el.volume = this.targetVolume;
  }

  /**
   * Smooth volume micro-ramp (e.g. 120ms pause fade or 3000ms sleep-timer fade)
   * purely via HTMLAudioElement.volume (100% iOS lock-screen safe).
   */
  public rampVolume(to: number, durationMs = 120): Promise<void> {
    const audio = this.getElement();
    if (this.rampRaf !== null) {
      cancelAnimationFrame(this.rampRaf);
      this.rampRaf = null;
    }
    const startVol = audio.volume;
    const clampedTo = Math.max(0, Math.min(1, to));
    if (durationMs <= 0 || Math.abs(startVol - clampedTo) < 0.005) {
      audio.volume = clampedTo;
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      const startTs = performance.now();
      const tick = (now: number) => {
        const progress = Math.min(1, (now - startTs) / durationMs);
        audio.volume = startVol + (clampedTo - startVol) * progress;
        if (progress < 1) {
          this.rampRaf = requestAnimationFrame(tick);
        } else {
          this.rampRaf = null;
          resolve();
        }
      };
      this.rampRaf = requestAnimationFrame(tick);
    });
  }

  public async playWithFade(durationMs = 100): Promise<void> {
    const audio = this.getElement();
    audio.volume = Math.min(audio.volume, 0.15);
    await audio.play();
    await this.rampVolume(this.targetVolume, durationMs);
  }

  public async pauseWithFade(durationMs = 120): Promise<void> {
    const audio = this.getElement();
    if (audio.paused) return;
    await this.rampVolume(0, durationMs);
    audio.pause();
    audio.volume = this.targetVolume;
  }

  public seek(seconds: number): void {
    const audio = this.getElement();
    if (!Number.isFinite(seconds)) return;
    const dur = Number.isFinite(audio.duration) ? audio.duration : seconds;
    audio.currentTime = Math.max(0, Math.min(dur, seconds));
  }

  private updateMediaSession(track: Track): void {
    if (typeof navigator === 'undefined' || !('mediaSession' in navigator)) return;
    try {
      const cover = track.cover_url
        ? `/api/cover?url=${encodeURIComponent(track.cover_url)}`
        : '/assets/icon-512.png?v=5';
      navigator.mediaSession.metadata = new MediaMetadata({
        title: track.title,
        artist: track.artist,
        album: track.album || 'The Song Drop',
        artwork: [{ src: cover, sizes: '512x512', type: 'image/jpeg' }],
      });
    } catch {
      // MediaSession unsupported in this WebView
    }
  }
}

export const audioEngine = new AudioEngine();
