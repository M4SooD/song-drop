import * as Dialog from '@radix-ui/react-dialog';
import { Maximize2, Pause, Play, Settings2, Shuffle, SkipBack, SkipForward, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { useCatalog } from '@/hooks/useCatalog';
import { audioEngine } from '@/services/audioEngine';
import { triggerHaptic } from '@/services/telegram';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';
import { formatDuration } from '@/workers/catalogEngine';

interface YTPlayerInstance {
  playVideo: () => void;
  pauseVideo: () => void;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  loadVideoById: (videoId: string) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  getPlayerState: () => number;
  getAvailableQualityLevels?: () => string[];
  getPlaybackQuality?: () => string;
  setPlaybackQuality?: (q: string) => void;
  setPlaybackQualityRange?: (min: string, max?: string) => void;
  getIframe?: () => HTMLIFrameElement;
  destroy: () => void;
}

interface YTNamespace {
  Player: new (
    el: HTMLElement | string,
    opts: {
      width?: string | number;
      height?: string | number;
      videoId: string;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: (e: { target: YTPlayerInstance }) => void;
        onStateChange?: (e: { data: number; target: YTPlayerInstance }) => void;
      };
    },
  ) => YTPlayerInstance;
  PlayerState?: { ENDED: number; PLAYING: number; PAUSED: number; BUFFERING: number };
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

const QUALITY_LABELS: Record<string, string> = {
  auto: 'Auto',
  highres: '4K',
  hd2160: '2160p',
  hd1440: '1440p',
  hd1080: '1080p',
  hd720: '720p',
  large: '480p',
  medium: '360p',
  small: '240p',
};

const DEFAULT_QUALITIES = ['auto', 'hd1080', 'hd720', 'large', 'medium'];

let ytApiPromise: Promise<YTNamespace> | null = null;

function loadYouTubeIframeApi(): Promise<YTNamespace> {
  if (typeof window === 'undefined') return Promise.reject(new Error('No window'));
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (ytApiPromise) return ytApiPromise;

  ytApiPromise = new Promise<YTNamespace>((resolve, reject) => {
    const prevReady = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prevReady?.();
      if (window.YT?.Player) resolve(window.YT);
      else reject(new Error('YT API failed to initialize'));
    };
    const existing = document.querySelector('script[src*="youtube.com/iframe_api"]');
    if (!existing) {
      const s = document.createElement('script');
      s.src = 'https://www.youtube.com/iframe_api';
      s.async = true;
      s.onerror = () => {
        ytApiPromise = null;
        reject(new Error('Failed to load YouTube API'));
      };
      document.head.appendChild(s);
    }
  });
  return ytApiPromise;
}

/**
 * In-App Obsidian Cinema Screening Room Modal.
 * Guardrails:
 * - Uncropped native 16:9 YouTube IFrame (zero transform: scale on video or ancestors)
 * - Zero YouTube channel names, zero External button
 * - Custom Obsidian controls (`controls: 0`), quality selector, shuffle toggle, clickable genre filter, auto-advance
 */
export function CinemaModal() {
  const navigate = useNavigate();
  const { catalog } = useCatalog();
  const cinema = useUiStore((s) => s.cinema);
  const closeCinema = useUiStore((s) => s.closeCinema);
  const stepCinema = useUiStore((s) => s.stepCinema);
  const toggleCinemaShuffle = useUiStore((s) => s.toggleCinemaShuffle);
  const filterCinemaByGenre = useUiStore((s) => s.filterCinemaByGenre);
  const showToast = useUiStore((s) => s.showToast);
  const setPlaybackFlags = usePlayerStore((s) => s.setPlaybackFlags);

  const current = cinema.items[cinema.index] ?? null;
  const total = cinema.items.length;
  const hasMultiple = total > 1;

  // Audio-Vault Bridge: match the screening's artist to our 8,942-track catalog
  const matchedArtist = useMemo(() => {
    if (!current?.t || !catalog?.all_artists?.length) return null;
    const prefix = (current.t.split(/\s[-–:|]\s/)[0] ?? '').trim().toLowerCase();
    if (!prefix || prefix.length < 2) return null;
    const exact = catalog.all_artists.find((a) => a.name.toLowerCase() === prefix);
    return exact?.name ?? null;
  }, [current?.t, catalog?.all_artists]);

  const stageRef = useRef<HTMLDivElement | null>(null);
  const mountRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YTPlayerInstance | null>(null);
  const loadedVideoIdRef = useRef<string | null>(null);

  const [playerReady, setPlayerReady] = useState(false);
  const [isPlaying, setIsPlaying] = useState(true);
  const [curTime, setCurTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [qualities, setQualities] = useState<string[]>(DEFAULT_QUALITIES);
  const [selectedQuality, setSelectedQuality] = useState<string>('auto');
  const [qualityOpen, setQualityOpen] = useState(false);
  const [apiFallback, setApiFallback] = useState(false);

  // Bulletproof audio mutual exclusion: pause playing OR buffering audio when Screening Room opens
  useEffect(() => {
    if (!cinema.open) return;
    const st = usePlayerStore.getState();
    if (st.isPlaying || st.isBuffering || audioEngine.wantsPlay()) {
      setPlaybackFlags({ isPlaying: false, isBuffering: false });
      void audioEngine.pauseWithFade(120);
    }
  }, [cinema.open, setPlaybackFlags]);

  // Initialize YT.Player once when modal opens, and reuse it seamlessly across video changes
  useEffect(() => {
    if (!cinema.open || !current?.id) return;
    let cancelled = false;
    setQualityOpen(false);
    setCurTime(0);

    if (playerRef.current && loadedVideoIdRef.current !== current.id) {
      loadedVideoIdRef.current = current.id;
      setPlayerReady(false);
      setIsPlaying(true);
      try {
        playerRef.current.loadVideoById(current.id);
        setPlayerReady(true);
      } catch {
        // Recreate below if player was detached
      }
      return;
    }

    if (playerRef.current) return;

    setPlayerReady(false);
    setApiFallback(false);

    void loadYouTubeIframeApi()
      .then((YT) => {
        if (cancelled || !mountRef.current) return;
        mountRef.current.innerHTML = '';
        const hostDiv = document.createElement('div');
        hostDiv.style.width = '100%';
        hostDiv.style.height = '100%';
        mountRef.current.appendChild(hostDiv);

        loadedVideoIdRef.current = current.id;
        const player = new YT.Player(hostDiv, {
          width: '100%',
          height: '100%',
          videoId: current.id,
          playerVars: {
            autoplay: 1,
            controls: 0,
            rel: 0,
            iv_load_policy: 3,
            playsinline: 1,
            fs: 0,
            disablekb: 1,
            origin: window.location.origin,
          },
          events: {
            onReady: (e) => {
              if (cancelled) return;
              const iframe = e.target.getIframe?.();
              if (iframe) {
                iframe.setAttribute('referrerpolicy', 'strict-origin-when-cross-origin');
                iframe.style.width = '100%';
                iframe.style.height = '100%';
                iframe.style.display = 'block';
              }
              setPlayerReady(true);
              const d = e.target.getDuration?.() || 0;
              if (d > 0) setDuration(d);
              const avail = e.target.getAvailableQualityLevels?.() ?? [];
              if (avail.length > 0) {
                const filtered = [
                  'auto',
                  ...avail.filter((q) => q !== 'auto' && QUALITY_LABELS[q]),
                ];
                setQualities(filtered);
              }
              e.target.playVideo();
            },
            onStateChange: (e) => {
              if (cancelled) return;
              const st = e.data;
              if (st === 1) {
                setIsPlaying(true);
                setPlayerReady(true);
                const d = e.target.getDuration?.() || 0;
                if (d > 0) setDuration(d);
                const avail = e.target.getAvailableQualityLevels?.() ?? [];
                if (avail.length > 0) {
                  setQualities(['auto', ...avail.filter((q) => q !== 'auto' && QUALITY_LABELS[q])]);
                }
              } else if (st === 2) {
                setIsPlaying(false);
              } else if (st === 0) {
                // Auto-advance seamlessly to the next screening!
                useUiStore.getState().stepCinema(1);
              }
            },
          },
        });
        playerRef.current = player;
      })
      .catch(() => {
        if (!cancelled) {
          setApiFallback(true);
          setPlayerReady(true);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [cinema.open, current?.id]);

  // Destroy YT.Player cleanly when modal closes
  useEffect(() => {
    if (!cinema.open && playerRef.current) {
      try {
        playerRef.current.destroy();
      } catch {
        // Ignore teardown error
      }
      playerRef.current = null;
      loadedVideoIdRef.current = null;
    }
  }, [cinema.open]);

  // Poll video playback progress at 4Hz while open & playing
  useEffect(() => {
    if (!cinema.open || !playerReady || apiFallback) return;
    const id = setInterval(() => {
      const p = playerRef.current;
      if (!p) return;
      try {
        const t = p.getCurrentTime?.() || 0;
        const d = p.getDuration?.() || 0;
        if (Number.isFinite(t)) setCurTime(t);
        if (Number.isFinite(d) && d > 0) setDuration(d);
      } catch {
        // Ignore while transitioning videos
      }
    }, 250);
    return () => clearInterval(id);
  }, [cinema.open, playerReady, apiFallback]);

  // Keyboard shortcuts inside Screening Room
  useEffect(() => {
    if (!cinema.open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === ' ' && playerRef.current) {
        e.preventDefault();
        if (isPlaying) playerRef.current.pauseVideo();
        else playerRef.current.playVideo();
      } else if (e.key === 'ArrowRight' && hasMultiple) {
        e.preventDefault();
        triggerHaptic('light');
        stepCinema(1);
      } else if (e.key === 'ArrowLeft' && hasMultiple) {
        e.preventDefault();
        triggerHaptic('light');
        stepCinema(-1);
      } else if ((e.key === 's' || e.key === 'S') && hasMultiple) {
        e.preventDefault();
        triggerHaptic('selection');
        toggleCinemaShuffle();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cinema.open, hasMultiple, isPlaying, stepCinema, toggleCinemaShuffle]);

  if (!cinema.open || !current) return null;

  const posterUrl = `https://i.ytimg.com/vi/${encodeURIComponent(current.id)}/mqdefault.jpg`;
  const originParam =
    typeof window !== 'undefined' ? `&origin=${encodeURIComponent(window.location.origin)}` : '';
  const fallbackEmbedUrl = `https://www.youtube.com/embed/${encodeURIComponent(current.id)}?autoplay=1&controls=0&rel=0&playsinline=1${originParam}`;
  const idxLabel = `${String(cinema.index + 1).padStart(2, '0')} / ${total}`;
  const progressRatio = duration > 0 ? Math.max(0, Math.min(1, curTime / duration)) : 0;

  const handleTogglePlay = () => {
    const p = playerRef.current;
    if (!p) return;
    triggerHaptic('light');
    if (isPlaying) {
      p.pauseVideo();
      setIsPlaying(false);
    } else {
      p.playVideo();
      setIsPlaying(true);
    }
  };

  const handleSelectQuality = (q: string) => {
    setSelectedQuality(q);
    setQualityOpen(false);
    triggerHaptic('selection');
    const p = playerRef.current;
    if (!p) return;
    try {
      if (q === 'auto') {
        p.setPlaybackQualityRange?.('small', 'highres');
      } else {
        p.setPlaybackQualityRange?.(q, q);
        p.setPlaybackQuality?.(q);
      }
      showToast(`Video quality: ${QUALITY_LABELS[q] ?? q}`);
    } catch {
      // Ignore unsupported quality
    }
  };

  const handleFullscreen = () => {
    const el = stageRef.current;
    if (!el) return;
    triggerHaptic('light');
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    } else {
      void el.requestFullscreen?.().catch(() => {});
    }
  };

  return (
    <Dialog.Root
      open={cinema.open}
      onOpenChange={(open) => {
        if (!open) closeCinema();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[90] bg-black/90 backdrop-blur-lg" />
        {/* Non-scaled flex wrapper so YouTube iframe ALWAYS measures exact 100% mobile width (zero tiny-box bug!) */}
        <div className="fixed inset-0 z-[95] flex items-center justify-center p-2.5 sm:p-4 pointer-events-none">
          <Dialog.Content className="pointer-events-auto relative w-full max-w-3xl overflow-visible rounded-[24px] border border-white/12 bg-obsidian-950 text-ivory-bright shadow-[0_32px_90px_rgba(0,0,0,0.92)] focus:outline-none">
            {/* Header */}
            <div className="flex items-center justify-between gap-3 border-b border-white/[0.08] px-4 py-3 sm:px-5">
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-[10px] font-mono font-bold uppercase tracking-[0.18em] text-amber-gold">
                  <span className="h-1.5 w-1.5 rounded-full bg-amber-gold animate-pulse" />
                  <span>
                    SCREENING ROOM · {cinema.category === 'videos' ? 'MUSIC VIDEO' : 'LIVE SESSION'}
                  </span>
                </div>
                <Dialog.Title
                  dir="auto"
                  className="text-sm sm:text-base font-extrabold text-ivory-bright truncate mt-0.5"
                >
                  {current.t}
                </Dialog.Title>
                <Dialog.Description className="sr-only">
                  In-app 16:9 Obsidian Cinema player for {current.t}.
                </Dialog.Description>
              </div>
              <Dialog.Close
                aria-label="Close video player"
                className="inline-flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/[0.05] text-slate-300 hover:bg-white/15 hover:text-white transition-colors cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </Dialog.Close>
            </div>

            {/* Native Uncropped 16:9 Video Stage (absolute inset-0 ensures 100% size on iOS/Android) */}
            <div ref={stageRef} className="relative w-full aspect-video bg-black overflow-hidden">
              {!playerReady && (
                <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-obsidian-950">
                  <img
                    src={posterUrl}
                    alt=""
                    className="h-full w-full object-cover opacity-35 blur-xs"
                  />
                  <div className="absolute h-10 w-10 rounded-full border-2 border-amber-gold/30 border-t-amber-gold animate-spin" />
                </div>
              )}

              {apiFallback ? (
                <iframe
                  key={current.id}
                  src={fallbackEmbedUrl}
                  title={current.t}
                  referrerPolicy="strict-origin-when-cross-origin"
                  allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
                  allowFullScreen
                  className="absolute inset-0 h-full w-full border-0"
                />
              ) : (
                <div ref={mountRef} className="absolute inset-0 h-full w-full" />
              )}
            </div>

            {/* Custom Amber Gold Video Scrubber */}
            {!apiFallback && (
              <div
                role="slider"
                tabIndex={0}
                aria-label="Seek video position"
                aria-valuemin={0}
                aria-valuemax={Math.round(duration || 0)}
                aria-valuenow={Math.round(curTime || 0)}
                onClick={(e) => {
                  if (!duration || !playerRef.current) return;
                  const rect = e.currentTarget.getBoundingClientRect();
                  const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
                  const targetSec = ratio * duration;
                  setCurTime(targetSec);
                  playerRef.current.seekTo(targetSec, true);
                }}
                onKeyDown={(e) => {
                  if (!duration || !playerRef.current) return;
                  if (e.key === 'ArrowRight') {
                    const t = Math.min(duration, curTime + 5);
                    setCurTime(t);
                    playerRef.current.seekTo(t, true);
                  } else if (e.key === 'ArrowLeft') {
                    const t = Math.max(0, curTime - 5);
                    setCurTime(t);
                    playerRef.current.seekTo(t, true);
                  }
                }}
                className="relative h-1.5 w-full bg-white/10 cursor-pointer before:content-[''] before:absolute before:-inset-y-2 before:inset-x-0"
              >
                <div
                  className="h-full w-full origin-left bg-gradient-to-r from-amber-gold to-amber-soft transition-transform duration-200 will-change-transform"
                  style={{ transform: `scaleX(${progressRatio})` }}
                />
              </div>
            )}

            {/* Boutique Obsidian Cinema Control Bar */}
            <div className="flex items-center justify-between gap-2 border-t border-white/[0.08] px-3.5 py-2.5 sm:px-5">
              {/* Left: Prev, Play/Pause, Next, Shuffle Toggle, Time */}
              <div className="flex items-center gap-1 sm:gap-1.5 min-w-0">
                <button
                  type="button"
                  disabled={!hasMultiple}
                  onClick={() => {
                    triggerHaptic('light');
                    stepCinema(-1);
                  }}
                  aria-label="Previous screening"
                  className="inline-flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-full border border-white/10 bg-white/[0.05] text-slate-200 hover:bg-white/15 hover:text-white disabled:opacity-40 cursor-pointer"
                >
                  <SkipBack className="h-3.5 w-3.5" aria-hidden="true" />
                </button>

                {!apiFallback && (
                  <button
                    type="button"
                    onClick={handleTogglePlay}
                    aria-label={isPlaying ? 'Pause video' : 'Play video'}
                    className="inline-flex h-9 w-9 sm:h-10 sm:w-10 items-center justify-center rounded-full bg-matte-ivory text-obsidian-950 hover:bg-white active:scale-95 transition-all cursor-pointer"
                  >
                    {isPlaying ? (
                      <Pause className="h-4 w-4 fill-current" aria-hidden="true" />
                    ) : (
                      <Play className="h-4 w-4 fill-current ml-0.5" aria-hidden="true" />
                    )}
                  </button>
                )}

                <button
                  type="button"
                  disabled={!hasMultiple}
                  onClick={() => {
                    triggerHaptic('light');
                    stepCinema(1);
                  }}
                  aria-label="Next screening"
                  className="inline-flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-full border border-white/10 bg-white/[0.05] text-slate-200 hover:bg-white/15 hover:text-white disabled:opacity-40 cursor-pointer"
                >
                  <SkipForward className="h-3.5 w-3.5" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  disabled={!hasMultiple}
                  aria-pressed={cinema.shuffled}
                  onClick={() => {
                    triggerHaptic('selection');
                    const willEnable = !cinema.shuffled;
                    toggleCinemaShuffle();
                    showToast(willEnable ? 'Screening Shuffle On' : 'Screening Shuffle Off');
                  }}
                  aria-label={cinema.shuffled ? 'Disable shuffle' : 'Enable shuffle'}
                  title="Shuffle Mode (S)"
                  className={`inline-flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-full border transition-colors disabled:opacity-40 cursor-pointer ${
                    cinema.shuffled
                      ? 'border-amber-gold/55 bg-amber-gold/18 text-amber-gold'
                      : 'border-white/10 bg-white/[0.05] text-slate-300 hover:bg-white/15 hover:text-white'
                  }`}
                >
                  <Shuffle className="h-3.5 w-3.5" aria-hidden="true" />
                </button>

                <span className="hidden sm:inline ml-1 font-mono text-[11px] tabular-nums text-slate-400">
                  {duration > 0
                    ? `${formatDuration(curTime)} / ${formatDuration(duration)}`
                    : current.d || ''}
                </span>
              </div>

              {/* Right: Spin Artist Bridge, Clickable Genre Pill, Quality Selector, Fullscreen & Reel Counter */}
              <div className="flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
                {matchedArtist && (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      closeCinema();
                      navigate(`/artist/${encodeURIComponent(matchedArtist)}`);
                    }}
                    title={`Explore ${matchedArtist} in Vault`}
                    className="hidden sm:inline-flex items-center gap-1 rounded-full border border-white/12 bg-white/[0.05] px-2.5 py-1 text-[10px] font-bold text-ivory-bright hover:border-amber-gold/45 hover:text-amber-gold transition-colors cursor-pointer max-w-[130px] truncate"
                  >
                    <span className="truncate">{matchedArtist}</span>
                    <span aria-hidden="true">↗</span>
                  </button>
                )}

                {current.g && (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('selection');
                      const isRemoving = cinema.activeGenre === current.g;
                      filterCinemaByGenre(current.g ?? null);
                      showToast(
                        isRemoving
                          ? 'Showing all screening genres'
                          : `Filtered screenings: ${current.g}`,
                      );
                    }}
                    aria-pressed={cinema.activeGenre === current.g}
                    title={
                      cinema.activeGenre === current.g
                        ? 'Show all genres'
                        : `Filter by ${current.g}`
                    }
                    className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[10px] font-bold transition-colors cursor-pointer max-w-[110px] sm:max-w-none truncate ${
                      cinema.activeGenre === current.g
                        ? 'border-amber-gold/55 bg-amber-gold/20 text-amber-gold'
                        : 'border-white/12 bg-white/[0.05] text-amber-soft/90 hover:border-amber-gold/40 hover:text-amber-gold'
                    }`}
                  >
                    <span className="truncate">{current.g}</span>
                  </button>
                )}

                {!apiFallback && (
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic('light');
                        setQualityOpen((o) => !o);
                      }}
                      aria-label="Video quality"
                      aria-expanded={qualityOpen}
                      className="inline-flex h-8 items-center gap-1 rounded-full border border-white/10 bg-white/[0.05] px-2.5 text-[10.5px] font-mono font-bold text-slate-200 hover:bg-white/15 hover:text-white transition-colors cursor-pointer"
                    >
                      <Settings2 className="h-3 w-3 text-amber-soft" aria-hidden="true" />
                      <span>{QUALITY_LABELS[selectedQuality] ?? selectedQuality}</span>
                    </button>

                    {qualityOpen && (
                      <div
                        role="menu"
                        className="absolute right-0 bottom-10 z-30 min-w-[104px] rounded-2xl border border-white/14 bg-obsidian-900/98 p-1.5 shadow-2xl backdrop-blur-xl space-y-0.5"
                      >
                        {qualities.map((q) => {
                          const active = selectedQuality === q;
                          return (
                            <button
                              key={q}
                              type="button"
                              role="menuitemradio"
                              aria-checked={active}
                              onClick={() => handleSelectQuality(q)}
                              className={`flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-[11px] font-mono font-bold transition-colors cursor-pointer ${
                                active
                                  ? 'bg-amber-gold/20 text-amber-gold'
                                  : 'text-slate-300 hover:bg-white/10 hover:text-white'
                              }`}
                            >
                              <span>{QUALITY_LABELS[q] ?? q}</span>
                              {active && (
                                <span className="h-1.5 w-1.5 rounded-full bg-amber-gold" />
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </div>
                )}

                <button
                  type="button"
                  onClick={handleFullscreen}
                  aria-label="Fullscreen video"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/10 bg-white/[0.05] text-slate-300 hover:bg-white/15 hover:text-white transition-colors cursor-pointer"
                >
                  <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                </button>

                <span className="hidden sm:inline font-mono text-[10.5px] font-bold tabular-nums tracking-wider text-slate-400">
                  {idxLabel}
                </span>
              </div>
            </div>
          </Dialog.Content>
        </div>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
