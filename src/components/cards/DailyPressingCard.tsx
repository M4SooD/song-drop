import type { HydratedCatalog } from '@shared/types';
import { Heart, Pause, Play } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { getPrimaryRoom, getTrackCoverUrl, resolveTrackEraPlaylist } from '@/data/homeContexts';
import { triggerHaptic } from '@/services/telegram';
import { useLibraryStore } from '@/stores/libraryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';
import { isGlobalTrack, sampleRandomTracks, selectDailyPressing } from '@/workers/catalogEngine';

function getTodayUtcKey(): string {
  const d = new Date();
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

export function DailyPressingCard({ catalog }: { catalog: HydratedCatalog }) {
  const navigate = useNavigate();
  const showToast = useUiStore((s) => s.showToast);

  const pick = useMemo(
    () => selectDailyPressing(catalog.tracks, catalog.daily_ids),
    [catalog.tracks, catalog.daily_ids],
  );

  const track = pick?.track ?? null;
  const todayKey = getTodayUtcKey();

  const isStamped = useLibraryStore((s) => s.dailyStamps.includes(todayKey));
  const markDailyStamp = useLibraryStore((s) => s.markDailyStamp);
  const isFav = useLibraryStore((s) => (track ? s.favorites.includes(track.id) : false));
  const toggleFavorite = useLibraryStore((s) => s.toggleFavorite);

  const currentTrackId = usePlayerStore((s) => s.queue[s.currentIndex]?.id ?? null);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const currentTime = usePlayerStore((s) => s.currentTime);
  const duration = usePlayerStore((s) => s.duration);
  const playTracks = usePlayerStore((s) => s.playTracks);
  const togglePlay = usePlayerStore((s) => s.togglePlay);

  const isThisTrackActive = Boolean(track && currentTrackId === track.id);
  const isThisTrackPlaying = isThisTrackActive && isPlaying;

  const listenedSecRef = useRef(0);
  const lastTimeRef = useRef(0);
  const [stampProgress, setStampProgress] = useState(0);

  // Full-listen stamp tracker (>= 94% track position with >= 75% real accumulated playback)
  useEffect(() => {
    if (!track || !isThisTrackActive || isStamped) {
      setStampProgress(0);
      return;
    }
    const dur = duration > 10 ? duration : track.duration || 180;
    const delta = currentTime - lastTimeRef.current;
    if (isPlaying && delta > 0 && delta < 2.5) {
      listenedSecRef.current += delta;
    }
    lastTimeRef.current = currentTime;
    setStampProgress(Math.min(100, (currentTime / dur) * 100));

    if (currentTime >= Math.max(dur - 4, dur * 0.94) && listenedSecRef.current >= dur * 0.75) {
      if (markDailyStamp(todayKey)) {
        triggerHaptic('success');
        showToast('Daily Pressing stamped to your Passport!');
      }
    }
  }, [
    track,
    isThisTrackActive,
    isPlaying,
    currentTime,
    duration,
    isStamped,
    markDailyStamp,
    todayKey,
    showToast,
  ]);

  if (!pick || !track) return null;

  const room = getPrimaryRoom(track);
  const eraPl = resolveTrackEraPlaylist(track);
  const yrLabel = track.year ? String(track.year) : eraPl;
  const genre = track.genres[0] ?? '';
  const primaryArtist = track.artist.split(/[;,]/)[0]?.trim() || track.artist;

  const handlePlay = () => {
    if (isThisTrackActive) {
      void togglePlay();
      return;
    }
    triggerHaptic('medium');
    listenedSecRef.current = 0;
    lastTimeRef.current = 0;
    const followUpPool = room
      ? catalog.tracks.filter(
          (t) => isGlobalTrack(t) && t.id !== track.id && t.playlists.includes(room),
        )
      : catalog.tracks.filter((t) => isGlobalTrack(t) && t.id !== track.id);
    const followUp = sampleRandomTracks(followUpPool, 14);
    playTracks([track, ...followUp], 0, {
      sourceLabel: 'The Daily Pressing',
      sourcePlaylist: room,
    });
  };

  return (
    <section aria-label="The Daily Pressing">
      <div
        role="button"
        tabIndex={0}
        onClick={(e) => {
          if (!(e.target as HTMLElement).closest('button')) handlePlay();
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            handlePlay();
          }
        }}
        className="relative overflow-hidden rounded-[22px] border border-amber-gold/20 p-3.5 sm:px-5 sm:py-4 flex flex-col gap-3 cursor-pointer transition-colors hover:border-amber-gold/40 shadow-[inset_0_1px_0_rgba(255,255,255,0.06),0_14px_32px_-12px_rgba(0,0,0,0.72)]"
        style={{
          background:
            'radial-gradient(circle at 12% 18%, rgba(246, 184, 86, 0.13) 0%, transparent 52%), linear-gradient(155deg, rgba(18, 20, 29, 0.96) 0%, rgba(10, 11, 16, 0.98) 100%)',
        }}
      >
        {/* Top Header Strip */}
        <div className="flex items-center justify-between gap-2">
          <span className="text-[10px] font-mono font-bold uppercase tracking-widest text-amber-gold">
            THE DAILY PRESSING
          </span>
          <div className="flex items-center gap-2 flex-shrink-0">
            <span className="text-[10px] font-mono font-semibold text-slate-400">
              NO. {String(pick.issue).padStart(3, '0')}
            </span>
            <span
              title="Listen to the full track to stamp your Passport"
              className={`inline-flex items-center rounded-full px-2 py-0.5 text-[9px] font-bold uppercase tracking-wider border whitespace-nowrap ${
                isStamped
                  ? 'bg-amber-gold/15 border-amber-gold/40 text-amber-gold'
                  : 'bg-white/5 border-white/10 text-slate-400'
              }`}
            >
              {isStamped ? '✓ Stamped' : 'Stamp'}
            </span>
          </div>
        </div>

        {/* Focal Stage */}
        <div className="flex items-center justify-between gap-3 min-w-0">
          <div className="flex items-center gap-3.5 min-w-0 flex-1">
            <div className="h-14 w-14 sm:h-16 sm:w-16 rounded-2xl overflow-hidden flex-shrink-0 border border-matte-ivory/15 bg-obsidian-800 shadow-lg">
              <img
                src={getTrackCoverUrl(track)}
                width={64}
                height={64}
                loading="lazy"
                decoding="async"
                alt={track.title}
                className="h-full w-full object-cover"
              />
            </div>
            <div className="min-w-0 flex-1">
              <h3 className="text-base sm:text-lg font-extrabold text-white truncate leading-snug">
                {track.title}
              </h3>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  navigate(`/artist/${encodeURIComponent(primaryArtist)}`);
                }}
                className="mt-0.5 inline-flex items-center gap-1 max-w-full text-xs font-semibold text-slate-300 hover:text-amber-gold transition-colors cursor-pointer"
              >
                <span className="truncate">{track.artist}</span>
                <span className="opacity-55" aria-hidden="true">
                  ›
                </span>
              </button>
            </div>
          </div>

          <div className="flex items-center gap-2 flex-shrink-0">
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                triggerHaptic('light');
                const added = toggleFavorite(track.id);
                showToast(added ? 'Saved to Liked Songs' : 'Removed from Liked Songs');
              }}
              aria-label="Save Daily Pressing"
              className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-300 hover:bg-white/15 hover:text-rose-400 transition-colors"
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
                handlePlay();
              }}
              aria-label={isThisTrackPlaying ? 'Pause Daily Pressing' : 'Play Daily Pressing'}
              className={`inline-flex h-[42px] w-[42px] items-center justify-center rounded-full bg-matte-ivory text-obsidian-950 hover:bg-white active:scale-95 transition-all cursor-pointer ${
                isThisTrackPlaying ? 'ring-3 ring-amber-gold/30' : ''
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

        {/* 3-Column Editorial Liner-Note Credits */}
        <div className="grid grid-cols-[minmax(0,1.15fr)_auto_minmax(0,1.15fr)] pt-2.5 border-t border-white/8">
          {room && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                navigate(`/playlist/${encodeURIComponent(room)}`);
              }}
              className="group flex flex-col items-start gap-0.5 min-w-0 pr-2.5 text-left cursor-pointer"
            >
              <span className="text-[9px] font-bold uppercase tracking-widest text-slate-500">
                ROOM
              </span>
              <span className="inline-flex items-center gap-1 max-w-full text-[11.5px] font-bold text-amber-gold group-hover:text-white transition-colors">
                <span className="truncate">{room}</span>
                <span
                  className="text-[9.5px] opacity-50 group-hover:opacity-100"
                  aria-hidden="true"
                >
                  ↗
                </span>
              </span>
            </button>
          )}
          {eraPl && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                navigate(`/playlist/${encodeURIComponent(eraPl)}`);
              }}
              className="group flex flex-col items-start gap-0.5 min-w-0 px-3 border-l border-white/8 text-left cursor-pointer"
            >
              <span className="text-[9px] font-bold uppercase tracking-widest text-slate-500">
                YEAR
              </span>
              <span className="inline-flex items-center gap-1 text-[11.5px] font-bold text-slate-200 group-hover:text-white transition-colors">
                <span>{yrLabel}</span>
                <span
                  className="text-[9.5px] opacity-50 group-hover:opacity-100"
                  aria-hidden="true"
                >
                  ↗
                </span>
              </span>
            </button>
          )}
          {genre && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                navigate(`/genre/${encodeURIComponent(genre)}`);
              }}
              className="group flex flex-col items-start gap-0.5 min-w-0 pl-3 border-l border-white/8 text-left cursor-pointer"
            >
              <span className="text-[9px] font-bold uppercase tracking-widest text-slate-500">
                GENRE
              </span>
              <span className="inline-flex items-center gap-1 max-w-full text-[11.5px] font-bold text-slate-200 group-hover:text-white transition-colors">
                <span className="truncate">{genre}</span>
                <span
                  className="text-[9.5px] opacity-50 group-hover:opacity-100"
                  aria-hidden="true"
                >
                  ↗
                </span>
              </span>
            </button>
          )}
        </div>

        {/* Full-Listen Stamp Progress Bar */}
        {isThisTrackActive && !isStamped && stampProgress > 0 && (
          <div className="absolute inset-x-0 bottom-0 h-0.5 bg-white/5">
            <div
              className="h-full bg-gradient-to-r from-amber-gold to-amber-soft transition-all duration-500"
              style={{ width: `${stampProgress}%` }}
            />
          </div>
        )}
      </div>
    </section>
  );
}
