import * as Dialog from '@radix-ui/react-dialog';
import { ExternalLink, Shuffle, SkipBack, SkipForward, X } from 'lucide-react';
import { useEffect } from 'react';
import { audioEngine } from '@/services/audioEngine';
import { triggerHaptic } from '@/services/telegram';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';

/**
 * In-App Obsidian Cinema Screening Room Modal.
 * Guardrails:
 * - Uncropped native 16:9 YouTube IFrame (never apply transform: scale)
 * - Zero YouTube channel names displayed
 * - Automatically pauses background audio so audio & video never overlap
 */
export function CinemaModal() {
  const cinema = useUiStore((s) => s.cinema);
  const closeCinema = useUiStore((s) => s.closeCinema);
  const stepCinema = useUiStore((s) => s.stepCinema);
  const shuffleCinema = useUiStore((s) => s.shuffleCinema);
  const setPlaybackFlags = usePlayerStore((s) => s.setPlaybackFlags);

  const current = cinema.items[cinema.index] ?? null;

  // Mutual exclusion: pause active audio smoothly when Screening Room opens
  useEffect(() => {
    if (!cinema.open) return;
    if (usePlayerStore.getState().isPlaying) {
      void audioEngine.pauseWithFade(120).then(() => {
        setPlaybackFlags({ isPlaying: false });
      });
    }
  }, [cinema.open, setPlaybackFlags]);

  if (!cinema.open || !current) return null;

  const embedUrl = `https://www.youtube-nocookie.com/embed/${encodeURIComponent(current.id)}?autoplay=1&rel=0&modestbranding=1&playsinline=1`;
  const externalUrl = `https://www.youtube.com/watch?v=${encodeURIComponent(current.id)}`;

  return (
    <Dialog.Root
      open={cinema.open}
      onOpenChange={(open) => {
        if (!open) closeCinema();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[90] bg-black/85 backdrop-blur-md" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-[95] w-[95vw] max-w-3xl -translate-x-1/2 -translate-y-1/2 overflow-hidden rounded-3xl border border-white/12 bg-obsidian-950 text-ivory-bright shadow-2xl">
          {/* Header */}
          <div className="flex items-center justify-between gap-3 border-b border-white/8 px-4 py-3 sm:px-5">
            <div className="min-w-0">
              <div className="text-[10px] font-mono font-bold uppercase tracking-widest text-amber-gold">
                THE SONG DROP · {cinema.category === 'videos' ? 'MUSIC VIDEO' : 'LIVE PERFORMANCE'}
              </div>
              <Dialog.Title className="text-sm sm:text-base font-extrabold text-white truncate mt-0.5">
                {current.t}
              </Dialog.Title>
            </div>
            <Dialog.Close
              aria-label="Close video player"
              className="inline-flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-300 hover:bg-white/15 hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </Dialog.Close>
          </div>

          {/* Native Uncropped 16:9 Video Stage */}
          <div className="relative aspect-video w-full bg-black">
            <iframe
              key={current.id}
              src={embedUrl}
              title={current.t}
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              allowFullScreen
              className="h-full w-full border-0"
            />
          </div>

          {/* Controls & External Fallback Bar */}
          <div className="flex items-center justify-between gap-3 border-t border-white/8 px-4 py-2.5 sm:px-5">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  stepCinema(-1);
                }}
                aria-label="Previous screening"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-200 hover:bg-white/15 hover:text-white cursor-pointer"
              >
                <SkipBack className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  stepCinema(1);
                }}
                aria-label="Next screening"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-200 hover:bg-white/15 hover:text-white cursor-pointer"
              >
                <SkipForward className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('selection');
                  shuffleCinema();
                }}
                aria-label="Shuffle screenings"
                title="Shuffle"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-200 hover:bg-white/15 hover:text-amber-gold cursor-pointer"
              >
                <Shuffle className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
              {current.d && (
                <span className="ml-2 font-mono text-[11px] text-slate-400">{current.d}</span>
              )}
            </div>

            <a
              href={externalUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 text-[11px] font-semibold text-slate-400 hover:text-amber-gold transition-colors no-underline"
            >
              <span>External</span>
              <ExternalLink className="h-3 w-3" aria-hidden="true" />
            </a>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
