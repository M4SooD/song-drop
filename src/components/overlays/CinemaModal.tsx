import * as Dialog from '@radix-ui/react-dialog';
import {
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  mute: () => void;
  unMute: () => void;
  isMuted: () => boolean;
  seekTo: (seconds: number, allowSeekAhead: boolean) => void;
  loadVideoById: (videoId: string) => void;
  getCurrentTime: () => number;
  getDuration: () => number;
  getIframe?: () => HTMLIFrameElement;
  unloadModule?: (moduleName: string) => void;
  destroy: () => void;
}

interface YTNamespace {
  Player: new (
    el: HTMLElement | string,
    opts: {
      width?: number;
      height?: number;
      videoId: string;
      playerVars?: Record<string, string | number>;
      events?: {
        onReady?: (e: { target: YTPlayerInstance }) => void;
        onStateChange?: (e: { data: number; target: YTPlayerInstance }) => void;
      };
    },
  ) => YTPlayerInstance;
}

declare global {
  interface Window {
    YT?: YTNamespace;
    onYouTubeIframeAPIReady?: () => void;
  }
}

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
 * - Uncropped native 16:9 YouTube IFrame (zero transform: scale)
 * - Obsidian Pause Curtain cleanly hides YouTube's paused "More Videos / Share / Channel" overlay
 * - Transient 1.8s Obsidian Chrome Veil on video start/switch
 * - Fullscreen wraps the entire cinema box (with iOS Theater Fullscreen fallback) so Prev/Next/Seek work in Fullscreen!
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

  const matchedArtist = useMemo(() => {
    if (!current?.t || !catalog?.all_artists?.length) return null;
    const prefix = (current.t.split(/\s[-–:|]\s/)[0] ?? '').trim().toLowerCase();
    if (!prefix || prefix.length < 2) return null;
    const exact = catalog.all_artists.find((a) => a.name.toLowerCase() === prefix);
    return exact?.name ?? null;
  }, [current?.t, catalog?.all_artists]);

  const modalBoxRef = useRef<HTMLDivElement | null>(null);
  const stageRef = useRef<HTMLDivElement | null>(null);
  const mountRef = useRef<HTMLDivElement | null>(null);
  const playerRef = useRef<YTPlayerInstance | null>(null);
  const loadedVideoIdRef = useRef<string | null>(null);
  const fsIdleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [playerReady, setPlayerReady] = useState(false);
  const [isPlaying, setIsPlaying] = useState(true);
  const [isMuted, setIsMuted] = useState(false);
  const [curTime, setCurTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [apiFallback, setApiFallback] = useState(false);
  const [startVeil, setStartVeil] = useState(true);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [isTheaterFs, setIsTheaterFs] = useState(false);
  const [fsControlsVisible, setFsControlsVisible] = useState(true);

  const inAnyFullscreen = isFullscreen || isTheaterFs;

  const bumpFsControls = useCallback(() => {
    setFsControlsVisible(true);
    if (fsIdleTimerRef.current) clearTimeout(fsIdleTimerRef.current);
    fsIdleTimerRef.current = setTimeout(() => {
      setFsControlsVisible(false);
    }, 2800);
  }, []);

  // Track native Fullscreen API changes
  useEffect(() => {
    const onFsChange = () => {
      const active = Boolean(document.fullscreenElement);
      setIsFullscreen(active);
      if (active) bumpFsControls();
      else setFsControlsVisible(true);
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => {
      document.removeEventListener('fullscreenchange', onFsChange);
      if (fsIdleTimerRef.current) clearTimeout(fsIdleTimerRef.current);
    };
  }, [bumpFsControls]);

  // Transient 1.8s top/bottom Obsidian Chrome Veil on every video load/switch
  useEffect(() => {
    if (!cinema.open || !current?.id) return;
    setStartVeil(true);
    const t = setTimeout(() => setStartVeil(false), 1850);
    return () => clearTimeout(t);
  }, [cinema.open, current?.id]);

  // Bulletproof audio mutual exclusion
  useEffect(() => {
    if (!cinema.open) return;
    const st = usePlayerStore.getState();
    if (st.isPlaying || st.isBuffering || audioEngine.wantsPlay()) {
      setPlaybackFlags({ isPlaying: false, isBuffering: false });
      void audioEngine.pauseWithFade(120);
    }
  }, [cinema.open, setPlaybackFlags]);

  // Initialize YT.Player with exact measured CSS pixel dimensions
  useEffect(() => {
    if (!cinema.open || !current?.id) return;
    let cancelled = false;
    setCurTime(0);

    if (playerRef.current && loadedVideoIdRef.current !== current.id) {
      loadedVideoIdRef.current = current.id;
      setPlayerReady(false);
      setIsPlaying(true);
      try {
        playerRef.current.loadVideoById(current.id);
        setPlayerReady(true);
      } catch {
        // Recreate below if detached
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
        mountRef.current.appendChild(hostDiv);

        const rect = stageRef.current?.getBoundingClientRect();
        const pxW = Math.max(320, Math.round(rect?.width || 640));
        const pxH = Math.max(180, Math.round(rect?.height || Math.round((pxW * 9) / 16)));

        loadedVideoIdRef.current = current.id;
        const player = new YT.Player(hostDiv, {
          width: pxW,
          height: pxH,
          videoId: current.id,
          playerVars: {
            autoplay: 1,
            controls: 0,
            rel: 0,
            iv_load_policy: 3,
            cc_load_policy: 0,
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
              }
              try {
                e.target.unloadModule?.('captions');
                e.target.unloadModule?.('cc');
              } catch {
                // Ignore
              }
              setPlayerReady(true);
              const d = e.target.getDuration?.() || 0;
              if (d > 0) setDuration(d);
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
              } else if (st === 2) {
                setIsPlaying(false);
                setFsControlsVisible(true);
              } else if (st === 0) {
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

  // Destroy YT.Player & exit fullscreen cleanly when modal closes
  useEffect(() => {
    if (!cinema.open) {
      setIsTheaterFs(false);
      if (document.fullscreenElement) {
        void document.exitFullscreen().catch(() => {});
      }
      if (playerRef.current) {
        try {
          playerRef.current.destroy();
        } catch {
          // Ignore teardown error
        }
        playerRef.current = null;
        loadedVideoIdRef.current = null;
      }
    }
  }, [cinema.open]);

  // Poll video playback progress at 4Hz while open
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
    if (inAnyFullscreen) bumpFsControls();
    if (isPlaying) {
      p.pauseVideo();
      setIsPlaying(false);
    } else {
      p.playVideo();
      setIsPlaying(true);
    }
  };

  const handleToggleMute = () => {
    const p = playerRef.current;
    if (!p) return;
    triggerHaptic('light');
    if (p.isMuted?.()) {
      p.unMute();
      setIsMuted(false);
    } else {
      p.mute();
      setIsMuted(true);
    }
  };

  const handleFullscreen = () => {
    const box = modalBoxRef.current;
    triggerHaptic('light');
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
      return;
    }
    if (isTheaterFs) {
      setIsTheaterFs(false);
      return;
    }
    const isMobileViewport = typeof window !== 'undefined' && window.innerWidth < 768;
    if (!isMobileViewport && box?.requestFullscreen) {
      void box
        .requestFullscreen()
        .then(() => {
          if (!document.fullscreenElement) setIsTheaterFs(true);
          bumpFsControls();
        })
        .catch(() => {
          setIsTheaterFs(true);
          bumpFsControls();
        });
    } else {
      // Mobile / iOS Safari / Telegram WebView: instant edge-to-edge Obsidian Theater Fullscreen with full controls!
      setIsTheaterFs(true);
      bumpFsControls();
    }
  };

  const showPauseCurtain = !apiFallback && playerReady && !isPlaying;

  return (
    <Dialog.Root
      open={cinema.open}
      onOpenChange={(open) => {
        if (!open) closeCinema();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[90] bg-black/92 sm:backdrop-blur-md" />
        <div
          className={`fixed inset-0 z-[95] flex items-center justify-center pointer-events-none ${
            isTheaterFs ? 'p-0' : 'p-2.5 sm:p-4'
          }`}
        >
          <Dialog.Content
            ref={modalBoxRef}
            onMouseMove={inAnyFullscreen ? bumpFsControls : undefined}
            onTouchStart={inAnyFullscreen ? bumpFsControls : undefined}
            className={`cinema-modal-box pointer-events-auto relative overflow-hidden bg-obsidian-950 text-ivory-bright shadow-[0_32px_90px_rgba(0,0,0,0.92)] focus:outline-none ${
              isTheaterFs
                ? 'w-screen h-[100dvh] rounded-none border-0 flex flex-col justify-center bg-[#040508]'
                : 'w-full max-w-3xl rounded-[24px] border border-white/12'
            }`}
          >
            {/* Header (auto-hides cleanly in Fullscreen when idle) */}
            <div
              className={`flex items-center justify-between gap-3 border-b border-white/[0.08] px-4 py-3 sm:px-5 transition-opacity duration-300 ${
                inAnyFullscreen
                  ? `absolute inset-x-0 top-0 z-30 border-b-0 bg-gradient-to-b from-black/85 via-black/45 to-transparent pt-[calc(0.75rem+env(safe-area-inset-top))] ${
                      fsControlsVisible || !isPlaying
                        ? 'opacity-100'
                        : 'opacity-0 pointer-events-none'
                    }`
                  : ''
              }`}
            >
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
                className="inline-flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/[0.08] text-slate-200 hover:bg-white/20 hover:text-white transition-colors cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </Dialog.Close>
            </div>

            {/* Native Uncropped 16:9 Video Stage */}
            <div
              ref={stageRef}
              className={`cinema-stage relative w-full bg-black overflow-hidden isolate ${
                isTheaterFs ? 'flex-1 h-full' : 'h-0 pb-[56.25%]'
              }`}
            >
              {/* Initial Poster Curtain while YT player boots */}
              {!playerReady && (
                <div className="pointer-events-none absolute inset-0 z-20 flex items-center justify-center bg-obsidian-950">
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
                />
              ) : (
                <>
                  <div ref={mountRef} className="absolute inset-0 h-full w-full" />

                  {/* Transient 1.8s Obsidian Chrome Veil (masks YouTube top/bottom bar on start without cropping) */}
                  <div
                    aria-hidden="true"
                    className={`pointer-events-none absolute inset-x-0 top-0 z-10 h-16 bg-gradient-to-b from-obsidian-950/90 via-obsidian-950/45 to-transparent transition-opacity duration-500 ${
                      startVeil ? 'opacity-100' : 'opacity-0'
                    }`}
                  />
                  <div
                    aria-hidden="true"
                    className={`pointer-events-none absolute inset-x-0 bottom-0 z-10 h-14 bg-gradient-to-t from-obsidian-950/90 via-obsidian-950/45 to-transparent transition-opacity duration-500 ${
                      startVeil ? 'opacity-100' : 'opacity-0'
                    }`}
                  />

                  {/* Obsidian Pause Curtain: completely hides YouTube's paused "More Videos / Share / Channel" overlay */}
                  <div
                    aria-hidden={!showPauseCurtain}
                    className={`pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-3 bg-obsidian-950/88 transition-opacity duration-250 ${
                      showPauseCurtain ? 'opacity-100' : 'opacity-0'
                    }`}
                  >
                    <img
                      src={posterUrl}
                      alt=""
                      className="absolute inset-0 h-full w-full object-cover opacity-28"
                    />
                    <span className="relative z-10 inline-flex h-14 w-14 items-center justify-center rounded-full bg-matte-ivory text-obsidian-950 shadow-[0_14px_40px_rgba(0,0,0,0.75)]">
                      <Play className="h-6 w-6 fill-current ml-0.5" aria-hidden="true" />
                    </span>
                    <span className="relative z-10 text-[10px] font-mono font-bold uppercase tracking-[0.22em] text-amber-soft/90">
                      Paused · Tap to Resume
                    </span>
                  </div>

                  {/* Transparent click shield: tap anywhere on video to Play/Pause cleanly */}
                  <button
                    type="button"
                    onClick={handleTogglePlay}
                    aria-label={isPlaying ? 'Pause video' : 'Play video'}
                    className="absolute inset-0 z-20 h-full w-full cursor-pointer bg-transparent focus:outline-none"
                  />
                </>
              )}
            </div>

            {/* Bottom Dock: Scrubber + Controls (floats cleanly inside Fullscreen so user can switch/seek!) */}
            <div
              className={`transition-opacity duration-300 ${
                inAnyFullscreen
                  ? `absolute inset-x-0 bottom-0 z-30 bg-gradient-to-t from-black/95 via-black/75 to-transparent pt-6 pb-[env(safe-area-inset-bottom)] ${
                      fsControlsVisible || !isPlaying
                        ? 'opacity-100'
                        : 'opacity-0 pointer-events-none'
                    }`
                  : ''
              }`}
            >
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
                    if (inAnyFullscreen) bumpFsControls();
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
                  className="relative h-1.5 w-full bg-white/15 cursor-pointer before:content-[''] before:absolute before:-inset-y-2 before:inset-x-0"
                >
                  <div
                    className="h-full w-full origin-left bg-gradient-to-r from-amber-gold to-amber-soft transition-transform duration-200 will-change-transform"
                    style={{ transform: `scaleX(${progressRatio})` }}
                  />
                </div>
              )}

              {/* Boutique Obsidian Cinema Control Bar */}
              <div className="flex items-center justify-between gap-2 border-t border-white/[0.08] px-3.5 py-2.5 sm:px-5">
                <div className="flex items-center gap-1 sm:gap-1.5 min-w-0">
                  <button
                    type="button"
                    disabled={!hasMultiple}
                    onClick={() => {
                      triggerHaptic('light');
                      stepCinema(-1);
                    }}
                    aria-label="Previous screening"
                    className="inline-flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-full border border-white/10 bg-white/[0.06] text-slate-200 hover:bg-white/15 hover:text-white disabled:opacity-40 cursor-pointer"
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
                    className="inline-flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-full border border-white/10 bg-white/[0.06] text-slate-200 hover:bg-white/15 hover:text-white disabled:opacity-40 cursor-pointer"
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
                        : 'border-white/10 bg-white/[0.06] text-slate-300 hover:bg-white/15 hover:text-white'
                    }`}
                  >
                    <Shuffle className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>

                  <span className="hidden sm:inline ml-1 font-mono text-[11px] tabular-nums text-slate-300">
                    {duration > 0
                      ? `${formatDuration(curTime)} / ${formatDuration(duration)}`
                      : current.d || ''}
                  </span>
                </div>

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
                      className="hidden sm:inline-flex items-center gap-1 rounded-full border border-white/12 bg-white/[0.06] px-2.5 py-1 text-[10px] font-bold text-ivory-bright hover:border-amber-gold/45 hover:text-amber-gold transition-colors cursor-pointer max-w-[130px] truncate"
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
                      className={`inline-flex items-center rounded-full border px-2.5 py-1 text-[10px] font-bold transition-colors cursor-pointer max-w-[115px] sm:max-w-none truncate ${
                        cinema.activeGenre === current.g
                          ? 'border-amber-gold/55 bg-amber-gold/20 text-amber-gold'
                          : 'border-white/12 bg-white/[0.06] text-amber-soft/90 hover:border-amber-gold/40 hover:text-amber-gold'
                      }`}
                    >
                      <span className="truncate">{current.g}</span>
                    </button>
                  )}

                  {!apiFallback && (
                    <button
                      type="button"
                      onClick={handleToggleMute}
                      aria-label={isMuted ? 'Unmute video' : 'Mute video'}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/10 bg-white/[0.06] text-slate-200 hover:bg-white/15 hover:text-white transition-colors cursor-pointer"
                    >
                      {isMuted ? (
                        <VolumeX className="h-3.5 w-3.5 text-amber-gold" aria-hidden="true" />
                      ) : (
                        <Volume2 className="h-3.5 w-3.5" aria-hidden="true" />
                      )}
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={handleFullscreen}
                    aria-label={inAnyFullscreen ? 'Exit fullscreen' : 'Fullscreen video'}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/10 bg-white/[0.06] text-slate-200 hover:bg-white/15 hover:text-white transition-colors cursor-pointer"
                  >
                    {inAnyFullscreen ? (
                      <Minimize2 className="h-3.5 w-3.5" aria-hidden="true" />
                    ) : (
                      <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                  </button>

                  <span className="hidden sm:inline font-mono text-[10.5px] font-bold tabular-nums tracking-wider text-slate-300">
                    {idxLabel}
                  </span>
                </div>
              </div>
            </div>
          </Dialog.Content>
        </div>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
