import * as Dialog from '@radix-ui/react-dialog';
import { Shuffle, SkipBack, SkipForward, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { audioEngine } from '@/services/audioEngine';
import { triggerHaptic } from '@/services/telegram';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';

/**
 * In-App Obsidian Cinema Screening Room Modal.
 * Guardrails:
 * - Uncropped native 16:9 YouTube IFrame (never apply transform: scale)
 * - Zero YouTube channel names displayed; zero External button
 * - Official www.youtube.com/embed + referrerPolicy + origin for signed-in session support
 * - Bulletproof audio mutual exclusion (checks isPlaying, isBuffering, and wantsPlay)
 */
export function CinemaModal() {
  const cinema = useUiStore((s) => s.cinema);
  const closeCinema = useUiStore((s) => s.closeCinema);
  const stepCinema = useUiStore((s) => s.stepCinema);
  const shuffleCinema = useUiStore((s) => s.shuffleCinema);
  const setPlaybackFlags = usePlayerStore((s) => s.setPlaybackFlags);

  const current = cinema.items[cinema.index] ?? null;
  const total = cinema.items.length;
  const hasMultiple = total > 1;

  const [iframeLoaded, setIframeLoaded] = useState(false);
  const [veilVisible, setVeilVisible] = useState(true);

  // Reset poster curtain & transient obsidian chrome veil whenever the screening changes
  useEffect(() => {
    if (!cinema.open || !current?.id) return;
    setIframeLoaded(false);
    setVeilVisible(true);
    const t = setTimeout(() => setVeilVisible(false), 1850);
    return () => clearTimeout(t);
  }, [cinema.open, current?.id]);

  // Bulletproof mutual exclusion: pause playing OR still-buffering audio when Screening Room opens
  useEffect(() => {
    if (!cinema.open) return;
    const st = usePlayerStore.getState();
    if (st.isPlaying || st.isBuffering || audioEngine.wantsPlay()) {
      setPlaybackFlags({ isPlaying: false, isBuffering: false });
      void audioEngine.pauseWithFade(120);
    }
  }, [cinema.open, setPlaybackFlags]);

  // Keyboard stepping inside Screening Room (ArrowLeft / ArrowRight / S for shuffle)
  useEffect(() => {
    if (!cinema.open || !hasMultiple) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA') return;
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        triggerHaptic('light');
        stepCinema(1);
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        triggerHaptic('light');
        stepCinema(-1);
      } else if (e.key === 's' || e.key === 'S') {
        e.preventDefault();
        triggerHaptic('selection');
        shuffleCinema();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [cinema.open, hasMultiple, stepCinema, shuffleCinema]);

  if (!cinema.open || !current) return null;

  const originParam =
    typeof window !== 'undefined' ? `&origin=${encodeURIComponent(window.location.origin)}` : '';
  const embedUrl = `https://www.youtube.com/embed/${encodeURIComponent(current.id)}?autoplay=1&rel=0&playsinline=1${originParam}`;
  const posterUrl = `https://i.ytimg.com/vi/${encodeURIComponent(current.id)}/mqdefault.jpg`;
  const idxLabel = `${String(cinema.index + 1).padStart(2, '0')} / ${total}`;

  return (
    <Dialog.Root
      open={cinema.open}
      onOpenChange={(open) => {
        if (!open) closeCinema();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[90] bg-black/88 backdrop-blur-lg" />
        <Dialog.Content className="modal-pop-spring fixed left-1/2 top-1/2 z-[95] w-[95vw] max-w-3xl overflow-hidden rounded-[26px] border border-white/12 bg-obsidian-950 text-ivory-bright shadow-[0_32px_90px_rgba(0,0,0,0.9)] focus:outline-none">
          {/* Subtle Obsidian Cinema Projector Glow */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute -top-24 inset-x-10 h-44 rounded-full bg-amber-gold/[0.08] blur-3xl"
          />

          {/* Header */}
          <div className="relative z-10 flex items-center justify-between gap-3 border-b border-white/[0.08] px-4 py-3 sm:px-5">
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
                In-app 16:9 screening player for {current.t}. Use Left and Right arrows to step
                between screenings, or Escape to close.
              </Dialog.Description>
            </div>
            <Dialog.Close
              aria-label="Close video player"
              className="inline-flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/[0.05] text-slate-300 hover:bg-white/15 hover:text-white transition-colors cursor-pointer"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </Dialog.Close>
          </div>

          {/* Native Uncropped 16:9 Video Stage with Instant Poster Curtain & Transient Chrome Veil */}
          <div className="relative aspect-video w-full bg-black overflow-hidden">
            {!iframeLoaded && (
              <div className="pointer-events-none absolute inset-0 z-10 flex items-center justify-center bg-obsidian-950">
                <img
                  src={posterUrl}
                  alt=""
                  className="h-full w-full object-cover opacity-35 blur-xs"
                />
                <div className="absolute h-10 w-10 rounded-full border-2 border-amber-gold/30 border-t-amber-gold animate-spin" />
              </div>
            )}

            <iframe
              key={current.id}
              src={embedUrl}
              title={current.t}
              referrerPolicy="strict-origin-when-cross-origin"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              allowFullScreen
              onLoad={() => setIframeLoaded(true)}
              className="h-full w-full border-0"
            />

            {/* Transient Obsidian Chrome Veil (softens top/bottom chrome briefly on load, zero cropping) */}
            <div
              aria-hidden="true"
              className={`pointer-events-none absolute inset-x-0 top-0 h-14 bg-gradient-to-b from-obsidian-950/75 to-transparent transition-opacity duration-700 ${
                veilVisible ? 'opacity-100' : 'opacity-0'
              }`}
            />
            <div
              aria-hidden="true"
              className={`pointer-events-none absolute inset-x-0 bottom-0 h-12 bg-gradient-to-t from-obsidian-950/65 to-transparent transition-opacity duration-700 ${
                veilVisible ? 'opacity-100' : 'opacity-0'
              }`}
            />
          </div>

          {/* Boutique Screening Footer (Transport + Editorial Reel Counter & Genre, Zero External Button) */}
          <div className="relative z-10 flex items-center justify-between gap-3 border-t border-white/[0.08] px-4 py-2.5 sm:px-5">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={!hasMultiple}
                onClick={() => {
                  triggerHaptic('light');
                  stepCinema(-1);
                }}
                aria-label="Previous screening"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/[0.05] text-slate-200 hover:bg-white/15 hover:text-white disabled:opacity-40 disabled:cursor-default transition-colors cursor-pointer"
              >
                <SkipBack className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                disabled={!hasMultiple}
                onClick={() => {
                  triggerHaptic('light');
                  stepCinema(1);
                }}
                aria-label="Next screening"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/[0.05] text-slate-200 hover:bg-white/15 hover:text-white disabled:opacity-40 disabled:cursor-default transition-colors cursor-pointer"
              >
                <SkipForward className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                disabled={!hasMultiple}
                onClick={() => {
                  triggerHaptic('selection');
                  shuffleCinema();
                }}
                aria-label="Shuffle screenings"
                title="Shuffle (S)"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/[0.05] text-slate-200 hover:bg-white/15 hover:text-amber-gold disabled:opacity-40 disabled:cursor-default transition-colors cursor-pointer"
              >
                <Shuffle className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              {current.d && (
                <span className="ml-1.5 font-mono text-[11px] tabular-nums text-slate-400">
                  {current.d}
                </span>
              )}
            </div>

            <div className="flex items-center gap-2 min-w-0">
              {current.g && (
                <span className="hidden sm:inline-flex items-center rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-0.5 text-[10px] font-semibold text-amber-soft/90 truncate">
                  {current.g}
                </span>
              )}
              <span className="font-mono text-[10.5px] font-bold tabular-nums tracking-wider text-slate-400 flex-shrink-0">
                {idxLabel}
              </span>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
