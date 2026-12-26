import type { HydratedCatalog, Track } from '@shared/types';
import { Heart, Pause, Play, RefreshCw, Share2 } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { getPrimaryRoom, getTrackCoverUrl } from '@/data/homeContexts';
import { audioEngine } from '@/services/audioEngine';
import {
  buildBlindQueue,
  markBlindTrackSeen,
  pickContrastBlindTrack,
  pickInitialBlindTrack,
  pickMatchingBlindTrack,
} from '@/services/blindListenEngine';
import { triggerHaptic } from '@/services/telegram';
import { useLibraryStore } from '@/stores/libraryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';
import { formatArtistList, isGlobalTrack, splitTrackArtists } from '@/workers/catalogEngine';

/** Isolated 4Hz countdown subtitle leaf so BlindListenCard stays at 0Hz re-renders */
function BlindCountdownSubtitle({ trackId }: { trackId: string }) {
  const remaining = usePlayerStore((s) => {
    if (s.queue[s.currentIndex]?.id !== trackId) return 30;
    return Math.max(0, 30 - Math.floor(Math.min(30, s.currentTime)));
  });

  return (
    <p className="text-[11px] text-amber-soft/90 truncate mt-0.5 tabular-nums">
      Spinning blind… revealing in {remaining}s
    </p>
  );
}

/** Isolated 4Hz GPU-composited progress bar leaf (scaleX only, zero layout/blur repaints) */
function BlindProgressBar({ trackId }: { trackId: string }) {
  const ratio = usePlayerStore((s) => {
    if (s.queue[s.currentIndex]?.id !== trackId) return 0;
    return Math.min(1, Math.max(0, s.currentTime / 30));
  });

  return (
    <div className="absolute inset-x-0 bottom-0 h-0.5 bg-white/5 overflow-hidden">
      <div
        className="h-full w-full origin-left bg-gradient-to-r from-amber-gold to-amber-soft transition-transform duration-300 will-change-transform"
        style={{ transform: `scaleX(${ratio})` }}
      />
    </div>
  );
}

export function BlindListenCard({ catalog }: { catalog: HydratedCatalog }) {
  const navigate = useNavigate();
  const showToast = useUiStore((s) => s.showToast);
  const blindMaskedTrackId = useUiStore((s) => s.blindMaskedTrackId);
  const setBlindMaskedTrackId = useUiStore((s) => s.setBlindMaskedTrackId);

  const globalPool = useMemo(
    () => catalog.tracks.filter((t) => isGlobalTrack(t) && Boolean(getPrimaryRoom(t))),
    [catalog.tracks],
  );

  const currentTrack = usePlayerStore((s) => s.queue[s.currentIndex] ?? null);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const sourceLabel = usePlayerStore((s) => s.sourceLabel);
  const playTracks = usePlayerStore((s) => s.playTracks);
  const togglePlay = usePlayerStore((s) => s.togglePlay);

  const [blindTrack, setBlindTrack] = useState<Track | null>(() => {
    if (blindMaskedTrackId && currentTrack?.id === blindMaskedTrackId) {
      return currentTrack;
    }
    const lib = useLibraryStore.getState();
    return pickInitialBlindTrack(globalPool, lib.tasteProfile.trackStats, lib.favorites);
  });
  const [revealed, setRevealed] = useState(false);
  const [drawSpinKey, setDrawSpinKey] = useState(0);

  // Sync with active Blind Listen track (e.g. Contrast Pivot or route return) or pick initial track
  useEffect(() => {
    if (blindMaskedTrackId && currentTrack?.id === blindMaskedTrackId) {
      if (blindTrack?.id !== currentTrack.id) {
        setBlindTrack(currentTrack);
      }
      if (revealed) setRevealed(false);
      return;
    }
    if (
      blindTrack &&
      currentTrack?.id === blindTrack.id &&
      sourceLabel === 'Blind Listen' &&
      !blindMaskedTrackId &&
      !revealed
    ) {
      setRevealed(true);
      return;
    }
    if (!blindTrack && globalPool.length > 0) {
      const lib = useLibraryStore.getState();
      setBlindTrack(pickInitialBlindTrack(globalPool, lib.tasteProfile.trackStats, lib.favorites));
    }
  }, [blindMaskedTrackId, currentTrack, sourceLabel, blindTrack, revealed, globalPool]);

  const isFav = useLibraryStore((s) => (blindTrack ? s.favorites.includes(blindTrack.id) : false));
  const toggleFavorite = useLibraryStore((s) => s.toggleFavorite);
  const recordBlindReveal = useLibraryStore((s) => s.recordBlindReveal);

  if (!blindTrack) return null;

  const isThisTrackActive = currentTrack?.id === blindTrack.id;
  const isThisTrackPlaying = isThisTrackActive && isPlaying;
  const isSpinningBlind = Boolean(
    isThisTrackActive && !revealed && blindMaskedTrackId === blindTrack.id,
  );

  const room = getPrimaryRoom(blindTrack);
  const yr = blindTrack.year || 'Archive';
  const formattedArtist = formatArtistList(blindTrack.artist);
  const artists = splitTrackArtists(blindTrack.artist);

  const handlePrimaryAction = () => {
    if (isThisTrackActive) {
      triggerHaptic('light');
      void togglePlay();
      return;
    }
    triggerHaptic('medium');
    const stats = useLibraryStore.getState().tasteProfile.trackStats;
    const blindQueue = buildBlindQueue(blindTrack, catalog.tracks, stats);
    if (!revealed) {
      markBlindTrackSeen(blindTrack.id);
      setBlindMaskedTrackId(blindTrack.id);
    }
    playTracks(blindQueue, 0, { sourceLabel: 'Blind Listen', sourcePlaylist: room });
  };

  const handleManualReveal = () => {
    setRevealed(true);
    setBlindMaskedTrackId(null);
    audioEngine.updateMediaSession(blindTrack, false);
    recordBlindReveal();
    triggerHaptic('success');
  };

  const handleDrawAnother = () => {
    if (!globalPool.length) return;
    triggerHaptic('light');
    setDrawSpinKey((k) => k + 1);
    markBlindTrackSeen(blindTrack.id);
    const lib = useLibraryStore.getState();
    const stats = lib.tasteProfile.trackStats;
    const smartNext = revealed
      ? pickMatchingBlindTrack(blindTrack, globalPool, stats)
      : pickContrastBlindTrack(blindTrack, globalPool, stats);
    const next = smartNext ?? pickInitialBlindTrack(globalPool, stats, lib.favorites);
    setBlindTrack(next);
    setRevealed(false);
  };

  const handleShareRevealed = async () => {
    triggerHaptic('light');
    const url = `${window.location.origin}/d/t/${encodeURIComponent(blindTrack.id)}`;
    const title = `${blindTrack.title} — ${formattedArtist}`;
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        await navigator.share({ title, text: `Discovered via Blind Listen: ${title}`, url });
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        showToast('Blind Listen link copied');
        return;
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
    }
    showToast('Could not copy link');
  };

  return (
    <section aria-label="Blind Listen" className="h-full">
      <article
        className={`relative h-full flex flex-col justify-center overflow-hidden rounded-3xl border p-4 sm:p-5 transition-colors ${
          revealed
            ? 'border-amber-gold/45 shadow-[0_0_28px_rgba(246,184,86,0.12)]'
            : isSpinningBlind
              ? 'border-amber-gold/30'
              : 'border-white/10 hover:border-amber-gold/30'
        }`}
        style={{
          background:
            'radial-gradient(ellipse 65% 90% at 6% 50%, rgba(246,184,86,0.08), transparent 60%), linear-gradient(135deg, #111216 0%, #090a0d 100%)',
        }}
      >
        <div className="flex items-center justify-between gap-3">
          {/* Stretched-link primary action (covers whole card, zero nested buttons!) */}
          <button
            type="button"
            onClick={handlePrimaryAction}
            aria-label={
              isThisTrackPlaying
                ? 'Pause Blind Listen'
                : revealed
                  ? `Play ${blindTrack.title} by ${formattedArtist}`
                  : 'Play Blind Listen'
            }
            className="flex items-center gap-3.5 min-w-0 flex-1 text-left cursor-pointer after:content-[''] after:absolute after:inset-0 after:z-10 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/75"
          >
            {/* Tactile Sleeve + Peeking Grooved Test-Pressing Vinyl Disc */}
            <div className="relative h-14 w-[68px] sm:h-16 sm:w-[76px] flex-shrink-0">
              <div
                aria-hidden="true"
                className="absolute right-0 top-1 h-12 w-12 sm:h-14 sm:w-14 transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
                style={{
                  transform: isThisTrackPlaying
                    ? 'translate3d(2px, 0, 0)'
                    : 'translate3d(-4px, 0, 0)',
                }}
              >
                <div
                  className="h-full w-full rounded-full border border-white/15 shadow-lg animate-vinyl-spin"
                  style={{
                    animationPlayState: isThisTrackPlaying ? 'running' : 'paused',
                    background:
                      'radial-gradient(circle,#f6b856 0%,#f6b856 17%,#171923 18%,#0c0e14 38%,#202433 39%,#0c0e14 66%,#1e2230 67%,#08090e 100%)',
                  }}
                />
              </div>

              <div className="relative z-10 h-14 w-14 sm:h-16 sm:w-16 rounded-xl sm:rounded-2xl overflow-hidden border border-matte-ivory/15 bg-[#151720] shadow-md flex items-center justify-center">
                <div
                  aria-hidden="true"
                  className={`absolute inset-0 flex items-center justify-center transition-opacity duration-700 ${
                    revealed ? 'opacity-0' : 'opacity-100'
                  }`}
                >
                  <span
                    className={`h-7 w-7 rounded-full border-2 flex items-center justify-center transition-colors ${
                      isSpinningBlind
                        ? 'border-amber-gold/70 bg-amber-gold/10'
                        : 'border-white/20 bg-white/[0.04]'
                    }`}
                  >
                    <span
                      className={`h-2 w-2 rounded-full ${
                        isSpinningBlind ? 'bg-amber-gold animate-pulse' : 'bg-slate-400/70'
                      }`}
                    />
                  </span>
                </div>

                <img
                  loading="lazy"
                  decoding="async"
                  src={getTrackCoverUrl(blindTrack)}
                  width={64}
                  height={64}
                  alt={revealed ? blindTrack.title : ''}
                  onError={(e) => {
                    const img = e.currentTarget;
                    if (!img.dataset.fallback) {
                      img.dataset.fallback = '1';
                      img.src = '/assets/logo.png?v=6';
                    }
                  }}
                  className={`h-full w-full object-cover transition-[opacity,transform] duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                    revealed ? 'opacity-100 scale-100' : 'opacity-0 scale-105'
                  }`}
                />
              </div>
            </div>

            <div className="min-w-0 flex-1">
              <span className="block whitespace-nowrap truncate text-[10px] leading-none font-mono font-bold uppercase tracking-[0.14em] text-amber-soft/85">
                <span className="sm:hidden">BLIND</span>
                <span className="hidden sm:inline">TEST PRESSING</span> · {yr}
              </span>
              <h2
                dir="auto"
                className="text-sm sm:text-base font-extrabold text-ivory-bright truncate mt-0.5"
              >
                {revealed ? blindTrack.title : 'Blind Listen'}
              </h2>
              {!revealed &&
                (isSpinningBlind ? (
                  <BlindCountdownSubtitle trackId={blindTrack.id} />
                ) : (
                  <p className="text-[11px] text-slate-400 truncate mt-0.5">
                    Title &amp; cover reveal after 30s
                  </p>
                ))}
            </div>
          </button>

          {/* Right Actions (pointer-events-none wrapper so idle Play circle lets taps reach stretched-link!) */}
          <div className="relative z-20 pointer-events-none flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
            {!isSpinningBlind && !revealed && (
              <span
                aria-hidden="true"
                className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-matte-ivory text-obsidian-950 shadow-md"
              >
                <Play className="h-4 w-4 fill-current ml-0.5" />
              </span>
            )}

            {isSpinningBlind && !revealed && (
              <>
                <button
                  type="button"
                  onClick={handlePrimaryAction}
                  aria-label={isThisTrackPlaying ? 'Pause Blind Listen' : 'Resume Blind Listen'}
                  className="relative pointer-events-auto inline-flex h-9 w-9 items-center justify-center rounded-full bg-matte-ivory text-obsidian-950 hover:bg-white active:scale-[0.96] transition-all cursor-pointer before:content-[''] before:absolute before:-inset-1"
                >
                  {isThisTrackPlaying ? (
                    <Pause className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                  ) : (
                    <Play className="h-3.5 w-3.5 fill-current ml-0.5" aria-hidden="true" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={handleManualReveal}
                  className="relative pointer-events-auto rounded-full border border-white/12 bg-white/10 hover:bg-white/20 active:scale-[0.96] px-3 py-2.5 text-xs leading-none font-bold text-slate-100 transition-all cursor-pointer before:content-[''] before:absolute before:-inset-y-1 before:-inset-x-0.5"
                >
                  Reveal
                </button>
              </>
            )}

            {revealed && (
              <>
                <button
                  type="button"
                  onClick={handlePrimaryAction}
                  aria-label={isThisTrackPlaying ? 'Pause revealed track' : 'Play revealed track'}
                  className="relative pointer-events-auto inline-flex h-9 w-9 items-center justify-center rounded-full bg-matte-ivory text-obsidian-950 hover:bg-white active:scale-[0.96] transition-all cursor-pointer before:content-[''] before:absolute before:-inset-1"
                >
                  {isThisTrackPlaying ? (
                    <Pause className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                  ) : (
                    <Play className="h-3.5 w-3.5 fill-current ml-0.5" aria-hidden="true" />
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    const added = toggleFavorite(blindTrack.id);
                    showToast(added ? 'Saved to Liked Songs' : 'Removed from Liked Songs');
                  }}
                  aria-label="Like revealed track"
                  aria-pressed={isFav}
                  className="relative pointer-events-auto inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-300 hover:bg-white/15 hover:text-rose-400 active:scale-[0.96] transition-all cursor-pointer before:content-[''] before:absolute before:-inset-1"
                >
                  <Heart
                    className={`h-4 w-4 ${isFav ? 'fill-current text-rose-400' : ''}`}
                    aria-hidden="true"
                  />
                </button>
                <button
                  type="button"
                  onClick={() => void handleShareRevealed()}
                  aria-label="Share revealed track"
                  className="relative pointer-events-auto inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-300 hover:bg-white/15 hover:text-amber-gold active:scale-[0.96] transition-all cursor-pointer before:content-[''] before:absolute before:-inset-1"
                >
                  <Share2 className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={handleDrawAnother}
                  aria-label="Draw another blind track"
                  title="Draw Another"
                  className="relative pointer-events-auto inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-300 hover:bg-white/15 hover:text-white active:scale-[0.96] transition-all cursor-pointer before:content-[''] before:absolute before:-inset-1"
                >
                  <RefreshCw
                    key={drawSpinKey}
                    className={`h-4 w-4 ${drawSpinKey > 0 ? 'spin-once' : ''}`}
                    aria-hidden="true"
                  />
                </button>
              </>
            )}
          </div>
        </div>

        {/* Clean Organized Clickable Artist & Room Liner-Note Bar after Reveal (Mobile + Desktop) */}
        {revealed && (
          <div className="hero-swap-in relative z-20 mt-3 pt-2.5 border-t border-white/[0.08] flex items-center justify-between gap-2 text-[11px]">
            <div dir="auto" className="min-w-0 truncate text-slate-300 font-semibold -my-1.5">
              {artists.map((artistName, i) => (
                <span key={artistName}>
                  {i > 0 && <span className="text-slate-400">, </span>}
                  <button
                    type="button"
                    aria-label={`View artist ${artistName}`}
                    onClick={() => {
                      triggerHaptic('light');
                      navigate(`/artist/${encodeURIComponent(artistName)}`);
                    }}
                    className="py-1.5 hover:text-amber-gold transition-colors cursor-pointer"
                  >
                    {artistName}
                  </button>
                </span>
              ))}
            </div>
            {room && (
              <button
                type="button"
                aria-label={`Open ${room} room`}
                onClick={() => {
                  triggerHaptic('light');
                  navigate(`/playlist/${encodeURIComponent(room)}`);
                }}
                className="relative inline-flex items-center gap-1 rounded-full border border-amber-gold/30 bg-amber-gold/10 px-2.5 py-1 text-[10.5px] leading-none font-bold text-amber-soft hover:bg-amber-gold/20 transition-colors whitespace-nowrap flex-shrink-0 cursor-pointer before:content-[''] before:absolute before:-inset-y-2 before:-inset-x-1"
              >
                <span>{room}</span>
                <span aria-hidden="true">↗</span>
              </button>
            )}
          </div>
        )}

        {isSpinningBlind && !revealed && <BlindProgressBar trackId={blindTrack.id} />}
      </article>
    </section>
  );
}
