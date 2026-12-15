import {
  Maximize2,
  Minimize2,
  Pause,
  PictureInPicture2,
  Play,
  Shuffle,
  SkipBack,
  SkipForward,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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
 * In-App Obsidian Cinema Screening Room Player.
 * Supports three seamless modes using one persistent YT.Player instance (zero reload):
 *  1. Centered Obsidian Modal (smooth GPU open/close transitions)
 *  2. Docked Floating Corner PiP Mini-Player (browse the entire app while watching/listening)
 *  3. Native / Obsidian Theater Fullscreen (full Prev/Next/Seek controls inside fullscreen)
 */
export function CinemaModal() {
  const navigate = useNavigate();
  const { catalog } = useCatalog();
  const cinema = useUiStore((s) => s.cinema);
  const closeCinema = useUiStore((s) => s.closeCinema);
  const setCinemaMinimized = useUiStore((s) => s.setCinemaMinimized);
  const stepCinema = useUiStore((s) => s.stepCinema);
  const toggleCinemaShuffle = useUiStore((s) => s.toggleCinemaShuffle);
  const showToast = useUiStore((s) => s.showToast);
  const setPlaybackFlags = usePlayerStore((s) => s.setPlaybackFlags);
  const audioIsPlaying = usePlayerStore((s) => s.isPlaying);

  const current = cinema.items[cinema.index] ?? null;
  const total = cinema.items.length;
  const hasMultiple = total > 1;
  const isMinimized = cinema.minimized;

  // Smooth mount/unmount lifecycle for GPU-composited enter & exit transitions
  const [mounted, setMounted] = useState(cinema.open);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (cinema.open) {
      setMounted(true);
      const raf1 = requestAnimationFrame(() => {
        requestAnimationFrame(() => setVisible(true));
      });
      return () => cancelAnimationFrame(raf1);
    }
    setVisible(false);
    // Pause audio immediately on close while exit animation plays
    try {
      playerRef.current?.pauseVideo?.();
    } catch {
      // Ignore
    }
    const t = setTimeout(() => setMounted(false), 260);
    return () => clearTimeout(t);
  }, [cinema.open]);

  // Lock body scroll only while expanded modal is open (never while minimized!)
  useEffect(() => {
    if (!cinema.open || isMinimized) return;
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prev;
    };
  }, [cinema.open, isMinimized]);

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

  const inAnyFullscreen = !isMinimized && (isFullscreen || isTheaterFs);

  const bumpFsControls = useCallback(() => {
    setFsControlsVisible(true);
    if (fsIdleTimerRef.current) clearTimeout(fsIdleTimerRef.current);
    fsIdleTimerRef.current = setTimeout(() => {
      setFsControlsVisible(false);
    }, 2800);
  }, []);

  // Auto-show fullscreen controls on mouse/touch activity
  useEffect(() => {
    if (!inAnyFullscreen) return;
    window.addEventListener('mousemove', bumpFsControls, { passive: true });
    window.addEventListener('touchstart', bumpFsControls, { passive: true });
    return () => {
      window.removeEventListener('mousemove', bumpFsControls);
      window.removeEventListener('touchstart', bumpFsControls);
    };
  }, [inAnyFullscreen, bumpFsControls]);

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

  // Transient 2.4s top/bottom Obsidian Chrome Veil on video load/switch
  useEffect(() => {
    if (!cinema.open || !current?.id) return;
    setStartVeil(true);
    const t = setTimeout(() => setStartVeil(false), 2400);
    return () => clearTimeout(t);
  }, [cinema.open, current?.id]);

  // Mutual exclusion: pause audio when Cinema opens
  useEffect(() => {
    if (!cinema.open) return;
    const st = usePlayerStore.getState();
    if (st.isPlaying || st.isBuffering || audioEngine.wantsPlay()) {
      setPlaybackFlags({ isPlaying: false, isBuffering: false });
      void audioEngine.pauseWithFade(120);
    }
  }, [cinema.open, setPlaybackFlags]);

  // Mutual exclusion: if user starts playing an audio track while Cinema is minimized, pause Cinema cleanly
  useEffect(() => {
    if (!cinema.open || !audioIsPlaying) return;
    if (playerRef.current && isPlaying) {
      try {
        playerRef.current.pauseVideo();
        setIsPlaying(false);
      } catch {
        // Ignore
      }
    }
  }, [audioIsPlaying, cinema.open, isPlaying]);

  // Initialize YT.Player once when mounted & open; reuse across video switches & PiP minimize/expand!
  useEffect(() => {
    if (!mounted || !cinema.open || !current?.id) return;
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
            modestbranding: 1,
            iv_load_policy: 3,
            cc_load_policy: 0,
            hl: 'en',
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
                try {
                  e.target.unloadModule?.('captions');
                  e.target.unloadModule?.('cc');
                } catch {
                  // Ignore
                }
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
  }, [mounted, cinema.open, current?.id]);

  // Destroy YT.Player & exit fullscreen cleanly once unmounted after exit animation
  useEffect(() => {
    if (!mounted) {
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
  }, [mounted]);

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

  // Keyboard shortcuts when expanded
  useEffect(() => {
    if (!cinema.open || isMinimized) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'Escape') {
        e.preventDefault();
        if (isTheaterFs) setIsTheaterFs(false);
        else closeCinema();
      } else if (e.key === ' ' && playerRef.current) {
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
  }, [
    cinema.open,
    isMinimized,
    isTheaterFs,
    hasMultiple,
    isPlaying,
    closeCinema,
    stepCinema,
    toggleCinemaShuffle,
  ]);

  if (!mounted || !current) return null;

  const posterUrl = `https://i.ytimg.com/vi/${encodeURIComponent(current.id)}/mqdefault.jpg`;
  const originParam =
    typeof window !== 'undefined' ? `&origin=${encodeURIComponent(window.location.origin)}` : '';
  const fallbackEmbedUrl = `https://www.youtube.com/embed/${encodeURIComponent(current.id)}?autoplay=1&controls=0&rel=0&cc_load_policy=0&playsinline=1${originParam}`;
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
      // Pause audio if user resumes mini-cinema while audio was playing
      const st = usePlayerStore.getState();
      if (st.isPlaying || audioEngine.wantsPlay()) {
        setPlaybackFlags({ isPlaying: false, isBuffering: false });
        void audioEngine.pauseWithFade(100);
      }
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

  const handleMinimize = () => {
    triggerHaptic('light');
    if (document.fullscreenElement) {
      void document.exitFullscreen().catch(() => {});
    }
    setIsTheaterFs(false);
    setCinemaMinimized(true);
  };

  const handleExpand = () => {
    triggerHaptic('light');
    setCinemaMinimized(false);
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
      setIsTheaterFs(true);
      bumpFsControls();
    }
  };

  const showPauseCurtain = !apiFallback && playerReady && !isPlaying;

  const content = (
    <>
      {/* Smooth Obsidian Backdrop (hidden & non-blocking when minimized to PiP!) */}
      {!isMinimized && (
        <div
          aria-hidden="true"
          onClick={closeCinema}
          className={`fixed inset-0 z-[90] bg-black/90 sm:backdrop-blur-md transition-opacity duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
            visible ? 'opacity-100' : 'opacity-0 pointer-events-none'
          }`}
        />
      )}

      {/* Persistent Positioning Wrapper: Full Modal vs Floating Corner Mini-Player */}
      <div
        className={
          isMinimized
            ? `fixed z-[88] bottom-[calc(5.25rem+env(safe-area-inset-bottom))] right-3 md:bottom-6 md:right-6 pointer-events-none transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                visible ? 'opacity-100 translate-y-0 scale-100' : 'opacity-0 translate-y-4 scale-95'
              }`
            : `fixed inset-0 z-[95] flex items-center justify-center pointer-events-none ${
                isTheaterFs ? 'p-0' : 'p-2.5 sm:p-4'
              }`
        }
      >
        <div
          ref={modalBoxRef}
          role="dialog"
          aria-modal={!isMinimized}
          aria-label={`Screening Room: ${current.t}`}
          className={`cinema-modal-box pointer-events-auto relative overflow-hidden bg-obsidian-950 text-ivory-bright focus:outline-none transition-all duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform ${
            isMinimized
              ? 'w-[228px] sm:w-[304px] rounded-2xl border border-white/15 shadow-[0_22px_56px_rgba(0,0,0,0.92)]'
              : isTheaterFs
                ? 'w-screen h-[100dvh] rounded-none border-0 flex flex-col justify-center bg-[#040508]'
                : `w-full max-w-3xl rounded-3xl border border-white/12 shadow-[0_32px_90px_rgba(0,0,0,0.92)] ${
                    visible
                      ? 'opacity-100 translate-y-0 scale-100'
                      : 'opacity-0 translate-y-4 scale-[0.96]'
                  }`
          }`}
        >
          {/* Full Modal Header (hidden in Mini-PiP mode) */}
          {!isMinimized && (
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
                <h2
                  dir="auto"
                  className="text-sm sm:text-base font-extrabold text-ivory-bright truncate mt-0.5"
                >
                  {current.t}
                </h2>
              </div>

              <div className="flex items-center gap-1.5 flex-shrink-0">
                <button
                  type="button"
                  onClick={handleMinimize}
                  aria-label="Minimize to corner mini-player"
                  title="Mini-player (browse app while watching)"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/[0.08] text-slate-200 hover:bg-white/20 hover:text-amber-gold transition-colors cursor-pointer"
                >
                  <PictureInPicture2 className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    closeCinema();
                  }}
                  aria-label="Close video player"
                  className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/[0.08] text-slate-200 hover:bg-white/20 hover:text-white transition-colors cursor-pointer"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            </div>
          )}

          {/* Native Uncropped 16:9 Video Stage (single persistent mount across Modal / PiP / Fullscreen!) */}
          <div
            ref={stageRef}
            className={`cinema-stage relative w-full bg-black overflow-hidden isolate ${
              isTheaterFs && !isMinimized ? 'flex-1 h-full' : 'h-0 pb-[56.25%]'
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
                <div className="absolute h-8 w-8 sm:h-10 sm:w-10 rounded-full border-2 border-amber-gold/30 border-t-amber-gold animate-spin" />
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

                {/* Transient 2.4s Obsidian Chrome Veil (masks initial title flash without cropping) */}
                <div
                  aria-hidden="true"
                  className={`pointer-events-none absolute inset-x-0 top-0 z-10 h-16 bg-gradient-to-b from-obsidian-950/92 via-obsidian-950/50 to-transparent transition-opacity duration-500 ${
                    startVeil ? 'opacity-100' : 'opacity-0'
                  }`}
                />
                <div
                  aria-hidden="true"
                  className={`pointer-events-none absolute inset-x-0 bottom-0 z-10 h-14 bg-gradient-to-t from-obsidian-950/92 via-obsidian-950/50 to-transparent transition-opacity duration-500 ${
                    startVeil ? 'opacity-100' : 'opacity-0'
                  }`}
                />

                {/* Obsidian Pause Curtain: hides YouTube's paused "More Videos / Share" overlay */}
                <div
                  aria-hidden={!showPauseCurtain}
                  className={`pointer-events-none absolute inset-0 z-20 flex flex-col items-center justify-center gap-2 bg-obsidian-950/88 transition-opacity duration-250 ${
                    showPauseCurtain ? 'opacity-100' : 'opacity-0'
                  }`}
                >
                  <img
                    src={posterUrl}
                    alt=""
                    className="absolute inset-0 h-full w-full object-cover opacity-28"
                  />
                  <span
                    className={`relative z-10 inline-flex items-center justify-center rounded-full bg-matte-ivory text-obsidian-950 shadow-[0_14px_40px_rgba(0,0,0,0.75)] ${
                      isMinimized ? 'h-9 w-9' : 'h-14 w-14'
                    }`}
                  >
                    <Play
                      className={`${isMinimized ? 'h-4 w-4' : 'h-6 w-6'} fill-current ml-0.5`}
                      aria-hidden="true"
                    />
                  </span>
                  {!isMinimized && (
                    <span className="relative z-10 text-[10px] font-mono font-bold uppercase tracking-[0.22em] text-amber-soft/90">
                      Paused · Tap to Resume
                    </span>
                  )}
                </div>

                {/* Permanent Transparent Interaction Shield (prevents iframe hover chrome + handles tap) */}
                <button
                  type="button"
                  onClick={isMinimized ? handleExpand : handleTogglePlay}
                  aria-label={
                    isMinimized ? 'Expand video player' : isPlaying ? 'Pause video' : 'Play video'
                  }
                  className="absolute inset-0 z-20 h-full w-full cursor-pointer bg-transparent focus:outline-none"
                />
              </>
            )}
          </div>

          {/* Mini-PiP Compact Footer OR Full Modal Control Dock */}
          {isMinimized ? (
            <div className="bg-obsidian-950/98 border-t border-white/[0.08]">
              {/* Ultra-thin amber progress hairline */}
              {!apiFallback && (
                <div className="h-[2px] w-full bg-white/10 overflow-hidden">
                  <div
                    className="h-full w-full origin-left bg-amber-gold transition-transform duration-200 will-change-transform"
                    style={{ transform: `scaleX(${progressRatio})` }}
                  />
                </div>
              )}
              <div className="flex items-center justify-between gap-1.5 px-2.5 py-2">
                <button
                  type="button"
                  onClick={handleExpand}
                  className="min-w-0 flex-1 text-left cursor-pointer group"
                >
                  <div
                    dir="auto"
                    className="text-[11px] font-bold text-ivory-bright group-hover:text-amber-gold truncate transition-colors"
                  >
                    {current.t}
                  </div>
                </button>
                <div className="flex items-center gap-1 flex-shrink-0">
                  {!apiFallback && (
                    <button
                      type="button"
                      onClick={handleTogglePlay}
                      aria-label={isPlaying ? 'Pause mini video' : 'Play mini video'}
                      className="inline-flex h-7 w-7 items-center justify-center rounded-full bg-matte-ivory text-obsidian-950 hover:bg-white cursor-pointer"
                    >
                      {isPlaying ? (
                        <Pause className="h-3 w-3 fill-current" aria-hidden="true" />
                      ) : (
                        <Play className="h-3 w-3 fill-current ml-0.5" aria-hidden="true" />
                      )}
                    </button>
                  )}
                  {hasMultiple && (
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic('light');
                        stepCinema(1);
                      }}
                      aria-label="Next mini video"
                      className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-white/10 bg-white/[0.06] text-slate-200 hover:bg-white/15 cursor-pointer"
                    >
                      <SkipForward className="h-3 w-3" aria-hidden="true" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleExpand}
                    aria-label="Expand video player"
                    title="Expand"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-white/10 bg-white/[0.06] text-slate-200 hover:bg-white/15 hover:text-amber-gold cursor-pointer"
                  >
                    <Maximize2 className="h-3 w-3" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      closeCinema();
                    }}
                    aria-label="Close mini video"
                    title="Close"
                    className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-white/10 bg-white/[0.06] text-slate-300 hover:bg-white/15 hover:text-white cursor-pointer"
                  >
                    <X className="h-3 w-3" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </div>
          ) : (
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
                        handleMinimize();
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
                        triggerHaptic('light');
                        handleMinimize();
                        navigate(
                          `/vault?tab=visuals&cat=${encodeURIComponent(cinema.category)}&genre=${encodeURIComponent(current.g ?? 'All')}`,
                        );
                      }}
                      title={`Browse all ${current.g} videos`}
                      className="inline-flex items-center gap-1 rounded-full border border-white/12 bg-white/[0.06] px-2.5 py-1 text-[10px] font-bold text-amber-soft/95 hover:border-amber-gold/45 hover:bg-amber-gold/15 hover:text-amber-gold transition-colors cursor-pointer max-w-[120px] sm:max-w-none truncate"
                    >
                      <span className="truncate">{current.g}</span>
                      <span aria-hidden="true" className="opacity-75">
                        ↗
                      </span>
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
          )}
        </div>
      </div>
    </>
  );

  return typeof document !== 'undefined' ? createPortal(content, document.body) : null;
}
