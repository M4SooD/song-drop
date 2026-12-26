import type { Track } from '@shared/types';
import { useWindowVirtualizer } from '@tanstack/react-virtual';
import { Heart, ListPlus, ListStart, Pause, Play, X } from 'lucide-react';
import {
  type MutableRefObject,
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useNavigate } from 'react-router';
import { FALLBACK_COVER, getTrackCoverUrl } from '@/data/homeContexts';
import { triggerHaptic } from '@/services/telegram';
import { useLibraryStore } from '@/stores/libraryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';
import { splitTrackArtists } from '@/workers/catalogEngine';

interface VirtualTrackListProps {
  tracks: Track[];
  sourceLabel?: string;
  sourcePlaylist?: string;
  emptyMessage?: string;
  onEmptyReset?: () => void;
  onTrackSelect?: (track: Track, index: number) => void;
  onRemoveTrack?: (track: Track) => void;
  scrollToIndexRef?: MutableRefObject<((index: number) => void) | null>;
}

interface VirtualTrackRowProps {
  track: Track;
  index: number;
  active: boolean;
  spinning: boolean;
  fav: boolean;
  onPlayRow: (track: Track, index: number, active: boolean) => void;
  onPlayNextRow: (track: Track) => void;
  onAddToPlaylistRow: (track: Track) => void;
  onToggleFavoriteRow: (track: Track) => void;
  onNavigateArtist: (artistName: string) => void;
  onRemoveTrack?: (track: Track) => void;
}

const VirtualTrackRow = memo(function VirtualTrackRow({
  track,
  index,
  active,
  spinning,
  fav,
  onPlayRow,
  onPlayNextRow,
  onAddToPlaylistRow,
  onToggleFavoriteRow,
  onNavigateArtist,
  onRemoveTrack,
}: VirtualTrackRowProps) {
  const artistList = useMemo(() => splitTrackArtists(track.artist), [track.artist]);
  const hasDur = Boolean(track.duration_formatted && track.duration_formatted !== '0:00');
  const trackNum = String(index + 1).padStart(2, '0');

  return (
    <div
      className={`group relative flex items-center gap-2 sm:gap-3 px-2 sm:px-2.5 py-2.5 transition-colors border-b ${
        active
          ? 'rounded-2xl border-transparent ring-1 ring-inset ring-amber-gold/30 bg-amber-gold/[0.08] shadow-[0_8px_24px_-12px_rgba(246,184,86,0.35)]'
          : 'rounded-xl border-white/[0.06] hover:bg-white/[0.04]'
      }`}
    >
      {/* Primary stretched-link button for WCAG 4.1.2 (zero nested interactive buttons) */}
      <button
        type="button"
        onClick={() => onPlayRow(track, index, active)}
        aria-label={
          spinning
            ? `Pause ${track.title} by ${track.artist}`
            : `Play ${track.title} by ${track.artist}`
        }
        className="absolute inset-0 z-10 rounded-xl cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60"
      />

      {/* Subtle Desktop Vinyl Track Number */}
      <span
        aria-hidden="true"
        className={`hidden sm:inline-block w-6 text-right text-[11px] font-mono tabular-nums flex-shrink-0 pointer-events-none ${
          active ? 'text-amber-gold font-bold' : 'text-slate-500'
        }`}
      >
        {trackNum}
      </span>

      {/* Cover + Active EQ / Hover Play */}
      <div className="relative h-11 w-11 rounded-xl overflow-hidden flex-shrink-0 border border-white/10 bg-obsidian-800 pointer-events-none">
        <img
          loading="lazy"
          decoding="async"
          width={44}
          height={44}
          src={getTrackCoverUrl(track)}
          alt=""
          onError={(e) => {
            const img = e.currentTarget;
            if (!img.dataset.fallback) {
              img.dataset.fallback = '1';
              img.src = FALLBACK_COVER;
            }
          }}
          className="h-full w-full object-cover"
        />
        <div
          className={`absolute inset-0 flex items-center justify-center bg-black/55 transition-opacity ${
            active ? 'opacity-100' : 'opacity-0 group-hover:opacity-100'
          }`}
        >
          {spinning ? (
            <span
              aria-hidden="true"
              className="inline-flex items-end gap-[2.5px] h-3.5 group-hover:hidden"
            >
              <span
                className="mini-eq-bar w-[2.5px] h-full rounded-full bg-amber-gold"
                style={{ animationDelay: '0ms' }}
              />
              <span
                className="mini-eq-bar w-[2.5px] h-full rounded-full bg-amber-gold"
                style={{ animationDelay: '160ms' }}
              />
              <span
                className="mini-eq-bar w-[2.5px] h-full rounded-full bg-amber-gold"
                style={{ animationDelay: '320ms' }}
              />
            </span>
          ) : null}
          {spinning ? (
            <Pause
              className="hidden group-hover:block h-4 w-4 text-amber-gold fill-current"
              aria-hidden="true"
            />
          ) : (
            <Play className="h-4 w-4 text-white fill-current ml-0.5" aria-hidden="true" />
          )}
        </div>
      </div>

      {/* Title + Artist/Year/Duration Metadata */}
      <div className="min-w-0 flex-1 pointer-events-none">
        <div
          dir="auto"
          className={`text-[13px] sm:text-sm font-bold truncate leading-snug ${
            active ? 'text-amber-gold' : 'text-ivory-bright'
          }`}
        >
          {track.title}
        </div>
        <div
          dir="auto"
          className="text-[11px] text-slate-400 truncate flex items-center gap-1 mt-0.5"
        >
          <span className="min-w-0 truncate">
            {artistList.map((artistName, aIdx) => (
              <span key={artistName}>
                {aIdx > 0 && <span className="text-slate-400">, </span>}
                <button
                  type="button"
                  onClick={() => onNavigateArtist(artistName)}
                  className="relative z-20 pointer-events-auto rounded hover:text-amber-gold hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 transition-colors cursor-pointer"
                >
                  {artistName}
                </button>
              </span>
            ))}
          </span>
          {track.year && (
            <span className="text-slate-400 flex-shrink-0 font-mono text-[10px] tabular-nums">
              · {track.year}
            </span>
          )}
          {hasDur && (
            <span className="sm:hidden text-slate-400 flex-shrink-0 font-mono text-[10px] tabular-nums">
              · {track.duration_formatted}
            </span>
          )}
        </div>
      </div>

      {/* Desktop Duration + Comfortable 40px-hit Action Buttons */}
      <div className="relative z-20 flex items-center gap-0.5 sm:gap-1 flex-shrink-0">
        {hasDur && (
          <span className="hidden sm:inline text-[11px] font-mono text-slate-400 tabular-nums mr-1.5 pointer-events-none">
            {track.duration_formatted}
          </span>
        )}

        <button
          type="button"
          onClick={() => onPlayNextRow(track)}
          aria-label={`Play ${track.title} next`}
          title="Play Next"
          className="relative hidden sm:inline-flex h-9 w-9 items-center justify-center rounded-full text-slate-400 sm:opacity-0 sm:group-hover:opacity-100 sm:group-focus-within:opacity-100 hover:bg-white/10 hover:text-amber-gold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 transition-all cursor-pointer before:content-[''] before:absolute before:-inset-0.5"
        >
          <ListStart className="h-4 w-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={() => onAddToPlaylistRow(track)}
          aria-label={`Add ${track.title} to playlist`}
          title="Add to playlist"
          className="relative inline-flex h-9 w-9 items-center justify-center rounded-full text-slate-400 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 transition-colors cursor-pointer before:content-[''] before:absolute before:-inset-0.5"
        >
          <ListPlus className="h-4 w-4" aria-hidden="true" />
        </button>

        <button
          type="button"
          onClick={() => onToggleFavoriteRow(track)}
          aria-label={fav ? `Unlike ${track.title}` : `Like ${track.title}`}
          aria-pressed={fav}
          className={`relative inline-flex h-9 w-9 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 transition-colors cursor-pointer before:content-[''] before:absolute before:-inset-0.5 ${
            fav
              ? 'text-rose-400 hover:bg-rose-400/10'
              : 'text-slate-400 hover:bg-white/10 hover:text-white'
          }`}
        >
          <Heart className={`h-4 w-4 ${fav ? 'fill-current' : ''}`} aria-hidden="true" />
        </button>

        {onRemoveTrack && (
          <button
            type="button"
            onClick={() => {
              triggerHaptic('light');
              onRemoveTrack(track);
            }}
            aria-label={`Remove ${track.title} from playlist`}
            title="Remove from playlist"
            className="relative inline-flex h-9 w-9 items-center justify-center rounded-full text-slate-400 hover:bg-red-500/15 hover:text-red-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 transition-colors cursor-pointer before:content-[''] before:absolute before:-inset-0.5"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        )}
      </div>
    </div>
  );
});

/**
 * Window-virtualized Hairline Vinyl-Sleeve Track List powered by @tanstack/react-virtual.
 * - Zero nested interactive elements (WCAG 4.1.2 stretched-button + independent z-20 artist/action controls).
 * - Memoized rows & parent-scoped ResizeObserver (0Hz re-renders on audio currentTime ticks).
 */
export const VirtualTrackList = memo(function VirtualTrackList({
  tracks,
  sourceLabel = '',
  sourcePlaylist = '',
  emptyMessage = 'No tracks found.',
  onEmptyReset,
  onTrackSelect,
  onRemoveTrack,
  scrollToIndexRef,
}: VirtualTrackListProps) {
  const navigate = useNavigate();
  const listRef = useRef<HTMLDivElement | null>(null);
  const [scrollMargin, setScrollMargin] = useState(0);

  const currentTrackId = usePlayerStore((s) => s.queue[s.currentIndex]?.id ?? null);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const playTracks = usePlayerStore((s) => s.playTracks);
  const playNext = usePlayerStore((s) => s.playNext);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const favorites = useLibraryStore((s) => s.favorites);
  const favoriteSet = useMemo(() => new Set(favorites), [favorites]);
  const toggleFavorite = useLibraryStore((s) => s.toggleFavorite);
  const openAddToPlaylist = useUiStore((s) => s.openAddToPlaylist);
  const showToast = useUiStore((s) => s.showToast);

  const hasTracks = tracks.length > 0;

  useLayoutEffect(() => {
    if (!hasTracks) return;
    const el = listRef.current;
    if (!el) return;
    let rafId = 0;
    const measure = () => {
      const top = el.getBoundingClientRect().top + window.scrollY;
      const next = Number.isFinite(top) ? Math.max(0, Math.round(top)) : el.offsetTop;
      setScrollMargin((prev) => (prev === next ? prev : next));
    };
    const scheduleMeasure = () => {
      if (rafId) cancelAnimationFrame(rafId);
      rafId = requestAnimationFrame(measure);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(scheduleMeasure);
    if (el.parentElement) ro.observe(el.parentElement);
    window.addEventListener('resize', scheduleMeasure, { passive: true });
    return () => {
      if (rafId) cancelAnimationFrame(rafId);
      ro.disconnect();
      window.removeEventListener('resize', scheduleMeasure);
    };
  }, [hasTracks]);

  const virtualizer = useWindowVirtualizer({
    count: tracks.length,
    estimateSize: () => 64,
    overscan: 6,
    scrollMargin,
  });

  useEffect(() => {
    if (!scrollToIndexRef) return;
    scrollToIndexRef.current = (idx: number) => {
      if (idx >= 0 && idx < tracks.length) {
        virtualizer.scrollToIndex(idx, { align: 'center', behavior: 'smooth' });
      }
    };
    return () => {
      scrollToIndexRef.current = null;
    };
  }, [scrollToIndexRef, virtualizer, tracks.length]);

  const handlePlayRow = useCallback(
    (track: Track, index: number, active: boolean) => {
      triggerHaptic('light');
      if (active) {
        void togglePlay();
        return;
      }
      if (onTrackSelect) {
        onTrackSelect(track, index);
      } else {
        playTracks(tracks, index, { sourceLabel, sourcePlaylist });
      }
    },
    [togglePlay, onTrackSelect, playTracks, tracks, sourceLabel, sourcePlaylist],
  );

  const handlePlayNextRow = useCallback(
    (track: Track) => {
      triggerHaptic('light');
      playNext(track);
      showToast(`Up next: ${track.title}`);
    },
    [playNext, showToast],
  );

  const handleAddToPlaylistRow = useCallback(
    (track: Track) => {
      triggerHaptic('light');
      openAddToPlaylist(track);
    },
    [openAddToPlaylist],
  );

  const handleToggleFavoriteRow = useCallback(
    (track: Track) => {
      triggerHaptic('light');
      const liked = toggleFavorite(track.id);
      showToast(liked ? `Liked ${track.title}` : `Removed ${track.title}`);
    },
    [toggleFavorite, showToast],
  );

  const handleNavigateArtist = useCallback(
    (artistName: string) => {
      triggerHaptic('light');
      navigate(`/artist/${encodeURIComponent(artistName)}`);
    },
    [navigate],
  );

  if (!hasTracks) {
    return (
      <div className="rounded-3xl border border-white/10 bg-white/[0.02] py-10 px-6 text-center space-y-3">
        <p className="text-xs sm:text-sm font-semibold text-slate-300">{emptyMessage}</p>
        {onEmptyReset && (
          <button
            type="button"
            onClick={onEmptyReset}
            className="inline-flex min-h-[40px] items-center rounded-full bg-matte-ivory px-4 py-2 text-xs font-extrabold text-obsidian-950 hover:bg-amber-gold transition-colors cursor-pointer"
          >
            Reset filter
          </button>
        )}
      </div>
    );
  }

  const virtualItems = virtualizer.getVirtualItems();
  const renderItems =
    virtualItems.length > 0
      ? virtualItems
      : tracks.slice(0, 20).map((_, i) => ({ index: i, start: i * 64, key: i }));

  const totalHeight =
    virtualItems.length > 0 ? virtualizer.getTotalSize() : renderItems.length * 64;

  return (
    <div ref={listRef} className="relative w-full" style={{ height: `${totalHeight}px` }}>
      {renderItems.map((vItem) => {
        const track = tracks[vItem.index];
        if (!track) return null;
        const active = currentTrackId === track.id;
        const spinning = active && isPlaying;
        const fav = favoriteSet.has(track.id);

        return (
          <div
            key={track.id}
            data-index={vItem.index}
            ref={virtualItems.length > 0 ? virtualizer.measureElement : undefined}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              transform: `translateY(${vItem.start - (virtualItems.length > 0 ? virtualizer.options.scrollMargin : 0)}px)`,
            }}
          >
            <VirtualTrackRow
              track={track}
              index={vItem.index}
              active={active}
              spinning={spinning}
              fav={fav}
              onPlayRow={handlePlayRow}
              onPlayNextRow={handlePlayNextRow}
              onAddToPlaylistRow={handleAddToPlaylistRow}
              onToggleFavoriteRow={handleToggleFavoriteRow}
              onNavigateArtist={handleNavigateArtist}
              onRemoveTrack={onRemoveTrack}
            />
          </div>
        );
      })}
    </div>
  );
});
