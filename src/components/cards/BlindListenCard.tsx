import type { HydratedCatalog, Track } from '@shared/types';
import { Heart, Play, RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { getPrimaryRoom, getTrackCoverUrl } from '@/data/homeContexts';
import { audioEngine } from '@/services/audioEngine';
import { buildBlindQueue, markBlindTrackSeen } from '@/services/blindListenEngine';
import { triggerHaptic } from '@/services/telegram';
import { useLibraryStore } from '@/stores/libraryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';
import { isGlobalTrack } from '@/workers/catalogEngine';

export function BlindListenCard({ catalog }: { catalog: HydratedCatalog }) {
  const navigate = useNavigate();
  const showToast = useUiStore((s) => s.showToast);
  const setBlindMaskedTrackId = useUiStore((s) => s.setBlindMaskedTrackId);

  const globalPool = useMemo(
    () => catalog.tracks.filter((t) => isGlobalTrack(t) && Boolean(getPrimaryRoom(t))),
    [catalog.tracks],
  );

  const [blindTrack, setBlindTrack] = useState<Track | null>(null);
  const [revealed, setRevealed] = useState(false);

  // Pick initial blind track once pool is available
  useEffect(() => {
    if (!blindTrack && globalPool.length > 0) {
      setBlindTrack(globalPool[Math.floor(Math.random() * globalPool.length)] ?? null);
    }
  }, [blindTrack, globalPool]);

  const currentTrackId = usePlayerStore((s) => s.queue[s.currentIndex]?.id ?? null);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const currentTime = usePlayerStore((s) =>
    blindTrack && !revealed && s.queue[s.currentIndex]?.id === blindTrack.id ? s.currentTime : 0,
  );
  const playTracks = usePlayerStore((s) => s.playTracks);

  const isFav = useLibraryStore((s) => (blindTrack ? s.favorites.includes(blindTrack.id) : false));
  const toggleFavorite = useLibraryStore((s) => s.toggleFavorite);
  const recordBlindReveal = useLibraryStore((s) => s.recordBlindReveal);

  const isSpinningBlind = Boolean(blindTrack && !revealed && currentTrackId === blindTrack.id);
  const elapsed = isSpinningBlind ? Math.min(30, currentTime) : 0;
  const remaining = Math.max(0, 30 - Math.floor(elapsed));
  const progressPct = Math.min(100, (elapsed / 30) * 100);

  // Auto-reveal at 30s without clobbering an active blind mask when navigating back to Home
  useEffect(() => {
    if (isSpinningBlind && blindTrack) {
      if (elapsed >= 30) {
        setRevealed(true);
        if (useUiStore.getState().blindMaskedTrackId === blindTrack.id) {
          setBlindMaskedTrackId(null);
          audioEngine.updateMediaSession(blindTrack, false);
          recordBlindReveal();
        }
        triggerHaptic('success');
      }
    }
  }, [isSpinningBlind, blindTrack, elapsed, setBlindMaskedTrackId, recordBlindReveal]);

  if (!blindTrack) return null;

  const room = getPrimaryRoom(blindTrack);
  const yr = blindTrack.year || 'Archive';
  const blurPx = revealed ? 0 : isSpinningBlind ? Math.max(3, 18 - (elapsed / 30) * 15) : 14;
  const artOpacity = revealed
    ? 1
    : isSpinningBlind
      ? Math.min(0.88, 0.22 + (elapsed / 30) * 0.66)
      : 0;

  const handlePlayBlind = () => {
    triggerHaptic('medium');
    markBlindTrackSeen(blindTrack.id);
    setBlindMaskedTrackId(blindTrack.id);
    const trackStats = useLibraryStore.getState().tasteProfile.trackStats;
    const blindQueue = buildBlindQueue(blindTrack, catalog.tracks, trackStats);
    playTracks(blindQueue, 0, { sourceLabel: 'Blind Listen', sourcePlaylist: room });
  };

  const handleDrawAnother = () => {
    if (!globalPool.length) return;
    triggerHaptic('light');
    const next = globalPool[Math.floor(Math.random() * globalPool.length)] ?? null;
    setBlindTrack(next);
    setRevealed(false);
  };

  return (
    <section aria-label="Blind Listen" className="home-defer-section">
      <div
        role="button"
        tabIndex={0}
        onClick={(e) => {
          if (!(e.target as HTMLElement).closest('button')) handlePlayBlind();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handlePlayBlind();
          }
        }}
        className={`relative overflow-hidden rounded-[20px] border p-3.5 sm:px-5 sm:py-4 flex items-center justify-between gap-3 cursor-pointer transition-all ${
          revealed
            ? 'border-amber-gold/45 shadow-[0_0_28px_rgba(246,184,86,0.12)]'
            : 'border-matte-ivory/10 hover:border-amber-gold/35'
        }`}
        style={{
          background: 'linear-gradient(135deg, #111216 0%, #090a0d 100%)',
        }}
      >
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <div className="relative h-14 w-14 sm:h-16 sm:w-16 rounded-2xl flex-shrink-0 overflow-hidden border border-matte-ivory/15 flex items-center justify-center bg-[#151720]">
            <svg
              className={`h-6 w-6 transition-colors ${
                isSpinningBlind && isPlaying
                  ? 'animate-vinyl-spin text-amber-gold'
                  : 'text-slate-400/70'
              }`}
              viewBox="0 0 48 48"
              fill="none"
              aria-hidden="true"
            >
              <circle
                cx="24"
                cy="24"
                r="20"
                stroke="currentColor"
                strokeWidth="1.5"
                opacity="0.45"
              />
              <circle
                cx="24"
                cy="24"
                r="13"
                stroke="currentColor"
                strokeWidth="1.5"
                opacity="0.65"
              />
              <circle cx="24" cy="24" r="5" fill="currentColor" opacity="0.85" />
            </svg>
            <img
              src={getTrackCoverUrl(blindTrack)}
              width={64}
              height={64}
              decoding="async"
              alt={revealed ? blindTrack.title : 'Blind listen cover'}
              className="absolute inset-0 h-full w-full object-cover transition-all duration-700"
              style={{ opacity: artOpacity, filter: `blur(${blurPx.toFixed(1)}px)` }}
            />
          </div>

          <div className="min-w-0 flex-1">
            <span className="text-[10px] font-mono font-bold uppercase tracking-widest text-slate-400">
              UNMARKED PRESSING · {yr}
            </span>
            <h3 className="text-sm sm:text-base font-extrabold text-white truncate mt-0.5">
              {revealed ? blindTrack.title : 'Blind Listen'}
            </h3>
            {revealed ? (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  if (room) navigate(`/playlist/${encodeURIComponent(room)}`);
                }}
                className="text-[11px] text-slate-400 hover:text-amber-gold truncate mt-0.5 block max-w-full text-left cursor-pointer transition-colors"
              >
                {room ? `${blindTrack.artist} · Enter ${room} →` : blindTrack.artist}
              </button>
            ) : (
              <p className="text-[11px] text-slate-400 truncate mt-0.5">
                {isSpinningBlind
                  ? `Spinning blind… revealing in ${remaining}s`
                  : 'Title & cover reveal after 30s'}
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2 flex-shrink-0">
          {!isSpinningBlind && !revealed && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                handlePlayBlind();
              }}
              aria-label="Play Blind Listen"
              className="inline-flex h-[42px] w-[42px] items-center justify-center rounded-full bg-matte-ivory text-obsidian-950 hover:bg-white active:scale-95 transition-all cursor-pointer"
            >
              <Play className="h-4 w-4 fill-current ml-0.5" aria-hidden="true" />
            </button>
          )}

          {isSpinningBlind && !revealed && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                setRevealed(true);
                setBlindMaskedTrackId(null);
                recordBlindReveal();
                triggerHaptic('success');
              }}
              className="rounded-full border border-white/12 bg-white/10 hover:bg-white/20 px-3.5 py-2 text-xs font-semibold text-slate-100 transition-colors cursor-pointer"
            >
              Reveal
            </button>
          )}

          {revealed && (
            <>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  triggerHaptic('light');
                  const added = toggleFavorite(blindTrack.id);
                  showToast(added ? 'Saved to Liked Songs' : 'Removed from Liked Songs');
                }}
                aria-label="Like revealed track"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-300 hover:bg-white/15 hover:text-rose-400 transition-colors cursor-pointer"
              >
                <Heart
                  className={`h-4 w-4 ${isFav ? 'fill-current text-rose-400' : ''}`}
                  aria-hidden="true"
                />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleDrawAnother();
                }}
                aria-label="Draw another blind track"
                title="Draw Another"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-300 hover:bg-white/15 hover:text-white transition-colors cursor-pointer"
              >
                <RefreshCw className="h-4 w-4" aria-hidden="true" />
              </button>
            </>
          )}
        </div>

        {isSpinningBlind && !revealed && (
          <div className="absolute inset-x-0 bottom-0 h-0.5 bg-white/5 overflow-hidden">
            <div
              className="h-full w-full origin-left bg-gradient-to-r from-amber-gold to-[#e07a38] transition-transform duration-500 will-change-transform"
              style={{ transform: `scaleX(${Math.max(0, Math.min(1, progressPct / 100))})` }}
            />
          </div>
        )}
      </div>
    </section>
  );
}
