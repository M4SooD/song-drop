import type { Track } from '@shared/types';
import { useWindowVirtualizer } from '@tanstack/react-virtual';
import { Heart, ListPlus, Pause, Play, X } from 'lucide-react';
import { useLayoutEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { getTrackCoverUrl } from '@/data/homeContexts';
import { triggerHaptic } from '@/services/telegram';
import { useLibraryStore } from '@/stores/libraryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';

interface VirtualTrackListProps {
  tracks: Track[];
  sourceLabel?: string;
  sourcePlaylist?: string;
  emptyMessage?: string;
  onTrackSelect?: (track: Track, index: number) => void;
  onRemoveTrack?: (track: Track) => void;
}

/**
 * Window-virtualized track list powered by @tanstack/react-virtual.
 * Renders only ~14 visible rows in DOM even for 770+ track rooms → locked 60fps on mobile.
 */
export function VirtualTrackList({
  tracks,
  sourceLabel = '',
  sourcePlaylist = '',
  emptyMessage = 'No tracks found.',
  onTrackSelect,
  onRemoveTrack,
}: VirtualTrackListProps) {
  const navigate = useNavigate();
  const listRef = useRef<HTMLDivElement | null>(null);
  const [scrollMargin, setScrollMargin] = useState(0);

  const currentTrackId = usePlayerStore((s) => s.queue[s.currentIndex]?.id ?? null);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const playTracks = usePlayerStore((s) => s.playTracks);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const favorites = useLibraryStore((s) => s.favorites);
  const toggleFavorite = useLibraryStore((s) => s.toggleFavorite);
  const openAddToPlaylist = useUiStore((s) => s.openAddToPlaylist);
  const showToast = useUiStore((s) => s.showToast);

  useLayoutEffect(() => {
    if (listRef.current) {
      setScrollMargin(listRef.current.offsetTop);
    }
  }, []);

  const virtualizer = useWindowVirtualizer({
    count: tracks.length,
    estimateSize: () => 64,
    overscan: 6,
    scrollMargin,
  });

  if (!tracks.length) {
    return (
      <div className="rounded-2xl border border-white/8 bg-white/[0.02] py-10 text-center text-xs text-slate-400">
        {emptyMessage}
      </div>
    );
  }

  const virtualItems = virtualizer.getVirtualItems();
  // Fallback for jsdom tests where window height/layout measurement is 0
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
        const fav = favorites.includes(track.id);
        const primaryArtist = track.artist.split(/[;,]/)[0]?.trim() || track.artist;

        const handlePlay = () => {
          triggerHaptic('light');
          if (active) {
            void togglePlay();
            return;
          }
          if (onTrackSelect) {
            onTrackSelect(track, vItem.index);
          } else {
            playTracks(tracks, vItem.index, { sourceLabel, sourcePlaylist });
          }
        };

        return (
          <div
            key={track.id}
            style={{
              position: 'absolute',
              top: 0,
              left: 0,
              width: '100%',
              transform: `translateY(${vItem.start - (virtualItems.length > 0 ? virtualizer.options.scrollMargin : 0)}px)`,
            }}
            className="pb-1.5"
          >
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
              className={`group flex items-center gap-3 rounded-2xl border px-2.5 py-2 cursor-pointer transition-colors ${
                active
                  ? 'border-amber-gold/35 bg-amber-gold/[0.08]'
                  : 'border-white/[0.06] bg-white/[0.02] hover:bg-white/[0.06] hover:border-white/12'
              }`}
            >
              <div className="relative h-11 w-11 rounded-xl overflow-hidden flex-shrink-0 border border-white/10 bg-obsidian-800">
                <img
                  loading="lazy"
                  decoding="async"
                  width={44}
                  height={44}
                  src={getTrackCoverUrl(track)}
                  alt={track.title}
                  className="h-full w-full object-cover"
                />
                <span
                  className={`absolute inset-0 flex items-center justify-center bg-black/50 transition-opacity text-white ${
                    active ? 'opacity-100 text-amber-gold' : 'opacity-0 group-hover:opacity-100'
                  }`}
                >
                  {active && isPlaying ? (
                    <Pause className="h-4 w-4 fill-current" aria-hidden="true" />
                  ) : (
                    <Play className="h-4 w-4 fill-current ml-0.5" aria-hidden="true" />
                  )}
                </span>
                {onRemoveTrack && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      triggerHaptic('light');
                      onRemoveTrack(track);
                    }}
                    aria-label={`Remove ${track.title}`}
                    title="Remove from playlist"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-full text-slate-400 hover:bg-rose-500/15 hover:text-rose-400 transition-colors cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>

              <div className="min-w-0 flex-1">
                <div
                  className={`text-xs sm:text-[13px] font-bold truncate ${
                    active ? 'text-amber-gold' : 'text-white group-hover:text-amber-gold'
                  }`}
                >
                  {track.title}
                  {onRemoveTrack && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        triggerHaptic('light');
                        onRemoveTrack(track);
                      }}
                      aria-label={`Remove ${track.title}`}
                      title="Remove from playlist"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-full text-slate-400 hover:bg-rose-500/15 hover:text-rose-400 transition-colors cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
                <div className="flex items-center gap-1.5 text-[11px] text-slate-400 truncate mt-0.5">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      navigate(`/artist/${encodeURIComponent(primaryArtist)}`);
                    }}
                    className="hover:text-amber-gold truncate transition-colors cursor-pointer"
                  >
                    {track.artist}
                  </button>
                  {track.year && (
                    <span className="text-slate-500 flex-shrink-0">· {String(track.year)}</span>
                  )}
                  {onRemoveTrack && (
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        triggerHaptic('light');
                        onRemoveTrack(track);
                      }}
                      aria-label={`Remove ${track.title}`}
                      title="Remove from playlist"
                      className="inline-flex h-8 w-8 items-center justify-center rounded-full text-slate-400 hover:bg-rose-500/15 hover:text-rose-400 transition-colors cursor-pointer"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
                {onRemoveTrack && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      triggerHaptic('light');
                      onRemoveTrack(track);
                    }}
                    aria-label={`Remove ${track.title}`}
                    title="Remove from playlist"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-full text-slate-400 hover:bg-rose-500/15 hover:text-rose-400 transition-colors cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>

              <span className="hidden sm:inline text-[11px] font-mono text-slate-500 flex-shrink-0">
                {track.duration_formatted}
              </span>

              <div className="flex items-center gap-0.5 flex-shrink-0">
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    triggerHaptic('light');
                    openAddToPlaylist(track);
                  }}
                  aria-label={`Add ${track.title} to playlist`}
                  title="Add to Playlist"
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full text-slate-400 hover:bg-white/10 hover:text-amber-gold transition-colors cursor-pointer"
                >
                  <ListPlus className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    triggerHaptic('light');
                    const added = toggleFavorite(track.id);
                    showToast(added ? 'Saved to Liked Songs' : 'Removed from Liked Songs');
                  }}
                  aria-label={`Like ${track.title}`}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full text-slate-400 hover:bg-white/10 hover:text-rose-400 transition-colors cursor-pointer"
                >
                  <Heart
                    className={`h-3.5 w-3.5 ${fav ? 'fill-current text-rose-400' : ''}`}
                    aria-hidden="true"
                  />
                </button>
                {onRemoveTrack && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      triggerHaptic('light');
                      onRemoveTrack(track);
                    }}
                    aria-label={`Remove ${track.title}`}
                    title="Remove from playlist"
                    className="inline-flex h-8 w-8 items-center justify-center rounded-full text-slate-400 hover:bg-rose-500/15 hover:text-rose-400 transition-colors cursor-pointer"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                )}
              </div>
            </div>
          </div>
        );
      })}
    </div>
  );
}
