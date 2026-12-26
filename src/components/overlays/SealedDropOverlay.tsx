import * as Dialog from '@radix-ui/react-dialog';
import { Play, X } from 'lucide-react';
import { FALLBACK_COVER, getPrimaryRoom, getTrackCoverUrl } from '@/data/homeContexts';
import { useCatalog } from '@/hooks/useCatalog';
import { clearSealedDrop, useSealedDrop } from '@/hooks/useDeepLinkTrack';
import { triggerHaptic } from '@/services/telegram';
import { useLibraryStore } from '@/stores/libraryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';
import { formatArtistList } from '@/workers/catalogEngine';

export function SealedDropOverlay() {
  const drop = useSealedDrop();
  const { catalog } = useCatalog();
  const playTracks = usePlayerStore((s) => s.playTracks);
  const openFullscreen = useUiStore((s) => s.openFullscreen);

  if (!drop) return null;

  const { track, from, note } = drop;
  const formattedArtist = formatArtistList(track.artist);
  const room = getPrimaryRoom(track);

  const handleBreakSeal = () => {
    triggerHaptic('medium');
    playTracks([track], 0, { sourceLabel: 'Shared Drop', sourcePlaylist: room || undefined });
    clearSealedDrop();
    openFullscreen();

    if (catalog && catalog.tracks.length > 1) {
      const allTracks = catalog.tracks;
      const trackStats = useLibraryStore.getState().tasteProfile.trackStats;
      void import('@/workers/catalogEngine')
        .then(({ computeEchoesTracks }) => {
          const st = usePlayerStore.getState();
          const cur = st.queue[st.currentIndex];
          if (!cur || cur.id !== track.id || st.queue.length !== 1) return;
          const echoes = computeEchoesTracks(track, allTracks, trackStats, 15).filter(
            (t) => t.id !== track.id,
          );
          if (echoes.length > 0) {
            const nextQueue = [track, ...echoes];
            usePlayerStore.setState({ queue: nextQueue, originalQueue: [...nextQueue] });
          }
        })
        .catch(() => {});
    }
  };

  return (
    <Dialog.Root
      open
      onOpenChange={(nextOpen) => {
        if (!nextOpen) clearSealedDrop();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[92] bg-black/80 backdrop-blur-md" />
        <Dialog.Content
          aria-describedby={note ? 'sealed-drop-note' : undefined}
          className="modal-pop-spring fixed left-1/2 top-1/2 z-[96] w-[92vw] max-w-sm overflow-hidden rounded-3xl border border-amber-gold/30 bg-obsidian-950 p-5 sm:p-6 text-ivory-bright shadow-[0_28px_80px_rgba(0,0,0,0.88)]"
          style={{
            background:
              'radial-gradient(ellipse 85% 65% at 50% 0%, rgba(246,184,86,0.18), transparent 62%), linear-gradient(165deg, #12141e 0%, #07080c 100%)',
          }}
        >
          {/* Top Colophon + Close */}
          <div className="flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-1.5 text-[10px] font-mono font-bold uppercase tracking-[0.2em] text-amber-gold">
              <span className="h-1.5 w-1.5 rounded-full bg-amber-gold" aria-hidden="true" />
              <span>{from ? `SEALED DROP · ${from}` : 'SEALED PRESSING DROP'}</span>
            </span>
            <Dialog.Close
              aria-label="Dismiss shared drop"
              className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-white/[0.05] text-slate-300 hover:bg-white/15 hover:text-white transition-colors cursor-pointer"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </Dialog.Close>
          </div>

          {/* Centered Vinyl Sleeve + Peeking Disc */}
          <div className="mt-5 flex flex-col items-center text-center">
            <div className="relative mb-5 h-36 w-[166px] sm:h-40 sm:w-[184px]">
              <div
                aria-hidden="true"
                className="absolute right-0 top-2 h-32 w-32 sm:h-36 sm:w-36 rounded-full border border-white/20 shadow-2xl"
                style={{
                  background:
                    'radial-gradient(circle,#f6b856 0%,#f6b856 17%,#1b1e29 18%,#0d0f16 38%,#232736 39%,#0d0f16 66%,#232736 67%,#0a0c12 100%)',
                }}
              />
              <div className="relative z-10 h-36 w-36 sm:h-40 sm:w-40 overflow-hidden rounded-2xl border border-amber-gold/30 bg-obsidian-800 shadow-[0_18px_44px_rgba(0,0,0,0.85)]">
                <img
                  src={getTrackCoverUrl(track)}
                  alt={track.title}
                  width={160}
                  height={160}
                  onError={(e) => {
                    const img = e.currentTarget;
                    if (!img.dataset.fallback) {
                      img.dataset.fallback = '1';
                      img.src = FALLBACK_COVER;
                    }
                  }}
                  className="h-full w-full object-cover"
                />
              </div>
            </div>

            <Dialog.Title
              dir="auto"
              className="text-lg sm:text-xl font-extrabold tracking-tight text-ivory-bright leading-snug line-clamp-2"
            >
              {track.title}
            </Dialog.Title>
            <Dialog.Description className="sr-only">
              A shared track drop on The Song Drop. Tap Break Seal and Listen to begin playback.
            </Dialog.Description>
            <p
              dir="auto"
              className="mt-1 text-xs sm:text-sm font-semibold text-slate-300 truncate max-w-full"
            >
              {formattedArtist}
            </p>

            {(room || track.year) && (
              <div className="mt-2.5 flex flex-wrap items-center justify-center gap-1.5 text-[10px] font-mono font-bold uppercase tracking-wider text-amber-soft/90">
                {room && (
                  <span className="rounded-full border border-amber-gold/25 bg-amber-gold/10 px-2.5 py-0.5">
                    {room}
                  </span>
                )}
                {track.year && (
                  <span className="rounded-full border border-white/10 bg-white/[0.05] px-2.5 py-0.5 text-slate-300 tabular-nums">
                    {track.year}
                  </span>
                )}
              </div>
            )}

            {/* Optional Sender Dedication */}
            {note && (
              <blockquote
                id="sealed-drop-note"
                dir="auto"
                className="mt-4 w-full rounded-2xl border border-amber-gold/20 bg-white/[0.035] px-4 py-3 text-xs leading-relaxed text-ivory-bright/90"
              >
                <p>“{note}”</p>
                {from && (
                  <footer className="mt-1.5 text-[10px] font-mono font-bold uppercase tracking-widest text-amber-gold/90">
                    — {from}
                  </footer>
                )}
              </blockquote>
            )}

            {/* Primary Gesture CTA */}
            <button
              type="button"
              onClick={handleBreakSeal}
              className="mt-5 inline-flex w-full min-h-11 items-center justify-center gap-2 rounded-full bg-amber-gold px-5 py-3 text-xs sm:text-[13px] font-extrabold text-obsidian-950 shadow-[0_12px_30px_-6px_rgba(246,184,86,0.5)] hover:brightness-110 active:scale-[0.98] transition-all cursor-pointer"
            >
              <Play className="h-4 w-4 fill-current ml-0.5" aria-hidden="true" />
              <span>Break Seal &amp; Listen</span>
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
