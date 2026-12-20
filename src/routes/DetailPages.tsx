import type { HydratedCatalog, Track, VisualItem } from '@shared/types';
import {
  ArrowDown,
  ArrowUpDown,
  Bookmark,
  ChevronLeft,
  ChevronRight,
  Pause,
  Play,
  Search,
  Share2,
  Shuffle,
  X,
} from 'lucide-react';
import {
  type ReactNode,
  type RefObject,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useNavigate, useParams } from 'react-router';
import { VirtualTrackList } from '@/components/lists/VirtualTrackList';
import {
  FALLBACK_COVER,
  getEraSortKey,
  getPlaylistCoverThumbUrl,
  getPlaylistCoverUrl,
  getTrackCoverUrl,
} from '@/data/homeContexts';
import { getCoverFeaturedArtists } from '@/data/playlistCoverArtists';
import { useCatalog, useVisuals } from '@/hooks/useCatalog';
import { useDragScroll } from '@/hooks/useDragScroll';
import { triggerHaptic } from '@/services/telegram';
import { useLibraryStore } from '@/stores/libraryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';
import { foldSearchText, isEraPlaylist, splitTrackArtists } from '@/workers/catalogEngine';

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function matchesArtistWordBoundary(title: string, artist: string): boolean {
  const cleanTitle = foldSearchText(title);
  const cleanArtist = foldSearchText(artist);
  if (!cleanArtist || cleanArtist.length < 2) return false;
  try {
    const re = new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegex(cleanArtist)}(?![\\p{L}\\p{N}])`, 'iu');
    return re.test(cleanTitle);
  } catch {
    return cleanTitle.includes(cleanArtist);
  }
}

/** Exact folded artist token match (prevents "Sia" -> "Asian Dub Foundation" or "Nas" -> "Lil Nas X") */
function matchesExactArtist(trackArtist: string, targetArtist: string): boolean {
  const target = foldSearchText(targetArtist);
  if (!target) return false;
  const tokens = trackArtist
    .split(/[;,]|(?:\s+(?:feat\.?|ft\.?|featuring|with)\s+)/i)
    .map((p) => foldSearchText(p))
    .filter(Boolean);
  return tokens.some((tok) => tok === target);
}

function formatTotalRuntime(tracks: Track[]): string {
  const totalSec = tracks.reduce((acc, t) => acc + (Number(t.duration) || 0), 0);
  if (totalSec <= 0) return '';
  const totalMin = Math.round(totalSec / 60);
  if (totalMin < 60) return `${totalMin} min`;
  const hrs = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
}

function getYearSpan(tracks: Track[]): string {
  let minY = Number.POSITIVE_INFINITY;
  let maxY = 0;
  for (const t of tracks) {
    const y = Number.parseInt(String(t.year ?? ''), 10);
    if (y >= 1940 && y <= 2030) {
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }
  if (!Number.isFinite(minY) || maxY === 0) return '';
  return minY === maxY ? String(minY) : `${minY}–${maxY}`;
}

function getTopArtists(tracks: Track[], limit = 6): string[] {
  const counts = new Map<string, number>();
  for (const t of tracks) {
    for (const a of splitTrackArtists(t.artist)) {
      if (!a) continue;
      counts.set(a, (counts.get(a) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([name]) => name);
}

function getTopGenres(tracks: Track[], limit = 2): string[] {
  const counts = new Map<string, number>();
  for (const t of tracks) {
    for (const g of t.genres) {
      if (!g) continue;
      counts.set(g, (counts.get(g) ?? 0) + 1);
    }
  }
  return [...counts.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([name]) => name);
}

function splitRoomDesc(desc?: string): { linerNote: string; listedArtists: string[] } {
  if (!desc) return { linerNote: '', listedArtists: [] };
  const parts = desc.split(/\s*[•·]\s*/);
  const linerNote = (parts[0] ?? '').trim();
  const rawArtists = parts.slice(1).join(', ').trim();
  const listedArtists = rawArtists
    ? rawArtists
        .split(/\s*,\s*/)
        .map((a) => a.replace(/[.!?…]+$/, '').trim())
        .filter((a) => a.length >= 2 && a.length <= 36)
        .slice(0, 6)
    : [];
  return { linerNote, listedArtists };
}

type SortMode = 'curated' | 'newest' | 'oldest' | 'shortest';

const ROOM_SORT_ORDER: readonly SortMode[] = ['curated', 'newest', 'oldest', 'shortest'];
const ARTIST_SORT_ORDER: readonly SortMode[] = ['curated', 'oldest', 'newest'];

function getSortLabel(mode: SortMode, isArtist = false): string {
  if (mode === 'curated') return 'Curated';
  if (mode === 'newest') return 'Newest';
  if (mode === 'oldest') return isArtist ? 'Chronological' : 'Oldest';
  return 'Shortest';
}

function applyTrackSort(tracks: Track[], mode: SortMode): Track[] {
  if (mode === 'curated') return tracks;
  const copy = [...tracks];
  if (mode === 'newest') {
    return copy.sort((a, b) => (Number(b.year) || 0) - (Number(a.year) || 0));
  }
  if (mode === 'oldest') {
    return copy.sort((a, b) => (Number(a.year) || 9999) - (Number(b.year) || 9999));
  }
  return copy.sort((a, b) => (Number(a.duration) || 9999) - (Number(b.duration) || 9999));
}

function useHeroOutOfView(heroRef: RefObject<HTMLElement | null>): boolean {
  const [scrolledPast, setScrolledPast] = useState(false);
  useEffect(() => {
    const el = heroRef.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const obs = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) setScrolledPast(!entry.isIntersecting);
      },
      { rootMargin: '-64px 0px 0px 0px', threshold: 0 },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [heroRef]);
  return scrolledPast;
}

async function shareDetailPage(title: string, showToast: (msg: string) => void): Promise<void> {
  const url = typeof window !== 'undefined' ? window.location.href : '';
  triggerHaptic('light');
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      await navigator.share({ title: `${title} — The Song Drop`, url });
      return;
    }
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url);
      showToast('Link copied to clipboard');
      return;
    }
  } catch {
    // Ignore user-cancelled share sheet
  }
}

function DetailLoadingSkeleton() {
  return (
    <div className="space-y-5 animate-pulse">
      <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-5 sm:p-6 flex flex-col sm:flex-row items-center gap-5">
        <div className="h-44 w-44 sm:h-48 sm:w-48 rounded-2xl bg-white/[0.06] flex-shrink-0" />
        <div className="w-full flex-1 space-y-3 flex flex-col items-center sm:items-start">
          <div className="h-4 w-32 rounded-full bg-white/[0.06]" />
          <div className="h-7 w-56 rounded-lg bg-white/[0.08]" />
          <div className="h-4 w-64 rounded bg-white/[0.05]" />
          <div className="flex gap-2 pt-2">
            <div className="h-10 w-28 rounded-full bg-white/[0.08]" />
            <div className="h-10 w-28 rounded-full bg-white/[0.06]" />
          </div>
        </div>
      </div>
      <div className="space-y-2.5">
        {['s1', 's2', 's3', 's4', 's5', 's6'].map((k) => (
          <div key={k} className="flex items-center gap-3 px-2 py-2">
            <div className="h-11 w-11 rounded-xl bg-white/[0.05] flex-shrink-0" />
            <div className="flex-1 space-y-1.5">
              <div className="h-3.5 w-44 rounded bg-white/[0.06]" />
              <div className="h-2.5 w-28 rounded bg-white/[0.04]" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

interface FilterPill {
  id: string;
  label: string;
  count?: number;
}

interface StickyFilterRailProps {
  pills: FilterPill[];
  activePill: string;
  onSelectPill: (id: string) => void;
  searchQuery: string;
  onSearchChange: (q: string) => void;
  totalCount: number;
  filteredCount: number;
  placeholder?: string;
  sortMode: SortMode;
  sortLabel: string;
  onCycleSort: () => void;
  // Scroll-aware Sticky Mini-Header props
  showMiniHeader: boolean;
  miniTitle: string;
  miniCover?: string;
  miniIsPlaying: boolean;
  onMiniPlayToggle: () => void;
  activeTrackIndexInList: number;
  onJumpToActive?: () => void;
}

/**
 * Sticky unified Mini-Header (revealed on scroll) + Filter Pills + Pressing Order Sort + Expandable Search.
 */
function StickyFilterRail({
  pills,
  activePill,
  onSelectPill,
  searchQuery,
  onSearchChange,
  totalCount,
  filteredCount,
  placeholder,
  sortMode,
  sortLabel,
  onCycleSort,
  showMiniHeader,
  miniTitle,
  miniCover,
  miniIsPlaying,
  onMiniPlayToggle,
  activeTrackIndexInList,
  onJumpToActive,
}: StickyFilterRailProps) {
  const [searchExpanded, setSearchExpanded] = useState(false);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const pillsDrag = useDragScroll<HTMLDivElement>();

  const hasPills = pills.length > 0;
  const showInput = !hasPills || searchExpanded || searchQuery.length > 0;
  const isCustomSort = sortMode !== 'curated';

  useEffect(() => {
    if (searchExpanded) {
      inputRef.current?.focus();
    }
  }, [searchExpanded]);

  return (
    <div className="sticky top-14 z-20 -mx-4 px-4 sm:-mx-6 sm:px-6 py-2 bg-obsidian-950/92 backdrop-blur-xl border-b border-white/[0.06] space-y-2">
      {/* Scroll-Aware Sticky Mini-Header + Jump-to-Spinning-Track Pill */}
      {showMiniHeader && (
        <div className="flex items-center justify-between gap-2 pb-1.5 border-b border-white/[0.06]">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            {miniCover && (
              <img
                src={miniCover}
                alt=""
                width={28}
                height={28}
                onError={(e) => {
                  const img = e.currentTarget;
                  if (!img.dataset.fallback) {
                    img.dataset.fallback = '1';
                    img.src = FALLBACK_COVER;
                  }
                }}
                className="h-7 w-7 rounded-lg object-cover border border-white/12 bg-obsidian-800 flex-shrink-0"
              />
            )}
            <span
              dir="auto"
              className="text-xs sm:text-sm font-extrabold text-ivory-bright truncate"
            >
              {miniTitle}
            </span>
          </div>

          <div className="flex items-center gap-1.5 flex-shrink-0">
            {activeTrackIndexInList >= 0 && onJumpToActive && (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  onJumpToActive();
                }}
                aria-label={`Jump to spinning track #${activeTrackIndexInList + 1}`}
                className="inline-flex min-h-[32px] items-center gap-1 rounded-full border border-amber-gold/35 bg-amber-gold/12 px-2.5 py-1 text-[10px] font-mono font-bold text-amber-gold hover:bg-amber-gold/20 transition-colors cursor-pointer"
              >
                <span className="h-1.5 w-1.5 rounded-full bg-amber-gold animate-pulse" />
                <span>#{activeTrackIndexInList + 1}</span>
                <ArrowDown className="h-2.5 w-2.5" aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              onClick={onMiniPlayToggle}
              aria-label={miniIsPlaying ? `Pause ${miniTitle}` : `Play ${miniTitle}`}
              className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-amber-gold text-obsidian-950 shadow-md hover:bg-matte-ivory active:scale-95 transition-all cursor-pointer"
            >
              {miniIsPlaying ? (
                <Pause className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
              ) : (
                <Play className="h-3.5 w-3.5 fill-current ml-0.5" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>
      )}

      {showInput ? (
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400"
              aria-hidden="true"
            />
            <input
              ref={inputRef}
              type="search"
              dir="auto"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              aria-label="Filter tracks"
              placeholder={placeholder ?? `Filter ${totalCount} tracks…`}
              className="w-full min-h-[40px] rounded-full border border-white/12 bg-white/[0.05] pl-10 pr-10 py-2 text-base sm:text-xs text-ivory-bright placeholder:text-slate-400 focus:border-amber-gold/50 focus:outline-none"
            />
            {(searchQuery || hasPills) && (
              <button
                type="button"
                onClick={() => {
                  onSearchChange('');
                  setSearchExpanded(false);
                }}
                aria-label={searchQuery ? 'Clear filter' : 'Close filter search'}
                className="absolute right-1 top-1/2 -translate-y-1/2 inline-flex h-9 w-9 items-center justify-center rounded-full text-slate-400 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
          {searchQuery && (
            <span className="text-[11px] font-mono text-slate-400 tabular-nums flex-shrink-0">
              {filteredCount}/{totalCount}
            </span>
          )}
          <button
            type="button"
            onClick={onCycleSort}
            aria-label={`Sort order: ${sortLabel}`}
            title={`Sort: ${sortLabel}`}
            className={`inline-flex h-9 items-center justify-center gap-1 rounded-full border px-2.5 flex-shrink-0 transition-colors cursor-pointer ${
              isCustomSort
                ? 'border-amber-gold/45 bg-amber-gold/15 text-amber-gold'
                : 'border-white/12 bg-white/[0.05] text-slate-300 hover:border-amber-gold/40 hover:text-amber-gold'
            }`}
          >
            <ArrowUpDown className="h-3.5 w-3.5" aria-hidden="true" />
            {isCustomSort && <span className="text-[10px] font-bold">{sortLabel}</span>}
          </button>
        </div>
      ) : (
        <div className="flex items-center gap-1.5">
          <div
            ref={pillsDrag.ref}
            {...pillsDrag.dragHandlers}
            className="flex items-center gap-1.5 overflow-x-auto hide-scrollbar fade-edges-x pr-6 flex-1 min-w-0 cursor-grab active:cursor-grabbing overscroll-x-contain"
          >
            {pills.map((p) => {
              const active = activePill === p.id;
              return (
                <button
                  key={p.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => {
                    triggerHaptic('selection');
                    onSelectPill(p.id);
                  }}
                  className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-full px-3.5 py-1.5 text-[11px] leading-none font-bold whitespace-nowrap flex-shrink-0 border transition-all cursor-pointer ${
                    active
                      ? 'bg-matte-ivory text-obsidian-950 border-matte-ivory shadow-[0_4px_14px_rgba(246,184,86,0.16)]'
                      : 'border-white/[0.09] bg-white/[0.045] text-slate-300 hover:text-white hover:bg-white/[0.09] hover:border-white/[0.18]'
                  }`}
                >
                  <span>{p.label}</span>
                  {typeof p.count === 'number' && (
                    <span
                      className={`text-[10px] font-mono tabular-nums ${
                        active ? 'text-obsidian-950/70' : 'text-slate-400'
                      }`}
                    >
                      {p.count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={onCycleSort}
            aria-label={`Sort order: ${sortLabel}`}
            title={`Sort: ${sortLabel}`}
            className={`inline-flex h-9 items-center justify-center gap-1 rounded-full border flex-shrink-0 transition-colors cursor-pointer ${
              isCustomSort
                ? 'border-amber-gold/45 bg-amber-gold/15 text-amber-gold px-2.5'
                : 'border-white/12 bg-white/[0.05] text-slate-300 hover:border-amber-gold/45 hover:text-amber-gold w-9'
            }`}
          >
            <ArrowUpDown className="h-3.5 w-3.5" aria-hidden="true" />
            {isCustomSort && <span className="text-[10px] font-bold">{sortLabel}</span>}
          </button>
          <button
            type="button"
            onClick={() => {
              triggerHaptic('light');
              setSearchExpanded(true);
            }}
            aria-label="Search within list"
            title="Filter tracks"
            className="inline-flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full border border-white/12 bg-white/[0.05] text-slate-300 hover:border-amber-gold/45 hover:text-amber-gold transition-colors cursor-pointer"
          >
            <Search className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}

interface EditorialHeroProps {
  heroRef?: RefObject<HTMLElement | null>;
  artwork: ReactNode;
  accentColor?: string;
  watermark?: string;
  eyebrow: ReactNode;
  title: string;
  linerNote?: string;
  chips?: ReactNode;
  metaLine: ReactNode;
  footerSlot?: ReactNode;
  tracks: Track[];
  isFiltered?: boolean;
  sourceLabel: string;
  sourcePlaylist?: string;
  pinRoomName?: string;
}

function EditorialDetailHero({
  heroRef,
  artwork,
  accentColor = '#f6b856',
  watermark,
  eyebrow,
  title,
  linerNote,
  chips,
  metaLine,
  footerSlot,
  tracks,
  isFiltered = false,
  sourceLabel,
  sourcePlaylist,
  pinRoomName,
}: EditorialHeroProps) {
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const activeSourceLabel = usePlayerStore((s) => s.sourceLabel);
  const activeSourcePlaylist = usePlayerStore((s) => s.sourcePlaylist);
  const queueLen = usePlayerStore((s) => s.queue.length);
  const playTracks = usePlayerStore((s) => s.playTracks);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const pinnedRooms = useLibraryStore((s) => s.pinnedRooms);
  const togglePinnedRoom = useLibraryStore((s) => s.togglePinnedRoom);
  const showToast = useUiStore((s) => s.showToast);

  const isPinned = Boolean(pinRoomName && pinnedRooms.includes(pinRoomName));

  // Only treat hero Play as toggle-pause when NOT narrowed to a new sub-filter/search!
  const isContextActive =
    !isFiltered &&
    queueLen > 0 &&
    ((sourcePlaylist && activeSourcePlaylist === sourcePlaylist) ||
      (!sourcePlaylist && activeSourceLabel === sourceLabel));
  const isContextPlaying = isContextActive && isPlaying;

  const handlePrimaryPlay = () => {
    if (!tracks.length) return;
    if (isContextActive) {
      triggerHaptic('light');
      void togglePlay();
      return;
    }
    triggerHaptic('medium');
    playTracks(tracks, 0, { sourceLabel, sourcePlaylist, shuffle: false });
  };

  const handleShufflePlay = () => {
    if (!tracks.length) return;
    triggerHaptic('medium');
    playTracks(tracks, 0, { sourceLabel, sourcePlaylist, shuffle: true });
    showToast(`Shuffling ${sourceLabel}`);
  };

  return (
    <section
      ref={heroRef}
      aria-label={title}
      className="relative overflow-hidden rounded-3xl border border-white/10 p-5 sm:p-7 shadow-[0_24px_60px_-24px_rgba(0,0,0,0.9)]"
      style={{
        background: `radial-gradient(ellipse 90% 75% at 50% -10%, ${accentColor}38, transparent 66%), radial-gradient(ellipse 60% 60% at 95% 95%, ${accentColor}1c, transparent 70%), #0b0d15`,
      }}
    >
      {watermark && (
        <div
          aria-hidden="true"
          className="pointer-events-none select-none absolute -right-3 -bottom-6 font-black text-[110px] sm:text-[156px] leading-none tracking-[-0.04em] text-white/[0.04] tabular-nums"
        >
          {watermark}
        </div>
      )}

      <div className="relative z-10 flex flex-col sm:flex-row items-center sm:items-center gap-5 sm:gap-7 text-center sm:text-left">
        {/* Artwork Stage */}
        <div className="flex-shrink-0">{artwork}</div>

        {/* Editorial Typography & Controls */}
        <div className="min-w-0 flex-1 flex flex-col items-center sm:items-start space-y-2.5 w-full">
          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-2">
            {eyebrow}
          </div>

          <h1
            dir="auto"
            className="text-2xl sm:text-3xl font-black tracking-[-0.03em] text-ivory-bright leading-[1.1] max-w-full"
          >
            {title}
          </h1>

          {linerNote && (
            <p
              dir="auto"
              className="text-xs sm:text-[13px] italic text-slate-300/90 leading-relaxed max-w-xl sm:border-l-2 sm:border-amber-gold/65 sm:pl-3"
            >
              “{linerNote}”
            </p>
          )}

          {chips && <div className="w-full pt-0.5">{chips}</div>}

          <div className="flex flex-wrap items-center justify-center sm:justify-start gap-x-2 gap-y-1 text-[11px] font-mono text-slate-400 tabular-nums">
            {metaLine}
          </div>

          {/* Action Bar */}
          <div className="flex items-center justify-center sm:justify-start gap-2 pt-1.5">
            <button
              type="button"
              disabled={!tracks.length}
              onClick={handlePrimaryPlay}
              className={`inline-flex min-h-[42px] min-w-[116px] justify-center items-center gap-2 rounded-full px-5 py-2.5 text-xs font-extrabold active:scale-[0.97] transition-all disabled:opacity-40 cursor-pointer ${
                isContextPlaying
                  ? 'bg-amber-gold text-obsidian-950 shadow-[0_8px_24px_-4px_rgba(246,184,86,0.42)]'
                  : 'bg-matte-ivory text-obsidian-950 shadow-[0_8px_24px_-4px_rgba(246,184,86,0.26)] hover:bg-white hover:shadow-[0_10px_28px_-4px_rgba(246,184,86,0.4)]'
              }`}
            >
              {isContextPlaying ? (
                <Pause className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
              ) : (
                <Play className="h-3.5 w-3.5 fill-current ml-0.5" aria-hidden="true" />
              )}
              <span>
                {isContextPlaying ? 'Pause' : isFiltered ? `Play · ${tracks.length}` : 'Play'}
              </span>
            </button>

            <button
              type="button"
              disabled={!tracks.length}
              onClick={handleShufflePlay}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-full border border-white/[0.11] bg-white/[0.06] backdrop-blur-md px-4 py-2.5 text-xs font-bold text-ivory-bright hover:bg-white/[0.11] hover:border-amber-gold/35 hover:text-amber-gold active:scale-[0.97] transition-all disabled:opacity-40 cursor-pointer"
            >
              <Shuffle className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Shuffle</span>
            </button>

            {pinRoomName && (
              <button
                type="button"
                aria-pressed={isPinned}
                onClick={() => {
                  triggerHaptic('selection');
                  const pinned = togglePinnedRoom(pinRoomName);
                  showToast(pinned ? `Pinned ${pinRoomName} to Crate` : `Removed ${pinRoomName}`);
                }}
                aria-label={isPinned ? `Unpin ${pinRoomName}` : `Pin ${pinRoomName} to crate`}
                title={isPinned ? 'Pinned to Crate' : 'Pin to Crate'}
                className={`inline-flex h-[42px] w-[42px] items-center justify-center rounded-full border active:scale-95 transition-all cursor-pointer ${
                  isPinned
                    ? 'border-amber-gold/55 bg-amber-gold/18 text-amber-gold'
                    : 'border-white/14 bg-white/[0.06] text-slate-200 hover:border-amber-gold/45 hover:text-amber-gold'
                }`}
              >
                <Bookmark
                  className={`h-4 w-4 ${isPinned ? 'fill-current' : ''}`}
                  aria-hidden="true"
                />
              </button>
            )}

            <button
              type="button"
              onClick={() => void shareDetailPage(title, showToast)}
              aria-label={`Share ${title}`}
              title="Share link"
              className="inline-flex h-[42px] w-[42px] items-center justify-center rounded-full border border-white/14 bg-white/[0.06] text-slate-200 hover:border-amber-gold/45 hover:text-amber-gold active:scale-95 transition-all cursor-pointer"
            >
              <Share2 className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {footerSlot && <div className="w-full pt-2">{footerSlot}</div>}
        </div>
      </div>
    </section>
  );
}

export function PlaylistDetailPage() {
  const { name } = useParams();
  const navigate = useNavigate();
  const roomName = name ? decodeURIComponent(name) : '';
  const { catalog, isLoading, isFullReady } = useCatalog();
  const recordRecentPlaylist = useLibraryStore((s) => s.recordRecentPlaylist);
  const currentTrackId = usePlayerStore((s) => s.queue[s.currentIndex]?.id ?? null);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const activeSourcePlaylist = usePlayerStore((s) => s.sourcePlaylist);
  const queueLen = usePlayerStore((s) => s.queue.length);
  const playTracks = usePlayerStore((s) => s.playTracks);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const showToast = useUiStore((s) => s.showToast);

  const heroRef = useRef<HTMLElement | null>(null);
  const scrollToIndexRef = useRef<((idx: number) => void) | null>(null);
  const showMiniHeader = useHeroOutOfView(heroRef);
  const siblingsDrag = useDragScroll<HTMLDivElement>();

  const [activeSub, setActiveSub] = useState('All');
  const [query, setQuery] = useState('');
  const [sortMode, setSortMode] = useState<SortMode>('curated');
  const deferredQuery = useDeferredValue(query);

  useEffect(() => {
    if (!roomName) return;
    setActiveSub('All');
    setQuery('');
    setSortMode('curated');
  }, [roomName]);

  const roomTracks = useMemo(() => {
    if (!catalog || !roomName) return [];
    return catalog.tracks.filter((t) => !t.hidden && t.playlists.includes(roomName));
  }, [catalog, roomName]);

  useEffect(() => {
    if (roomName && (catalog?.playlist_config[roomName] || roomTracks.length > 0)) {
      recordRecentPlaylist(roomName);
    }
  }, [roomName, catalog, roomTracks.length, recordRecentPlaylist]);

  useEffect(() => {
    if (isFullReady && roomName && roomTracks.length > 0) {
      usePlayerStore.getState().hydrateQueueTracks(roomName, roomTracks);
    }
  }, [isFullReady, roomName, roomTracks]);

  const subFilters = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of roomTracks) {
      const sf = t.playlist_subfilters?.[roomName] || '';
      if (sf) counts.set(sf, (counts.get(sf) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [roomTracks, roomName]);

  const filteredTracks = useMemo(() => {
    const q = foldSearchText(deferredQuery);
    const base = roomTracks.filter((t) => {
      if (activeSub !== 'All' && (t.playlist_subfilters?.[roomName] || '') !== activeSub) {
        return false;
      }
      if (q && !foldSearchText(`${t.title} ${t.artist} ${t.album} ${t.year}`).includes(q)) {
        return false;
      }
      return true;
    });
    return applyTrackSort(base, sortMode);
  }, [roomTracks, activeSub, roomName, deferredQuery, sortMode]);

  const eraChronoList = useMemo(() => {
    if (!catalog) return [];
    return Object.keys(catalog.playlists)
      .filter((p) => isEraPlaylist(p) && (catalog.playlists[p] ?? 0) > 0)
      .sort((a, b) => getEraSortKey(a) - getEraSortKey(b));
  }, [catalog]);

  if (isLoading || !catalog || (!isFullReady && roomTracks.length === 0)) {
    return <DetailLoadingSkeleton />;
  }

  const cfg = catalog.playlist_config[roomName];
  const eraMode = isEraPlaylist(roomName);
  const collectionName = cfg?.col || '';
  const collectionColor = collectionName ? catalog.collections[collectionName]?.color : undefined;
  const accentColor = cfg?.color || collectionColor || '#f6b856';
  const coverArtists = getCoverFeaturedArtists(roomName);
  const { linerNote, listedArtists } = splitRoomDesc(cfg?.desc);
  const signatureArtists = listedArtists.length > 0 ? listedArtists : getTopArtists(roomTracks, 5);
  const primaryGenre = getTopGenres(roomTracks, 1)[0] ?? '';
  const runtime = formatTotalRuntime(roomTracks);
  const yearSpan = getYearSpan(roomTracks);

  const eraIdx = eraMode ? eraChronoList.indexOf(roomName) : -1;
  const prevEra = eraIdx > 0 ? eraChronoList[eraIdx - 1] : null;
  const nextEra =
    eraIdx >= 0 && eraIdx < eraChronoList.length - 1 ? eraChronoList[eraIdx + 1] : null;

  const siblingRooms =
    !eraMode && collectionName
      ? (catalog.collections[collectionName]?.playlists ?? [])
          .filter((r) => r !== roomName && (catalog.playlists[r] ?? 0) > 0)
          .slice(0, 6)
      : [];

  const isFiltered =
    activeSub !== 'All' || deferredQuery.trim().length > 0 || sortMode !== 'curated';
  const activeTrackIndexInList = currentTrackId
    ? filteredTracks.findIndex((t) => t.id === currentTrackId)
    : -1;
  const miniIsPlaying =
    !isFiltered && queueLen > 0 && activeSourcePlaylist === roomName && isPlaying;

  const handleCycleSort = () => {
    triggerHaptic('selection');
    const next =
      ROOM_SORT_ORDER[(ROOM_SORT_ORDER.indexOf(sortMode) + 1) % ROOM_SORT_ORDER.length] ??
      'curated';
    setSortMode(next);
    showToast(`Sort: ${getSortLabel(next)}`);
  };

  const handleMiniPlayToggle = () => {
    if (!filteredTracks.length) return;
    if (!isFiltered && queueLen > 0 && activeSourcePlaylist === roomName) {
      triggerHaptic('light');
      void togglePlay();
      return;
    }
    triggerHaptic('medium');
    playTracks(filteredTracks, 0, { sourceLabel: roomName, sourcePlaylist: roomName });
  };

  const filterPills: FilterPill[] =
    subFilters.length > 0
      ? [
          { id: 'All', label: 'All', count: roomTracks.length },
          ...subFilters.map(([sf, c]) => ({ id: sf, label: sf, count: c })),
        ]
      : [];

  return (
    <div className="space-y-4">
      <EditorialDetailHero
        heroRef={heroRef}
        accentColor={accentColor}
        watermark={eraMode ? roomName : undefined}
        title={roomName}
        linerNote={
          linerNote ||
          (eraMode
            ? `Curated defining pressings from ${roomName}.`
            : 'Curated listening room in The Song Drop.')
        }
        tracks={filteredTracks}
        isFiltered={isFiltered}
        sourceLabel={roomName}
        sourcePlaylist={roomName}
        pinRoomName={roomName}
        footerSlot={
          eraMode && (prevEra || nextEra) ? (
            <div className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] p-1 text-[11px] font-mono">
              {prevEra ? (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('selection');
                    navigate(`/playlist/${encodeURIComponent(prevEra)}`);
                  }}
                  className="inline-flex min-h-[32px] items-center gap-1 rounded-full px-2.5 py-1 font-bold text-slate-300 hover:bg-white/10 hover:text-amber-gold transition-colors cursor-pointer"
                >
                  <ChevronLeft className="h-3 w-3" aria-hidden="true" />
                  <span>{prevEra}</span>
                </button>
              ) : (
                <span className="px-2.5 py-1 text-slate-500">·</span>
              )}
              <span className="rounded-full bg-amber-gold/18 px-3 py-1 font-extrabold text-amber-gold">
                {roomName}
              </span>
              {nextEra ? (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('selection');
                    navigate(`/playlist/${encodeURIComponent(nextEra)}`);
                  }}
                  className="inline-flex min-h-[32px] items-center gap-1 rounded-full px-2.5 py-1 font-bold text-slate-300 hover:bg-white/10 hover:text-amber-gold transition-colors cursor-pointer"
                >
                  <span>{nextEra}</span>
                  <ChevronRight className="h-3 w-3" aria-hidden="true" />
                </button>
              ) : (
                <span className="px-2.5 py-1 text-slate-500">·</span>
              )}
            </div>
          ) : undefined
        }
        artwork={
          <div className="relative h-48 w-48 sm:h-52 sm:w-52 overflow-hidden rounded-2xl border border-white/15 bg-obsidian-800 shadow-[0_22px_54px_rgba(0,0,0,0.72)] ring-1 ring-inset ring-white/[0.14]">
            <img
              src={getPlaylistCoverUrl(cfg?.cover)}
              alt={roomName}
              width={208}
              height={208}
              fetchPriority="high"
              decoding="async"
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
        }
        eyebrow={
          <>
            {eraMode ? (
              <span className="inline-flex items-center rounded-full border border-amber-gold/35 bg-amber-gold/12 px-2.5 py-1 text-[10px] font-mono font-bold uppercase tracking-[0.16em] text-amber-gold">
                Sonic Era · Time Capsule
              </span>
            ) : collectionName ? (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  navigate(`/vault?col=${encodeURIComponent(collectionName)}`);
                }}
                className="inline-flex items-center rounded-full border border-amber-gold/35 bg-amber-gold/12 px-2.5 py-1 text-[10px] font-mono font-bold uppercase tracking-[0.16em] text-amber-gold hover:bg-amber-gold/20 transition-colors cursor-pointer"
              >
                {collectionName}
              </button>
            ) : (
              <span className="inline-flex items-center rounded-full border border-white/12 bg-white/[0.05] px-2.5 py-1 text-[10px] font-mono font-bold uppercase tracking-[0.16em] text-amber-soft">
                Listening Room
              </span>
            )}

            {coverArtists.length > 0 && (
              <span className="text-[11px] text-slate-400">
                Cover ·{' '}
                {coverArtists.map((artist, idx) => (
                  <span key={artist}>
                    {idx > 0 && ' & '}
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic('light');
                        navigate(`/artist/${encodeURIComponent(artist)}`);
                      }}
                      className="font-semibold text-ivory-bright/90 hover:text-amber-gold transition-colors cursor-pointer"
                    >
                      {artist}
                    </button>
                  </span>
                ))}
              </span>
            )}
          </>
        }
        chips={
          signatureArtists.length > 0 ? (
            <div className="flex flex-wrap items-center justify-center sm:justify-start gap-1.5">
              {signatureArtists.slice(0, 5).map((artist) => (
                <button
                  key={artist}
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    navigate(`/artist/${encodeURIComponent(artist)}`);
                  }}
                  className="inline-flex items-center rounded-full border border-amber-gold/25 bg-amber-gold/[0.08] px-2.5 py-1 text-[11px] font-semibold text-amber-soft hover:border-amber-gold/55 hover:bg-amber-gold/18 hover:text-amber-gold transition-colors cursor-pointer"
                >
                  {artist}
                </button>
              ))}
            </div>
          ) : undefined
        }
        metaLine={
          <>
            <span>{roomTracks.length} tracks</span>
            {runtime && <span>· {runtime}</span>}
            {yearSpan && <span>· {yearSpan}</span>}
            {primaryGenre && (
              <>
                <span>·</span>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    navigate(`/genre/${encodeURIComponent(primaryGenre)}`);
                  }}
                  className="text-slate-300 hover:text-amber-gold transition-colors cursor-pointer"
                >
                  {primaryGenre}
                </button>
              </>
            )}
          </>
        }
      />

      <StickyFilterRail
        pills={filterPills}
        activePill={activeSub}
        onSelectPill={setActiveSub}
        searchQuery={query}
        onSearchChange={setQuery}
        totalCount={roomTracks.length}
        filteredCount={filteredTracks.length}
        placeholder={`Filter ${roomTracks.length} tracks in ${roomName}…`}
        sortMode={sortMode}
        sortLabel={getSortLabel(sortMode)}
        onCycleSort={handleCycleSort}
        showMiniHeader={showMiniHeader}
        miniTitle={roomName}
        miniCover={getPlaylistCoverThumbUrl(cfg?.cover)}
        miniIsPlaying={miniIsPlaying}
        onMiniPlayToggle={handleMiniPlayToggle}
        activeTrackIndexInList={activeTrackIndexInList}
        onJumpToActive={() => scrollToIndexRef.current?.(activeTrackIndexInList)}
      />

      <VirtualTrackList
        tracks={filteredTracks}
        sourceLabel={roomName}
        sourcePlaylist={roomName}
        scrollToIndexRef={scrollToIndexRef}
        emptyMessage={query ? `No tracks match "${query}".` : 'No tracks in this filter.'}
        onEmptyReset={
          query || activeSub !== 'All'
            ? () => {
                setQuery('');
                setActiveSub('All');
              }
            : undefined
        }
      />

      {/* Sibling Rooms in the same Collection so a session never hits a dead end */}
      {siblingRooms.length > 0 && (
        <section
          aria-label={`More in ${collectionName}`}
          className="pt-4 border-t border-white/[0.08] space-y-2.5"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-xs sm:text-sm font-extrabold uppercase tracking-[0.12em] text-slate-300">
              More in {collectionName}
            </h2>
            <button
              type="button"
              onClick={() => navigate(`/vault?col=${encodeURIComponent(collectionName)}`)}
              className="text-[11px] font-semibold text-amber-soft hover:text-amber-gold transition-colors cursor-pointer"
            >
              View all →
            </button>
          </div>
          <div
            ref={siblingsDrag.ref}
            {...siblingsDrag.dragHandlers}
            className="flex items-center gap-2 overflow-x-auto hide-scrollbar fade-edges-x pr-6 cursor-grab active:cursor-grabbing overscroll-x-contain"
          >
            {siblingRooms.map((sib) => (
              <button
                key={sib}
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  navigate(`/playlist/${encodeURIComponent(sib)}`);
                }}
                className="group inline-flex min-h-[40px] items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] pl-1.5 pr-3 py-1 hover:border-amber-gold/40 hover:bg-amber-gold/10 transition-colors flex-shrink-0 cursor-pointer"
              >
                <img
                  loading="lazy"
                  decoding="async"
                  width={28}
                  height={28}
                  src={getPlaylistCoverThumbUrl(catalog.playlist_config[sib]?.cover)}
                  alt=""
                  onError={(e) => {
                    const img = e.currentTarget;
                    if (!img.dataset.fallback) {
                      img.dataset.fallback = '1';
                      img.src = getPlaylistCoverUrl(catalog.playlist_config[sib]?.cover);
                    }
                  }}
                  className="h-7 w-7 rounded-full object-cover bg-obsidian-800"
                />
                <span className="text-xs font-bold text-ivory-bright group-hover:text-amber-gold transition-colors whitespace-nowrap">
                  {sib}
                </span>
                <span className="text-[10px] font-mono text-slate-400 tabular-nums">
                  {catalog.playlists[sib] ?? 0}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

export function ArtistDetailPage() {
  const { name } = useParams();
  const navigate = useNavigate();
  const artistName = name ? decodeURIComponent(name) : '';
  const { catalog, isLoading, isFullReady } = useCatalog();
  const visualsQuery = useVisuals(true);
  const openCinema = useUiStore((s) => s.openCinema);
  const showToast = useUiStore((s) => s.showToast);
  const currentTrackId = usePlayerStore((s) => s.queue[s.currentIndex]?.id ?? null);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const activeSourceLabel = usePlayerStore((s) => s.sourceLabel);
  const queueLen = usePlayerStore((s) => s.queue.length);
  const playTracks = usePlayerStore((s) => s.playTracks);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const roomsDrag = useDragScroll<HTMLDivElement>();
  const visualsDrag = useDragScroll<HTMLDivElement>();

  const heroRef = useRef<HTMLElement | null>(null);
  const scrollToIndexRef = useRef<((idx: number) => void) | null>(null);
  const showMiniHeader = useHeroOutOfView(heroRef);

  const [query, setQuery] = useState('');
  const [activeYear, setActiveYear] = useState('All');
  const [sortMode, setSortMode] = useState<SortMode>('curated');
  const deferredQuery = useDeferredValue(query);

  useEffect(() => {
    if (!artistName) return;
    setQuery('');
    setActiveYear('All');
    setSortMode('curated');
  }, [artistName]);

  const artistTracks = useMemo(() => {
    if (!catalog || !artistName) return [];
    return catalog.tracks.filter((t) => !t.hidden && matchesExactArtist(t.artist, artistName));
  }, [catalog, artistName]);

  const artistYears = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of artistTracks) {
      const y = String(t.year ?? '').trim();
      if (/^\d{4}$/.test(y)) counts.set(y, (counts.get(y) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => Number(b[0]) - Number(a[0]));
  }, [artistTracks]);

  const curatedInRooms = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of artistTracks) {
      for (const pl of t.playlists) {
        if (!isEraPlaylist(pl)) counts.set(pl, (counts.get(pl) ?? 0) + 1);
      }
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  }, [artistTracks]);

  const filteredTracks = useMemo(() => {
    const q = foldSearchText(deferredQuery);
    const base = artistTracks.filter((t) => {
      if (activeYear !== 'All' && String(t.year ?? '') !== activeYear) return false;
      if (q && !foldSearchText(`${t.title} ${t.album} ${t.year}`).includes(q)) return false;
      return true;
    });
    return applyTrackSort(base, sortMode);
  }, [artistTracks, activeYear, deferredQuery, sortMode]);

  const matchingVisuals = useMemo<Array<VisualItem & { kind: 'live' | 'videos' }>>(() => {
    const data = visualsQuery.data;
    if (!data || !artistName) return [];
    const live = data.live
      .filter((v) => matchesArtistWordBoundary(v.t, artistName))
      .map((v) => ({ ...v, kind: 'live' as const }));
    const videos = data.videos
      .filter((v) => matchesArtistWordBoundary(v.t, artistName))
      .map((v) => ({ ...v, kind: 'videos' as const }));
    return [...live, ...videos];
  }, [visualsQuery.data, artistName]);

  if (isLoading || !catalog || (!isFullReady && artistTracks.length === 0)) {
    return <DetailLoadingSkeleton />;
  }

  const artistSummary = catalog.all_artists.find(
    (a) => foldSearchText(a.name) === foldSearchText(artistName),
  );
  const coverUrl = artistSummary?.img
    ? `/api/cover?url=${encodeURIComponent(artistSummary.img)}`
    : getTrackCoverUrl(artistTracks[0]);
  const topGenres = getTopGenres(artistTracks, 3);
  const runtime = formatTotalRuntime(artistTracks);
  const yearSpan = getYearSpan(artistTracks);

  const yearPills: FilterPill[] =
    artistYears.length >= 3
      ? [
          { id: 'All', label: 'All Years', count: artistTracks.length },
          ...artistYears.slice(0, 10).map(([yr, c]) => ({ id: yr, label: yr, count: c })),
        ]
      : [];

  const isFiltered =
    activeYear !== 'All' || deferredQuery.trim().length > 0 || sortMode !== 'curated';
  const activeTrackIndexInList = currentTrackId
    ? filteredTracks.findIndex((t) => t.id === currentTrackId)
    : -1;
  const miniIsPlaying =
    !isFiltered && queueLen > 0 && activeSourceLabel === artistName && isPlaying;

  const handleCycleSort = () => {
    triggerHaptic('selection');
    const next =
      ARTIST_SORT_ORDER[(ARTIST_SORT_ORDER.indexOf(sortMode) + 1) % ARTIST_SORT_ORDER.length] ??
      'curated';
    setSortMode(next);
    showToast(`Sort: ${getSortLabel(next, true)}`);
  };

  const handleMiniPlayToggle = () => {
    if (!filteredTracks.length) return;
    if (!isFiltered && queueLen > 0 && activeSourceLabel === artistName) {
      triggerHaptic('light');
      void togglePlay();
      return;
    }
    triggerHaptic('medium');
    playTracks(filteredTracks, 0, { sourceLabel: artistName });
  };

  return (
    <div className="space-y-5">
      <EditorialDetailHero
        heroRef={heroRef}
        accentColor="#e4c08a"
        title={artistName}
        tracks={filteredTracks}
        isFiltered={isFiltered}
        sourceLabel={artistName}
        artwork={
          <div className="relative h-44 w-44 sm:h-48 sm:w-48 overflow-hidden rounded-3xl border border-amber-gold/25 bg-obsidian-800 shadow-[0_24px_56px_rgba(0,0,0,0.8)]">
            <img
              src={coverUrl}
              alt={artistName}
              width={192}
              height={192}
              fetchPriority="high"
              decoding="async"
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
        }
        eyebrow={
          <span className="inline-flex items-center rounded-full border border-amber-gold/35 bg-amber-gold/12 px-2.5 py-1 text-[10px] font-mono font-bold uppercase tracking-[0.16em] text-amber-gold">
            Artist Archive
          </span>
        }
        chips={
          topGenres.length > 0 ? (
            <div className="flex flex-wrap items-center justify-center sm:justify-start gap-1.5">
              {topGenres.map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    navigate(`/genre/${encodeURIComponent(g)}`);
                  }}
                  className="inline-flex items-center rounded-full border border-white/12 bg-white/[0.05] px-2.5 py-1 text-[11px] font-semibold text-slate-200 hover:border-amber-gold/45 hover:text-amber-gold transition-colors cursor-pointer"
                >
                  {g}
                </button>
              ))}
            </div>
          ) : undefined
        }
        metaLine={
          <>
            <span>{artistTracks.length} curated drops</span>
            {runtime && <span>· {runtime}</span>}
            {yearSpan && <span>· {yearSpan}</span>}
          </>
        }
      />

      {/* Curated In — Rooms this artist appears in */}
      {curatedInRooms.length > 0 && (
        <section aria-label="Curated in rooms" className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-xs sm:text-sm font-extrabold uppercase tracking-[0.12em] text-slate-300">
              Curated In
            </h2>
            <span className="text-[11px] font-mono text-slate-400 tabular-nums">
              {curatedInRooms.length} rooms
            </span>
          </div>
          <div
            ref={roomsDrag.ref}
            {...roomsDrag.dragHandlers}
            className="flex items-center gap-2 overflow-x-auto hide-scrollbar fade-edges-x pr-6 cursor-grab active:cursor-grabbing overscroll-x-contain"
          >
            {curatedInRooms.map(([room, count]) => (
              <button
                key={room}
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  navigate(`/playlist/${encodeURIComponent(room)}`);
                }}
                className="group inline-flex min-h-[40px] items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] pl-1.5 pr-3 py-1 hover:border-amber-gold/40 hover:bg-amber-gold/10 transition-colors flex-shrink-0 cursor-pointer"
              >
                <img
                  loading="lazy"
                  decoding="async"
                  width={28}
                  height={28}
                  src={getPlaylistCoverThumbUrl(catalog.playlist_config[room]?.cover)}
                  alt=""
                  onError={(e) => {
                    const img = e.currentTarget;
                    if (!img.dataset.fallback) {
                      img.dataset.fallback = '1';
                      img.src = getPlaylistCoverUrl(catalog.playlist_config[room]?.cover);
                    }
                  }}
                  className="h-7 w-7 rounded-full object-cover bg-obsidian-800"
                />
                <span className="text-xs font-bold text-ivory-bright group-hover:text-amber-gold transition-colors whitespace-nowrap">
                  {room}
                </span>
                <span className="text-[10px] font-mono text-slate-400 tabular-nums">{count}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Screening Room Appearances (True 16:9 mqdefault.jpg, zero channel names) */}
      {matchingVisuals.length > 0 && (
        <section aria-label="Screening Room appearances" className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-xs sm:text-sm font-extrabold uppercase tracking-[0.12em] text-slate-300">
              Screening Room
            </h2>
            <span className="text-[11px] font-mono text-slate-400 tabular-nums">
              {matchingVisuals.length} videos
            </span>
          </div>
          <div
            ref={visualsDrag.ref}
            {...visualsDrag.dragHandlers}
            className="flex gap-3 overflow-x-auto hide-scrollbar fade-edges-x pr-6 cursor-grab active:cursor-grabbing overscroll-x-contain"
          >
            {matchingVisuals.map((v, idx) => (
              <button
                key={v.id}
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  openCinema(matchingVisuals, idx, v.kind);
                }}
                className="group w-56 sm:w-60 flex-shrink-0 text-left space-y-1.5 cursor-pointer"
              >
                <div className="relative aspect-video overflow-hidden rounded-2xl border border-white/10 bg-obsidian-800 group-hover:border-white/25 transition-colors">
                  <img
                    loading="lazy"
                    decoding="async"
                    width={320}
                    height={180}
                    src={`https://i.ytimg.com/vi/${encodeURIComponent(v.id)}/mqdefault.jpg`}
                    alt=""
                    onError={(e) => {
                      const img = e.currentTarget;
                      if (!img.dataset.fb1) {
                        img.dataset.fb1 = '1';
                        img.src = `https://i.ytimg.com/vi/${encodeURIComponent(v.id)}/hqdefault.jpg`;
                      } else if (!img.dataset.fb2) {
                        img.dataset.fb2 = '1';
                        img.src = FALLBACK_COVER;
                      }
                    }}
                    className="h-full w-full object-cover group-hover:scale-105 transition-transform duration-500"
                  />
                  <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-transparent" />
                  <span className="absolute top-2 left-2 rounded-full bg-black/70 border border-white/10 px-2 py-0.5 text-[9px] font-mono font-bold uppercase tracking-wider text-amber-soft">
                    {v.kind === 'videos' ? 'MV' : 'LIVE'}
                  </span>
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <span className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-obsidian-950/70 border border-white/20 text-ivory-bright backdrop-blur-sm group-hover:scale-110 group-hover:bg-matte-ivory group-hover:text-obsidian-950 transition-all">
                      <Play className="h-3.5 w-3.5 fill-current ml-0.5" aria-hidden="true" />
                    </span>
                  </div>
                  {v.d && (
                    <span className="absolute bottom-1.5 right-1.5 rounded bg-black/80 px-1.5 py-0.5 text-[10px] font-mono font-bold text-white tabular-nums">
                      {v.d}
                    </span>
                  )}
                </div>
                <div
                  dir="auto"
                  className="text-xs font-bold text-ivory-bright group-hover:text-amber-gold line-clamp-1 transition-colors"
                >
                  {v.t}
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      <StickyFilterRail
        pills={yearPills}
        activePill={activeYear}
        onSelectPill={setActiveYear}
        searchQuery={query}
        onSearchChange={setQuery}
        totalCount={artistTracks.length}
        filteredCount={filteredTracks.length}
        placeholder={`Filter ${artistTracks.length} drops by ${artistName}…`}
        sortMode={sortMode}
        sortLabel={getSortLabel(sortMode, true)}
        onCycleSort={handleCycleSort}
        showMiniHeader={showMiniHeader}
        miniTitle={artistName}
        miniCover={coverUrl}
        miniIsPlaying={miniIsPlaying}
        onMiniPlayToggle={handleMiniPlayToggle}
        activeTrackIndexInList={activeTrackIndexInList}
        onJumpToActive={() => scrollToIndexRef.current?.(activeTrackIndexInList)}
      />

      <VirtualTrackList
        tracks={filteredTracks}
        sourceLabel={artistName}
        scrollToIndexRef={scrollToIndexRef}
        emptyMessage={query ? `No drops match "${query}".` : 'No drops found.'}
        onEmptyReset={
          query || activeYear !== 'All'
            ? () => {
                setQuery('');
                setActiveYear('All');
              }
            : undefined
        }
      />
    </div>
  );
}

const DECADE_FILTERS = ['All', '2020s', '2010s', '2000s', '90s', 'Classics'] as const;

function matchesDecade(yearVal: string | number, decade: string): boolean {
  if (decade === 'All') return true;
  const y = Number.parseInt(String(yearVal ?? ''), 10);
  if (Number.isNaN(y)) return false;
  if (decade === '2020s') return y >= 2020;
  if (decade === '2010s') return y >= 2010 && y < 2020;
  if (decade === '2000s') return y >= 2000 && y < 2010;
  if (decade === '90s') return y >= 1990 && y < 2000;
  return y < 1990;
}

function pickMosaicCovers(tracks: Track[]): string[] {
  const covers: string[] = [];
  const seenArtists = new Set<string>();
  const seenUrls = new Set<string>();
  for (const t of tracks) {
    if (!t.cover_url) continue;
    const a = foldSearchText(t.artist.split(/[;,]/)[0] ?? '');
    if (a && seenArtists.has(a)) continue;
    const url = getTrackCoverUrl(t);
    if (seenUrls.has(url)) continue;
    if (a) seenArtists.add(a);
    seenUrls.add(url);
    covers.push(url);
    if (covers.length >= 4) break;
  }
  return covers;
}

export function GenreDetailPage() {
  const { name } = useParams();
  const navigate = useNavigate();
  const genreName = name ? decodeURIComponent(name) : '';
  const { catalog, isLoading, isFullReady } = useCatalog();
  const showToast = useUiStore((s) => s.showToast);
  const currentTrackId = usePlayerStore((s) => s.queue[s.currentIndex]?.id ?? null);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const activeSourceLabel = usePlayerStore((s) => s.sourceLabel);
  const queueLen = usePlayerStore((s) => s.queue.length);
  const playTracks = usePlayerStore((s) => s.playTracks);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const artistsDrag = useDragScroll<HTMLDivElement>();
  const roomsDrag = useDragScroll<HTMLDivElement>();

  const heroRef = useRef<HTMLElement | null>(null);
  const scrollToIndexRef = useRef<((idx: number) => void) | null>(null);
  const showMiniHeader = useHeroOutOfView(heroRef);

  const [query, setQuery] = useState('');
  const [activeDecade, setActiveDecade] = useState<string>('All');
  const [sortMode, setSortMode] = useState<SortMode>('curated');
  const deferredQuery = useDeferredValue(query);

  useEffect(() => {
    if (!genreName) return;
    setQuery('');
    setActiveDecade('All');
    setSortMode('curated');
  }, [genreName]);

  const genreTracks = useMemo(() => {
    if (!catalog || !genreName) return [];
    const target = foldSearchText(genreName);
    return catalog.tracks.filter(
      (t) => !t.hidden && t.genres.some((g) => foldSearchText(g) === target),
    );
  }, [catalog, genreName]);

  const topArtists = useMemo(() => {
    if (!catalog) return [];
    const names = getTopArtists(genreTracks, 10);
    const byFold = new Map<string, HydratedCatalog['all_artists'][number]>();
    for (const a of catalog.all_artists) byFold.set(foldSearchText(a.name), a);
    return names.map((n) => ({
      name: n,
      img: byFold.get(foldSearchText(n))?.img ?? '',
    }));
  }, [catalog, genreTracks]);

  const relatedRooms = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of genreTracks) {
      for (const pl of t.playlists) {
        if (!isEraPlaylist(pl)) counts.set(pl, (counts.get(pl) ?? 0) + 1);
      }
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 6);
  }, [genreTracks]);

  const filteredTracks = useMemo(() => {
    const q = foldSearchText(deferredQuery);
    const base = genreTracks.filter((t) => {
      if (!matchesDecade(t.year, activeDecade)) return false;
      if (q && !foldSearchText(`${t.title} ${t.artist} ${t.album} ${t.year}`).includes(q)) {
        return false;
      }
      return true;
    });
    return applyTrackSort(base, sortMode);
  }, [genreTracks, activeDecade, deferredQuery, sortMode]);

  if (isLoading || !catalog || (!isFullReady && genreTracks.length === 0)) {
    return <DetailLoadingSkeleton />;
  }

  const mosaicCovers = pickMosaicCovers(genreTracks);
  const runtime = formatTotalRuntime(genreTracks);
  const yearSpan = getYearSpan(genreTracks);

  const decadePills: FilterPill[] = DECADE_FILTERS.map((dec) => ({
    id: dec,
    label: dec,
    count:
      dec === 'All'
        ? genreTracks.length
        : genreTracks.filter((t) => matchesDecade(t.year, dec)).length,
  })).filter((p) => p.id === 'All' || (p.count ?? 0) > 0);

  const isFiltered =
    activeDecade !== 'All' || deferredQuery.trim().length > 0 || sortMode !== 'curated';
  const activeTrackIndexInList = currentTrackId
    ? filteredTracks.findIndex((t) => t.id === currentTrackId)
    : -1;
  const miniIsPlaying = !isFiltered && queueLen > 0 && activeSourceLabel === genreName && isPlaying;

  const handleCycleSort = () => {
    triggerHaptic('selection');
    const next =
      ROOM_SORT_ORDER[(ROOM_SORT_ORDER.indexOf(sortMode) + 1) % ROOM_SORT_ORDER.length] ??
      'curated';
    setSortMode(next);
    showToast(`Sort: ${getSortLabel(next)}`);
  };

  const handleMiniPlayToggle = () => {
    if (!filteredTracks.length) return;
    if (!isFiltered && queueLen > 0 && activeSourceLabel === genreName) {
      triggerHaptic('light');
      void togglePlay();
      return;
    }
    triggerHaptic('medium');
    playTracks(filteredTracks, 0, { sourceLabel: genreName });
  };

  return (
    <div className="space-y-5">
      <EditorialDetailHero
        heroRef={heroRef}
        accentColor="#f6b856"
        title={genreName}
        linerNote={catalog.genres[genreName]?.desc || `Curated ${genreName} archive.`}
        tracks={filteredTracks}
        isFiltered={isFiltered}
        sourceLabel={genreName}
        artwork={
          mosaicCovers.length >= 4 ? (
            <div className="grid grid-cols-2 gap-[2px] h-44 w-44 sm:h-48 sm:w-48 overflow-hidden rounded-2xl border border-white/15 bg-obsidian-950 shadow-[0_24px_56px_rgba(0,0,0,0.8)]">
              {mosaicCovers.map((src) => (
                <img
                  key={src}
                  src={src}
                  alt=""
                  width={96}
                  height={96}
                  fetchPriority="high"
                  decoding="async"
                  onError={(e) => {
                    const img = e.currentTarget;
                    if (!img.dataset.fallback) {
                      img.dataset.fallback = '1';
                      img.src = FALLBACK_COVER;
                    }
                  }}
                  className="h-full w-full object-cover bg-obsidian-800"
                />
              ))}
            </div>
          ) : (
            <div className="h-44 w-44 sm:h-48 sm:w-48 overflow-hidden rounded-2xl border border-white/15 bg-obsidian-800 shadow-[0_24px_56px_rgba(0,0,0,0.8)]">
              <img
                src={getTrackCoverUrl(genreTracks[0])}
                alt={genreName}
                width={192}
                height={192}
                fetchPriority="high"
                decoding="async"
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
          )
        }
        eyebrow={
          <span className="inline-flex items-center rounded-full border border-amber-gold/35 bg-amber-gold/12 px-2.5 py-1 text-[10px] font-mono font-bold uppercase tracking-[0.16em] text-amber-gold">
            Sonic Genre
          </span>
        }
        metaLine={
          <>
            <span>{genreTracks.length} curated drops</span>
            {runtime && <span>· {runtime}</span>}
            {yearSpan && <span>· {yearSpan}</span>}
          </>
        }
      />

      {/* Signature Artists in this Genre */}
      {topArtists.length > 0 && (
        <section aria-label="Signature artists" className="space-y-2.5">
          <h2 className="text-xs sm:text-sm font-extrabold uppercase tracking-[0.12em] text-slate-300">
            Signature Voices
          </h2>
          <div
            ref={artistsDrag.ref}
            {...artistsDrag.dragHandlers}
            className="flex items-center gap-2 overflow-x-auto hide-scrollbar fade-edges-x pr-6 cursor-grab active:cursor-grabbing overscroll-x-contain"
          >
            {topArtists.map((a) => (
              <button
                key={a.name}
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  navigate(`/artist/${encodeURIComponent(a.name)}`);
                }}
                className="group inline-flex min-h-[40px] items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] pl-1.5 pr-3 py-1 hover:border-amber-gold/40 hover:bg-amber-gold/10 transition-colors flex-shrink-0 cursor-pointer"
              >
                <img
                  loading="lazy"
                  decoding="async"
                  width={28}
                  height={28}
                  src={a.img ? `/api/cover?url=${encodeURIComponent(a.img)}` : FALLBACK_COVER}
                  alt=""
                  onError={(e) => {
                    const img = e.currentTarget;
                    if (!img.dataset.fallback) {
                      img.dataset.fallback = '1';
                      img.src = FALLBACK_COVER;
                    }
                  }}
                  className="h-7 w-7 rounded-full object-cover bg-obsidian-800"
                />
                <span className="text-xs font-bold text-ivory-bright group-hover:text-amber-gold transition-colors whitespace-nowrap">
                  {a.name}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      {/* Related Listening Rooms */}
      {relatedRooms.length > 0 && (
        <section aria-label="Related listening rooms" className="space-y-2.5">
          <h2 className="text-xs sm:text-sm font-extrabold uppercase tracking-[0.12em] text-slate-300">
            Related Rooms
          </h2>
          <div
            ref={roomsDrag.ref}
            {...roomsDrag.dragHandlers}
            className="flex items-center gap-2 overflow-x-auto hide-scrollbar fade-edges-x pr-6 cursor-grab active:cursor-grabbing overscroll-x-contain"
          >
            {relatedRooms.map(([room, count]) => (
              <button
                key={room}
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  navigate(`/playlist/${encodeURIComponent(room)}`);
                }}
                className="group inline-flex min-h-[40px] items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] pl-1.5 pr-3 py-1 hover:border-amber-gold/40 hover:bg-amber-gold/10 transition-colors flex-shrink-0 cursor-pointer"
              >
                <img
                  loading="lazy"
                  decoding="async"
                  width={28}
                  height={28}
                  src={getPlaylistCoverThumbUrl(catalog.playlist_config[room]?.cover)}
                  alt=""
                  onError={(e) => {
                    const img = e.currentTarget;
                    if (!img.dataset.fallback) {
                      img.dataset.fallback = '1';
                      img.src = getPlaylistCoverUrl(catalog.playlist_config[room]?.cover);
                    }
                  }}
                  className="h-7 w-7 rounded-full object-cover bg-obsidian-800"
                />
                <span className="text-xs font-bold text-ivory-bright group-hover:text-amber-gold transition-colors whitespace-nowrap">
                  {room}
                </span>
                <span className="text-[10px] font-mono text-slate-400 tabular-nums">{count}</span>
              </button>
            ))}
          </div>
        </section>
      )}

      <StickyFilterRail
        pills={decadePills}
        activePill={activeDecade}
        onSelectPill={setActiveDecade}
        searchQuery={query}
        onSearchChange={setQuery}
        totalCount={genreTracks.length}
        filteredCount={filteredTracks.length}
        placeholder={`Filter ${genreTracks.length} ${genreName} drops…`}
        sortMode={sortMode}
        sortLabel={getSortLabel(sortMode)}
        onCycleSort={handleCycleSort}
        showMiniHeader={showMiniHeader}
        miniTitle={genreName}
        miniCover={mosaicCovers[0] ?? getTrackCoverUrl(genreTracks[0])}
        miniIsPlaying={miniIsPlaying}
        onMiniPlayToggle={handleMiniPlayToggle}
        activeTrackIndexInList={activeTrackIndexInList}
        onJumpToActive={() => scrollToIndexRef.current?.(activeTrackIndexInList)}
      />

      <VirtualTrackList
        tracks={filteredTracks}
        sourceLabel={genreName}
        scrollToIndexRef={scrollToIndexRef}
        emptyMessage={query ? `No drops match "${query}".` : 'No drops in this era.'}
        onEmptyReset={
          query || activeDecade !== 'All'
            ? () => {
                setQuery('');
                setActiveDecade('All');
              }
            : undefined
        }
      />
    </div>
  );
}
