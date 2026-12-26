import type { HydratedCatalog } from '@shared/types';
import { Heart, Pause, Play, Share2 } from 'lucide-react';
import { useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router';
import { getPrimaryRoom, getTrackCoverUrl, resolveTrackEraPlaylist } from '@/data/homeContexts';
import { audioEngine } from '@/services/audioEngine';
import { triggerHaptic } from '@/services/telegram';
import { useLibraryStore } from '@/stores/libraryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';
import {
  computeEchoesTracks,
  formatArtistList,
  selectDailyPressing,
  splitTrackArtists,
} from '@/workers/catalogEngine';

function formatUtcKey(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function getTodayUtcKey(): string {
  return formatUtcKey(new Date());
}

function computeCurrentUtcStreak(stamps: string[], todayKey: string): number {
  if (!stamps.length) return 0;
  const set = new Set(stamps);
  const now = new Date();
  let cursor = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  if (!set.has(todayKey)) {
    cursor = new Date(cursor.getTime() - 86_400_000);
    if (!set.has(formatUtcKey(cursor))) return 0;
  }
  let streak = 0;
  while (set.has(formatUtcKey(cursor))) {
    streak += 1;
    cursor = new Date(cursor.getTime() - 86_400_000);
  }
  return streak;
}

/** Isolated 4Hz GPU-composited progress bar leaf so DailyPressingCard stays at 0Hz re-renders */
function DailyStampProgressBar({
  trackId,
  fallbackDur,
  isStamped,
}: {
  trackId: string;
  fallbackDur: number;
  isStamped: boolean;
}) {
  const pct = usePlayerStore((s) => {
    if (isStamped || s.queue[s.currentIndex]?.id !== trackId) return 0;
    const dur = s.duration > 10 ? s.duration : fallbackDur || 180;
    return Math.min(100, (s.currentTime / dur) * 100);
  });

  if (pct <= 0) return null;
  return (
    <div className="absolute inset-x-0 bottom-0 h-0.5 bg-white/5 overflow-hidden">
      <div
        className="h-full w-full origin-left bg-gradient-to-r from-amber-gold to-amber-soft transition-transform duration-300 will-change-transform"
        style={{ transform: `scaleX(${pct / 100})` }}
      />
    </div>
  );
}

/** Isolated interactive Stamp badge showing live percentage while pressing */
function DailyStampBadge({
  trackId,
  fallbackDur,
  isStamped,
  onClick,
}: {
  trackId: string;
  fallbackDur: number;
  isStamped: boolean;
  onClick: () => void;
}) {
  const pct = usePlayerStore((s) => {
    if (isStamped || !s.isPlaying || s.queue[s.currentIndex]?.id !== trackId) return 0;
    const dur = s.duration > 10 ? s.duration : fallbackDur || 180;
    return Math.min(99, Math.floor((s.currentTime / dur) * 100));
  });

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={
        isStamped
          ? 'Daily Pressing stamped — open Vinyl Passport'
          : 'Listen to 90% of today’s pressing to stamp your Passport'
      }
      className={`relative inline-flex items-center rounded-full px-2.5 py-1 text-[10px] leading-none font-bold uppercase tracking-wider border whitespace-nowrap transition-colors active:scale-[0.96] cursor-pointer before:content-[''] before:absolute before:-inset-y-2 before:-inset-x-1.5 ${
        isStamped
          ? 'wax-stamp-press bg-amber-gold/15 border-amber-gold/45 text-amber-gold hover:bg-amber-gold/25'
          : pct > 0
            ? 'bg-amber-gold/10 border-amber-gold/30 text-amber-soft tabular-nums'
            : 'bg-white/[0.06] border-white/12 text-slate-300 hover:bg-white/12 hover:text-white'
      }`}
    >
      {isStamped ? '✓ Stamped' : pct > 0 ? `Pressing · ${pct}%` : 'Stamp'}
    </button>
  );
}

export function DailyPressingCard({ catalog }: { catalog: HydratedCatalog }) {
  const navigate = useNavigate();
  const showToast = useUiStore((s) => s.showToast);
  const setProfileSheetOpen = useUiStore((s) => s.setProfileSheetOpen);

  const pick = useMemo(
    () => selectDailyPressing(catalog.tracks, catalog.daily_ids),
    [catalog.tracks, catalog.daily_ids],
  );

  const track = pick?.track ?? null;
  const todayKey = getTodayUtcKey();

  const dailyStamps = useLibraryStore((s) => s.dailyStamps);
  const isStamped = dailyStamps.includes(todayKey);
  const currentStreak = useMemo(
    () => computeCurrentUtcStreak(dailyStamps, todayKey),
    [dailyStamps, todayKey],
  );
  const isFav = useLibraryStore((s) => (track ? s.favorites.includes(track.id) : false));
  const toggleFavorite = useLibraryStore((s) => s.toggleFavorite);

  const currentTrackId = usePlayerStore((s) => s.queue[s.currentIndex]?.id ?? null);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const playTracks = usePlayerStore((s) => s.playTracks);
  const togglePlay = usePlayerStore((s) => s.togglePlay);

  const isThisTrackActive = Boolean(track && currentTrackId === track.id);
  const isThisTrackPlaying = isThisTrackActive && isPlaying;

  // Idle-warm today's Daily Pressing into Cloudflare Edge Cache (0 audio bytes to user)
  useEffect(() => {
    if (!track) return;
    const t = setTimeout(() => {
      audioEngine.warmStream(track);
    }, 1400);
    return () => clearTimeout(t);
  }, [track]);

  if (!pick || !track) return null;

  const room = getPrimaryRoom(track);
  const eraPl = resolveTrackEraPlaylist(track);
  const hasValidEra = Boolean(eraPl && (catalog.playlists[eraPl] ?? 0) > 0);
  const yrLabel = track.year ? String(track.year) : eraPl;
  const genre = track.genres[0] ?? '';
  const primaryArtist = splitTrackArtists(track.artist)[0] || track.artist;
  const formattedArtist = formatArtistList(track.artist);

  const handleShare = async () => {
    triggerHaptic('light');
    const url = `${window.location.origin}/d/t/${encodeURIComponent(track.id)}`;
    const shareTitle = `${track.title} — ${formattedArtist}`;
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        await navigator.share({
          title: shareTitle,
          text: `The Daily Pressing No. ${String(pick.issue).padStart(3, '0')}: ${shareTitle}`,
          url,
        });
        return;
      }
      if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(url);
        showToast('Daily Pressing link copied');
        return;
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
    }
    showToast('Could not copy link');
  };

  const handlePlay = () => {
    if (isThisTrackActive) {
      void togglePlay();
      return;
    }
    triggerHaptic('medium');
    const trackStats = useLibraryStore.getState().tasteProfile.trackStats;
    const followUp = computeEchoesTracks(track, catalog.tracks, trackStats, 14).filter(
      (t) => t.id !== track.id,
    );
    playTracks([track, ...followUp], 0, {
      sourceLabel: 'The Daily Pressing',
      sourcePlaylist: room,
    });
  };

  return (
    <section aria-label="The Daily Pressing" className="h-full">
      <article
        className="relative h-full overflow-hidden rounded-3xl border border-amber-gold/22 p-4 sm:p-5 flex flex-col justify-between gap-3.5 transition-colors hover:border-amber-gold/40 shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_16px_36px_-14px_rgba(0,0,0,0.75)]"
        style={{
          background:
            'radial-gradient(circle at 12% 18%, rgba(246, 184, 86, 0.14) 0%, transparent 52%), linear-gradient(155deg, rgba(18, 20, 29, 0.96) 0%, rgba(10, 11, 16, 0.98) 100%)',
        }}
      >
        {/* Top Header Strip */}
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] leading-none font-mono font-bold uppercase tracking-[0.16em] sm:tracking-[0.2em] text-amber-gold truncate">
            <span className="hidden min-[400px]:inline">THE </span>DAILY PRESSING
          </span>
          <div className="flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
            <span className="text-[10px] leading-none font-mono font-semibold text-slate-400 tabular-nums">
              NO. {String(pick.issue).padStart(3, '0')}
            </span>
            {currentStreak >= 1 && (
              <span
                title={`${currentStreak}-day streak`}
                className="inline-flex items-center gap-0.5 rounded-full border border-amber-gold/35 bg-amber-gold/12 px-2 py-0.5 text-[10px] leading-none font-mono font-bold text-amber-gold tabular-nums whitespace-nowrap"
              >
                <span aria-hidden="true">🔥</span>
                <span>{currentStreak}d</span>
                <span className="sr-only"> streak</span>
              </span>
            )}
            <button
              type="button"
              onClick={() => void handleShare()}
              aria-label="Share Daily Pressing"
              className="relative inline-flex h-6 w-6 items-center justify-center rounded-full border border-white/10 bg-white/[0.05] text-slate-300 hover:bg-white/15 hover:text-amber-gold active:scale-[0.96] transition-all cursor-pointer before:content-[''] before:absolute before:-inset-2"
            >
              <Share2 className="h-3 w-3" aria-hidden="true" />
            </button>
            <DailyStampBadge
              trackId={track.id}
              fallbackDur={track.duration || 180}
              isStamped={isStamped}
              onClick={() => {
                triggerHaptic('light');
                if (isStamped) {
                  setProfileSheetOpen(true);
                } else {
                  showToast("Listen to 90% of today's pressing to earn your wax seal");
                }
              }}
            />
          </div>
        </div>

        {!isStamped && dailyStamps.length === 0 && (
          <p className="text-[10px] font-mono text-amber-soft/75">
            Spin 90% to earn today’s Passport wax seal
          </p>
        )}

        {/* Vinyl-Sleeve Focal Stage (Zero Nested Buttons) */}
        <div className="flex items-center justify-between gap-3 min-w-0">
          <div className="flex items-center gap-3 sm:gap-4 min-w-0 flex-1">
            {/* Larger Vinyl Sleeve (72-84px) + Peeking Spinning Disc */}
            <button
              type="button"
              onClick={handlePlay}
              aria-label={isThisTrackPlaying ? `Pause ${track.title}` : `Play ${track.title}`}
              className="group relative flex-shrink-0 w-[82px] h-[72px] sm:w-[96px] sm:h-[84px] text-left cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/75 rounded-xl sm:rounded-2xl"
            >
              <span
                aria-hidden="true"
                className="pointer-events-none absolute right-0 top-1 h-[64px] w-[64px] sm:h-[74px] sm:w-[74px] transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
                style={{
                  transform: isThisTrackPlaying
                    ? 'translate3d(2px, 0, 0)'
                    : 'translate3d(-6px, 0, 0)',
                }}
              >
                <span
                  className="block h-full w-full rounded-full border border-white/20 shadow-lg animate-vinyl-spin"
                  style={{
                    animationPlayState: isThisTrackPlaying ? 'running' : 'paused',
                    background:
                      'radial-gradient(circle,#f6b856 0%,#f6b856 18%,#1b1e29 19%,#0d0f16 38%,#232736 39%,#0d0f16 66%,#232736 67%,#0a0c12 100%)',
                  }}
                />
              </span>
              <span className="relative z-10 block h-[72px] w-[72px] sm:h-[84px] sm:w-[84px] rounded-xl sm:rounded-2xl overflow-hidden border border-matte-ivory/18 bg-obsidian-800 shadow-xl">
                <img
                  src={getTrackCoverUrl(track)}
                  width={84}
                  height={84}
                  loading="eager"
                  decoding="async"
                  alt={track.title}
                  onError={(e) => {
                    const img = e.currentTarget;
                    if (!img.dataset.fallback) {
                      img.dataset.fallback = '1';
                      img.src = '/assets/logo.png?v=6';
                    }
                  }}
                  className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                />
              </span>
            </button>

            <div className="min-w-0 flex-1">
              <h2
                dir="auto"
                className="text-base sm:text-lg font-extrabold text-ivory-bright truncate leading-snug"
              >
                {track.title}
              </h2>
              <button
                type="button"
                aria-label={`View artist ${primaryArtist}`}
                onClick={() => navigate(`/artist/${encodeURIComponent(primaryArtist)}`)}
                className="relative mt-0.5 inline-flex items-center gap-1 max-w-full text-xs font-semibold leading-snug text-slate-300 hover:text-amber-gold transition-colors cursor-pointer before:content-[''] before:absolute before:-inset-y-2 before:-inset-x-1"
              >
                <span dir="auto" className="truncate">
                  {formattedArtist}
                </span>
                <span className="leading-none opacity-60 flex-shrink-0" aria-hidden="true">
                  ›
                </span>
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-shrink-0">
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                const added = toggleFavorite(track.id);
                showToast(added ? 'Saved to Liked Songs' : 'Removed from Liked Songs');
              }}
              aria-label="Save Daily Pressing"
              aria-pressed={isFav}
              className="relative inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-300 hover:bg-white/15 hover:text-rose-400 active:scale-[0.96] transition-all cursor-pointer before:content-[''] before:absolute before:-inset-1"
            >
              <Heart
                className={`h-4 w-4 ${isFav ? 'fill-current text-rose-400' : ''}`}
                aria-hidden="true"
              />
            </button>
            <button
              type="button"
              onClick={handlePlay}
              aria-label={isThisTrackPlaying ? 'Pause Daily Pressing' : 'Play Daily Pressing'}
              className={`inline-flex h-[42px] w-[42px] items-center justify-center rounded-full bg-matte-ivory text-obsidian-950 hover:bg-white active:scale-[0.96] transition-all cursor-pointer shadow-lg ${
                isThisTrackPlaying ? 'ring-2 ring-amber-gold/50' : ''
              }`}
            >
              {isThisTrackPlaying ? (
                <Pause className="h-4 w-4 fill-current" aria-hidden="true" />
              ) : (
                <Play className="h-4 w-4 fill-current ml-0.5" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>

        {/* 3-Column Editorial Liner-Note Credits (WCAG AA contrast + 40px tap targets) */}
        <div className="grid grid-cols-[minmax(0,1.15fr)_auto_minmax(0,1.15fr)] pt-3 border-t border-white/[0.08]">
          {room && (
            <button
              type="button"
              aria-label={`Open ${room} room`}
              onClick={() => navigate(`/playlist/${encodeURIComponent(room)}`)}
              className="group flex flex-col items-start gap-1 min-w-0 pr-2.5 py-1.5 -my-1.5 text-left cursor-pointer"
            >
              <span className="text-[10px] leading-none font-mono font-bold uppercase tracking-[0.14em] text-slate-400">
                ROOM
              </span>
              <span className="inline-flex items-center gap-1 max-w-full text-[11.5px] leading-tight font-bold text-amber-gold group-hover:text-white transition-colors">
                <span className="truncate">{room}</span>
                <span
                  className="text-[10px] leading-none opacity-65 group-hover:opacity-100 flex-shrink-0"
                  aria-hidden="true"
                >
                  ↗
                </span>
              </span>
            </button>
          )}
          {yrLabel &&
            (hasValidEra ? (
              <button
                type="button"
                aria-label={`Open ${eraPl} era`}
                onClick={() => navigate(`/playlist/${encodeURIComponent(eraPl)}`)}
                className="group flex flex-col items-start gap-1 min-w-0 px-3 py-1.5 -my-1.5 border-l border-white/[0.08] text-left cursor-pointer"
              >
                <span className="text-[10px] leading-none font-mono font-bold uppercase tracking-[0.14em] text-slate-400">
                  YEAR
                </span>
                <span className="inline-flex items-center gap-1 text-[11.5px] leading-tight font-bold text-slate-200 group-hover:text-white transition-colors tabular-nums">
                  <span>{yrLabel}</span>
                  <span
                    className="text-[10px] leading-none opacity-65 group-hover:opacity-100"
                    aria-hidden="true"
                  >
                    ↗
                  </span>
                </span>
              </button>
            ) : (
              <div className="flex flex-col items-start gap-1 min-w-0 px-3 py-1.5 -my-1.5 border-l border-white/[0.08] text-left">
                <span className="text-[10px] leading-none font-mono font-bold uppercase tracking-[0.14em] text-slate-400">
                  YEAR
                </span>
                <span className="text-[11.5px] leading-tight font-bold text-slate-300 tabular-nums">
                  {yrLabel}
                </span>
              </div>
            ))}
          {genre && (
            <button
              type="button"
              aria-label={`Browse ${genre} genre`}
              onClick={() => navigate(`/genre/${encodeURIComponent(genre)}`)}
              className="group flex flex-col items-start gap-1 min-w-0 pl-3 py-1.5 -my-1.5 border-l border-white/[0.08] text-left cursor-pointer"
            >
              <span className="text-[10px] leading-none font-mono font-bold uppercase tracking-[0.14em] text-slate-400">
                GENRE
              </span>
              <span className="inline-flex items-center gap-1 max-w-full text-[11.5px] leading-tight font-bold text-slate-200 group-hover:text-white transition-colors">
                <span className="truncate">{genre}</span>
                <span
                  className="text-[10px] leading-none opacity-65 group-hover:opacity-100 flex-shrink-0"
                  aria-hidden="true"
                >
                  ↗
                </span>
              </span>
            </button>
          )}
        </div>

        {/* Isolated 4Hz GPU Progress Bar */}
        <DailyStampProgressBar
          trackId={track.id}
          fallbackDur={track.duration || 180}
          isStamped={isStamped}
        />
      </article>
    </section>
  );
}
