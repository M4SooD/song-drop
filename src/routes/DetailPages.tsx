import * as Dialog from '@radix-ui/react-dialog';
import type { HydratedCatalog, Track, VisualItem } from '@shared/types';
import {
  ArrowDown,
  Bookmark,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Download,
  Loader2,
  Maximize2,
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
  useCallback,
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
import { useCatalog } from '@/hooks/useCatalog';
import { useDragScroll } from '@/hooks/useDragScroll';
import { useVisuals } from '@/hooks/useVisuals';
import { fetchFullCatalog } from '@/services/catalogClient';
import { downloadTrackOffline, listOfflineTrackIds } from '@/services/offlineVault';
import { triggerHaptic } from '@/services/telegram';
import { useLibraryStore } from '@/stores/libraryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';
import { foldSearchText, isEraPlaylist, splitTrackArtists } from '@/workers/catalogEngine';

function safeDecodeParam(param: string | undefined): string {
  if (!param) return '';
  if (!param.includes('%')) return param;
  try {
    return decodeURIComponent(param);
  } catch {
    return param;
  }
}

function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function hexToRgbTriplet(hex: string): string {
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return '246, 184, 86';
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return `${r}, ${g}, ${b}`;
}

/**
 * Clamp dark Tailwind-900/950 room hex colors to luminous, WCAG AA+ accents on #0b0d15 obsidian.
 * Blues/indigos/violets (200°-290°) require higher lightness (>= 74%) to read crisply on dark surfaces.
 */
export function makeLegibleAccent(hex: string): string {
  const clean = hex.trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return '#f6b856';
  const r = Number.parseInt(clean.slice(0, 2), 16) / 255;
  const g = Number.parseInt(clean.slice(2, 4), 16) / 255;
  const b = Number.parseInt(clean.slice(4, 6), 16) / 255;

  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  let s = 0;
  let l = (max + min) / 2;

  if (d !== 0) {
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    if (max === r) h = ((g - b) / d + (g < b ? 6 : 0)) * 60;
    else if (max === g) h = ((b - r) / d + 2) * 60;
    else h = ((r - g) / d + 4) * 60;
  }

  if (s < 0.18) {
    l = Math.max(l, 0.76);
    s = Math.min(s, 0.14);
  } else if (h >= 200 && h <= 290) {
    l = Math.min(Math.max(l, 0.74), 0.84);
    s = Math.min(Math.max(s, 0.55), 0.88);
  } else {
    l = Math.min(Math.max(l, 0.68), 0.82);
    s = Math.min(Math.max(s, 0.55), 0.88);
  }

  const hue2rgb = (p: number, q: number, t: number): number => {
    let tt = t;
    if (tt < 0) tt += 1;
    if (tt > 1) tt -= 1;
    if (tt < 1 / 6) return p + (q - p) * 6 * tt;
    if (tt < 1 / 2) return q;
    if (tt < 2 / 3) return p + (q - p) * (2 / 3 - tt) * 6;
    return p;
  };

  let outR: number;
  let outG: number;
  let outB: number;
  if (s === 0) {
    outR = outG = outB = l;
  } else {
    const q = l < 0.5 ? l * (1 + s) : l + s - l * s;
    const p = 2 * l - q;
    const hn = h / 360;
    outR = hue2rgb(p, q, hn + 1 / 3);
    outG = hue2rgb(p, q, hn);
    outB = hue2rgb(p, q, hn - 1 / 3);
  }

  const toHex = (v: number) =>
    Math.round(v * 255)
      .toString(16)
      .padStart(2, '0');
  return `#${toHex(outR)}${toHex(outG)}${toHex(outB)}`;
}

function handleCoverFallback(img: HTMLImageElement, fullUrl?: string): void {
  if (fullUrl && !img.dataset.fb1) {
    img.dataset.fb1 = '1';
    img.src = fullUrl;
  } else if (!img.dataset.fb2) {
    img.dataset.fb2 = '1';
    img.src = FALLBACK_COVER;
  }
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

/** Exact folded artist token match (comma-safe for "Tyler, The Creator", prevents "Sia" -> "Asian Dub Foundation") */
function matchesExactArtist(trackArtist: string, targetArtist: string): boolean {
  const target = foldSearchText(targetArtist);
  if (!target) return false;
  if (foldSearchText(trackArtist) === target) return true;
  const tokens = splitTrackArtists(trackArtist).flatMap((part) =>
    part
      .split(/\s+(?:feat\.?|ft\.?|featuring|with)\s+/i)
      .map((p) => foldSearchText(p))
      .filter(Boolean),
  );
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

export interface SignatureArtistEntry {
  name: string;
  count: number;
}

/**
 * Live curated signature artists computed directly from room tracks (zero 0-track ghosts).
 * Ranks by total room appearances, then lead-artist appearances, with a minimum count threshold.
 */
export function getSignatureArtists(tracks: Track[], limit = 4): SignatureArtistEntry[] {
  const stats = new Map<string, { name: string; total: number; lead: number }>();
  for (const t of tracks) {
    const artists = splitTrackArtists(t.artist);
    for (let i = 0; i < artists.length; i++) {
      const raw = artists[i];
      if (!raw) continue;
      const key = foldSearchText(raw);
      if (!key) continue;
      const prev = stats.get(key);
      if (prev) {
        prev.total += 1;
        if (i === 0) prev.lead += 1;
      } else {
        stats.set(key, { name: raw, total: 1, lead: i === 0 ? 1 : 0 });
      }
    }
  }

  const sorted = [...stats.values()].sort(
    (a, b) => b.total - a.total || b.lead - a.lead || a.name.localeCompare(b.name),
  );
  const preferredMin = tracks.length >= 40 ? 3 : tracks.length >= 15 ? 2 : 1;
  for (const threshold of [preferredMin, 2, 1]) {
    const qualified = sorted.filter((s) => s.total >= threshold);
    if (qualified.length >= 3 || threshold === 1) {
      return qualified.slice(0, limit).map((s) => ({ name: s.name, count: s.total }));
    }
  }
  return [];
}

function getTopArtists(tracks: Track[], limit = 6): string[] {
  return getSignatureArtists(tracks, limit).map((a) => a.name);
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

function splitRoomDesc(desc?: string): { linerNote: string } {
  if (!desc) return { linerNote: '' };
  const parts = desc.split(/\s*[•·]\s*/);
  return { linerNote: (parts[0] ?? '').trim() };
}

function useHeroOutOfView(): {
  heroRef: (node: HTMLElement | null) => void;
  scrolledPast: boolean;
} {
  const [heroEl, setHeroEl] = useState<HTMLElement | null>(null);
  const [scrolledPast, setScrolledPast] = useState(false);

  useEffect(() => {
    if (!heroEl || typeof IntersectionObserver === 'undefined') return;
    const obs = new IntersectionObserver(
      (entries) => {
        const entry = entries[0];
        if (entry) setScrolledPast(!entry.isIntersecting);
      },
      { rootMargin: '-60px 0px 0px 0px', threshold: 0 },
    );
    obs.observe(heroEl);
    return () => obs.disconnect();
  }, [heroEl]);

  return { heroRef: setHeroEl, scrolledPast };
}

async function shareDetailPage(
  title: string,
  showToast: (msg: string) => void,
  customUrl?: string,
): Promise<void> {
  const url = customUrl || (typeof window !== 'undefined' ? window.location.href : '');
  triggerHaptic('light');
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      await navigator.share({ title: `${title} — The Song Drop`, url });
      return;
    }
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') return;
  }
  try {
    if (typeof navigator !== 'undefined' && navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(url);
      showToast('Link copied to clipboard');
      return;
    }
    showToast('Could not share link');
  } catch {
    showToast('Could not copy link');
  }
}

function isQueueMatchingContext(
  tracks: Track[],
  isFiltered: boolean,
  sourceLabel: string,
  sourcePlaylist: string | undefined,
): boolean {
  const st = usePlayerStore.getState();
  if (!st.queue.length) return false;
  if (isFiltered) {
    return (
      st.originalQueue.length === tracks.length &&
      st.originalQueue[0]?.id === tracks[0]?.id &&
      ((sourcePlaylist && st.sourcePlaylist === sourcePlaylist) ||
        (!sourcePlaylist && !st.sourcePlaylist && st.sourceLabel === sourceLabel))
    );
  }
  return (
    (Boolean(sourcePlaylist) && st.sourcePlaylist === sourcePlaylist) ||
    (!sourcePlaylist && !st.sourcePlaylist && st.sourceLabel === sourceLabel)
  );
}

function DetailLoadingSkeleton() {
  return (
    <div className="space-y-5 animate-pulse">
      <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-5 sm:p-6 flex flex-col sm:flex-row items-center gap-5">
        <div className="h-40 w-40 sm:h-48 sm:w-48 rounded-2xl bg-white/[0.06] flex-shrink-0" />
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
  accentColor?: string;
  showMiniHeader: boolean;
  miniTitle: string;
  miniCover?: string;
  miniIsPlaying: boolean;
  onMiniPlayToggle: () => void;
  activeTrackIndexInList: number;
  onJumpToActive?: () => void;
}

/**
 * Sticky unified Mini-Header (revealed on scroll) + Clean Filter Pills (no numbers) + Expandable Search.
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
  accentColor = '#f6b856',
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
  const activePillObj = pills.find((p) => p.id === activePill);
  const safeAccent = makeLegibleAccent(accentColor);
  const rgb = hexToRgbTriplet(safeAccent);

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
                decoding="async"
                src={miniCover}
                alt=""
                width={28}
                height={28}
                onError={(e) => handleCoverFallback(e.currentTarget)}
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
                style={{
                  borderColor: `rgba(${rgb}, 0.38)`,
                  background: `rgba(${rgb}, 0.14)`,
                  color: safeAccent,
                }}
                className="inline-flex min-h-[40px] sm:min-h-[36px] items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] font-mono font-bold hover:brightness-110 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 transition-all cursor-pointer"
              >
                <span
                  className="h-1.5 w-1.5 rounded-full animate-pulse"
                  style={{ background: safeAccent }}
                />
                <span>#{activeTrackIndexInList + 1}</span>
                <ArrowDown className="h-2.5 w-2.5" aria-hidden="true" />
              </button>
            )}
            <button
              type="button"
              onClick={onMiniPlayToggle}
              aria-label={miniIsPlaying ? `Pause ${miniTitle}` : `Play ${miniTitle}`}
              style={{ background: safeAccent }}
              className="inline-flex h-10 w-10 items-center justify-center rounded-full text-obsidian-950 shadow-md hover:brightness-110 active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 transition-all cursor-pointer"
            >
              {miniIsPlaying ? (
                <Pause className="h-4 w-4 fill-current" aria-hidden="true" />
              ) : (
                <Play className="h-4 w-4 fill-current ml-0.5" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>
      )}

      {showInput ? (
        <div className="space-y-1.5">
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
                onKeyDown={(e) => {
                  if (e.key === 'Escape') {
                    onSearchChange('');
                    setSearchExpanded(false);
                  }
                }}
                aria-label="Filter tracks"
                placeholder={placeholder ?? `Filter ${totalCount} tracks…`}
                className="w-full min-h-[40px] rounded-full border border-white/12 bg-white/[0.05] pl-10 pr-11 py-2 text-base sm:text-sm text-ivory-bright placeholder:text-slate-400 focus:border-white/30 focus:outline-none"
              />
              {(searchQuery || hasPills) && (
                <button
                  type="button"
                  onClick={() => {
                    onSearchChange('');
                    setSearchExpanded(false);
                  }}
                  aria-label={searchQuery ? 'Clear filter' : 'Close filter search'}
                  className="absolute right-0.5 top-1/2 -translate-y-1/2 inline-flex h-10 w-10 items-center justify-center rounded-full text-slate-400 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 cursor-pointer"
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
          </div>
          {hasPills && activePill !== 'All' && (
            <div className="flex items-center gap-1.5 text-[11px]">
              <span className="text-slate-400">Scoped to:</span>
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('selection');
                  onSelectPill('All');
                }}
                style={{
                  borderColor: `rgba(${rgb}, 0.42)`,
                  background: `rgba(${rgb}, 0.15)`,
                  color: safeAccent,
                }}
                className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold hover:brightness-115 transition-all cursor-pointer"
              >
                <span>{activePillObj?.label ?? activePill}</span>
                <X className="h-3 w-3" aria-hidden="true" />
              </button>
            </div>
          )}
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
                  style={
                    active
                      ? {
                          background: safeAccent,
                          borderColor: safeAccent,
                          color: '#07080c',
                          boxShadow: `0 4px 14px rgba(${rgb}, 0.24)`,
                        }
                      : undefined
                  }
                  className={`inline-flex min-h-[40px] sm:min-h-[36px] items-center rounded-full px-3.5 py-1.5 text-[11px] leading-none font-bold whitespace-nowrap flex-shrink-0 border focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 transition-all cursor-pointer ${
                    active
                      ? ''
                      : 'border-white/[0.09] bg-white/[0.045] text-slate-300 hover:text-white hover:bg-white/[0.09] hover:border-white/[0.18]'
                  }`}
                >
                  <span>{p.label}</span>
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => {
              triggerHaptic('light');
              setSearchExpanded(true);
            }}
            aria-label="Search within list"
            title="Filter tracks"
            className="inline-flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full border border-white/12 bg-white/[0.05] text-slate-300 hover:border-white/30 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 transition-colors cursor-pointer"
          >
            <Search className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      )}
    </div>
  );
}

interface RoomPillRailProps {
  title: string;
  rooms: string[];
  catalog: HydratedCatalog;
  headerRight?: ReactNode;
  borderTop?: boolean;
}

function RoomPillRail({
  title,
  rooms,
  catalog,
  headerRight,
  borderTop = false,
}: RoomPillRailProps) {
  const navigate = useNavigate();
  const drag = useDragScroll<HTMLDivElement>();
  if (!rooms.length) return null;

  return (
    <section
      aria-label={title}
      className={`${borderTop ? 'pt-4 border-t border-white/[0.08]' : ''} space-y-2.5`}
    >
      <div className="flex items-center justify-between">
        <h2 className="text-xs sm:text-sm font-extrabold uppercase tracking-[0.12em] text-slate-300">
          {title}
        </h2>
        {headerRight}
      </div>
      <div
        ref={drag.ref}
        {...drag.dragHandlers}
        className="flex items-center gap-2 overflow-x-auto hide-scrollbar fade-edges-x pr-6 cursor-grab active:cursor-grabbing overscroll-x-contain"
      >
        {rooms.map((room) => (
          <button
            key={room}
            type="button"
            onClick={() => {
              triggerHaptic('light');
              navigate(`/playlist/${encodeURIComponent(room)}`);
            }}
            className="group inline-flex min-h-[40px] items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] pl-1.5 pr-3.5 py-1 hover:border-amber-gold/40 hover:bg-amber-gold/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 transition-colors flex-shrink-0 cursor-pointer"
          >
            <img
              loading="lazy"
              decoding="async"
              width={28}
              height={28}
              src={getPlaylistCoverThumbUrl(catalog.playlist_config[room]?.cover)}
              alt=""
              onError={(e) =>
                handleCoverFallback(
                  e.currentTarget,
                  getPlaylistCoverUrl(catalog.playlist_config[room]?.cover),
                )
              }
              className="h-7 w-7 rounded-full object-cover bg-obsidian-800"
            />
            <span className="text-xs font-bold text-ivory-bright group-hover:text-amber-gold transition-colors whitespace-nowrap">
              {room}
            </span>
          </button>
        ))}
      </div>
    </section>
  );
}

interface EditorialHeroProps {
  heroRef?: ((node: HTMLElement | null) => void) | RefObject<HTMLElement | null>;
  artwork: ReactNode;
  ambientCover?: string;
  lightboxCover?: string;
  lightboxCaption?: string;
  accentColor?: string;
  watermark?: string;
  eyebrow: ReactNode;
  title: string;
  linerNote?: string;
  chips?: ReactNode;
  metaLine: ReactNode;
  footerSlot?: ReactNode;
  extraActions?: ReactNode;
  shareUrl?: string;
  tracks: Track[];
  isFiltered?: boolean;
  sourceLabel: string;
  sourcePlaylist?: string;
  pinRoomName?: string;
}

function EditorialDetailHero({
  heroRef,
  artwork,
  ambientCover,
  lightboxCover,
  lightboxCaption,
  accentColor = '#f6b856',
  watermark,
  eyebrow,
  title,
  linerNote,
  chips,
  metaLine,
  footerSlot,
  extraActions,
  shareUrl,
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
  const origLen = usePlayerStore((s) => s.originalQueue.length);
  const origFirstId = usePlayerStore((s) => s.originalQueue[0]?.id);
  const playTracks = usePlayerStore((s) => s.playTracks);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const pinnedRooms = useLibraryStore((s) => s.pinnedRooms);
  const togglePinnedRoom = useLibraryStore((s) => s.togglePinnedRoom);
  const showToast = useUiStore((s) => s.showToast);

  const [lightboxOpen, setLightboxOpen] = useState(false);

  const isPinned = Boolean(pinRoomName && pinnedRooms.includes(pinRoomName));
  const safeAccent = makeLegibleAccent(accentColor);
  const rgb = hexToRgbTriplet(safeAccent);

  const isContextMatch =
    queueLen > 0 &&
    ((Boolean(sourcePlaylist) && activeSourcePlaylist === sourcePlaylist) ||
      (!sourcePlaylist && !activeSourcePlaylist && activeSourceLabel === sourceLabel));
  const isContextActive =
    isContextMatch && (!isFiltered || (origLen === tracks.length && origFirstId === tracks[0]?.id));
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
      className="relative overflow-hidden rounded-3xl border border-white/10 p-4 sm:p-7 shadow-[0_24px_60px_-24px_rgba(0,0,0,0.9)]"
      style={{
        background: `radial-gradient(ellipse 90% 75% at 50% -10%, rgba(${rgb}, 0.24), transparent 66%), radial-gradient(ellipse 60% 60% at 95% 95%, rgba(${rgb}, 0.12), transparent 70%), #0b0d15`,
      }}
    >
      {/* Subtle 0Hz Blurred Cover Atmospheric Wash + Accent Top Specular Hairline */}
      {ambientCover && (
        <img
          src={ambientCover}
          alt=""
          aria-hidden="true"
          decoding="async"
          className="pointer-events-none select-none absolute inset-0 h-full w-full object-cover blur-3xl saturate-150 opacity-[0.16]"
          style={{ transform: 'translate3d(0, 0, 0) scale(1.25)' }}
        />
      )}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-x-0 top-0 h-px"
        style={{
          background: `linear-gradient(to right, transparent, rgba(${rgb}, 0.55), transparent)`,
        }}
      />

      {watermark && (
        <div
          aria-hidden="true"
          className="pointer-events-none select-none absolute -right-3 -bottom-6 font-black text-[110px] sm:text-[156px] leading-none tracking-[-0.04em] text-white/[0.04] tabular-nums"
        >
          {watermark}
        </div>
      )}

      <div className="relative z-10 grid grid-cols-[auto_minmax(0,1fr)] items-center sm:items-start gap-x-3.5 gap-y-3 sm:gap-x-7 sm:gap-y-2.5 text-left">
        {/* Artwork Stage (Click to Enlarge Lightbox when lightboxCover is set) */}
        <div className="relative z-0 flex-shrink-0 sm:row-span-2 sm:self-center">
          {lightboxCover ? (
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                setLightboxOpen(true);
              }}
              aria-label={`View full cover artwork for ${title}`}
              className="group relative block rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 cursor-zoom-in"
            >
              {artwork}
              <span
                aria-hidden="true"
                className="pointer-events-none absolute right-1.5 bottom-1.5 sm:right-2 sm:bottom-2 inline-flex h-6 w-6 sm:h-7 sm:w-7 items-center justify-center rounded-full bg-obsidian-950/70 border border-white/15 text-ivory-bright/85 opacity-75 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 backdrop-blur-md transition-opacity"
              >
                <Maximize2 className="h-3 w-3 sm:h-3.5 sm:w-3.5" />
              </span>
            </button>
          ) : (
            artwork
          )}
        </div>

        {/* Top Lockup: Eyebrow, Title & Meta (side-by-side with 96px sleeve on mobile) */}
        <div className="relative z-10 min-w-0 flex flex-col items-start space-y-1 sm:space-y-2 w-full">
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">{eyebrow}</div>

          <h1
            dir="auto"
            className="text-xl sm:text-3xl font-extrabold tracking-[-0.03em] text-ivory-bright leading-[1.12] max-w-full"
          >
            {title}
          </h1>

          <div className="flex flex-wrap items-center gap-x-1.5 sm:gap-x-2 gap-y-0.5 text-[11px] font-mono text-slate-400 tabular-nums">
            {metaLine}
          </div>
        </div>

        {/* Lower Editorial Body: Liner Note, Chips & Single-Row Action Bar */}
        <div className="relative z-10 col-span-2 sm:col-span-1 sm:col-start-2 min-w-0 flex flex-col items-start space-y-2.5 w-full">
          {linerNote && (
            <p
              dir="auto"
              className="text-xs sm:text-[13px] italic text-slate-300/90 leading-relaxed max-w-xl border-l-2 pl-2.5 sm:pl-3"
              style={{ borderColor: `rgba(${rgb}, 0.65)` }}
            >
              “{linerNote}”
            </p>
          )}

          {chips && <div className="w-full">{chips}</div>}

          {/* Action Bar (all 5 buttons fit cleanly on one row at 390px) */}
          <div className="flex flex-wrap items-center gap-1.5 sm:gap-2 pt-0.5">
            <button
              type="button"
              disabled={!tracks.length}
              onClick={handlePrimaryPlay}
              style={
                isContextPlaying
                  ? {
                      background: safeAccent,
                      boxShadow: `0 8px 24px -4px rgba(${rgb}, 0.44)`,
                    }
                  : undefined
              }
              className={`inline-flex min-h-[40px] sm:min-h-[42px] min-w-[78px] sm:min-w-[112px] justify-center items-center gap-1.5 sm:gap-2 rounded-full px-3 sm:px-5 py-2 sm:py-2.5 text-xs font-extrabold active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 transition-all disabled:opacity-40 cursor-pointer ${
                isContextPlaying
                  ? 'text-obsidian-950'
                  : 'bg-matte-ivory text-obsidian-950 shadow-[0_8px_24px_-4px_rgba(246,184,86,0.26)] hover:bg-white'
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
              className="inline-flex min-h-[40px] sm:min-h-[42px] items-center gap-1.5 rounded-full border border-white/[0.11] bg-white/[0.06] backdrop-blur-md px-2.5 sm:px-4 py-2 sm:py-2.5 text-xs font-bold text-ivory-bright hover:bg-white/[0.11] hover:border-white/25 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 transition-all disabled:opacity-40 cursor-pointer"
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
                style={
                  isPinned
                    ? {
                        borderColor: `rgba(${rgb}, 0.55)`,
                        background: `rgba(${rgb}, 0.18)`,
                        color: safeAccent,
                      }
                    : undefined
                }
                className={`inline-flex h-10 w-10 sm:h-[42px] sm:w-[42px] items-center justify-center rounded-full border active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 transition-all cursor-pointer ${
                  isPinned
                    ? ''
                    : 'border-white/14 bg-white/[0.06] text-slate-200 hover:border-white/30 hover:text-white'
                }`}
              >
                <Bookmark
                  className={`h-4 w-4 ${isPinned ? 'fill-current' : ''}`}
                  aria-hidden="true"
                />
              </button>
            )}

            {extraActions}

            <button
              type="button"
              onClick={() => void shareDetailPage(title, showToast, shareUrl)}
              aria-label={`Share ${title}`}
              title="Share link"
              className="inline-flex h-10 w-10 sm:h-[42px] sm:w-[42px] items-center justify-center rounded-full border border-white/14 bg-white/[0.06] text-slate-200 hover:border-white/30 hover:text-white active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 transition-all cursor-pointer"
            >
              <Share2 className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>

          {footerSlot && <div className="w-full pt-1">{footerSlot}</div>}
        </div>
      </div>

      {/* Centered Full-Screen Cover Artwork Lightbox */}
      {lightboxCover && (
        <Dialog.Root open={lightboxOpen} onOpenChange={setLightboxOpen}>
          <Dialog.Portal>
            <Dialog.Overlay className="fixed inset-0 z-[90] bg-obsidian-950/85 backdrop-blur-xl" />
            <Dialog.Content
              aria-describedby={undefined}
              className="modal-pop-spring fixed left-1/2 top-1/2 z-[100] flex w-[min(90vw,460px)] flex-col items-center gap-3.5 focus:outline-none"
            >
              <div className="relative w-full aspect-square overflow-hidden rounded-3xl border border-white/15 bg-obsidian-900 shadow-[0_32px_90px_rgba(0,0,0,0.85)]">
                <img
                  src={lightboxCover}
                  alt={title}
                  onError={(e) => handleCoverFallback(e.currentTarget)}
                  className="h-full w-full object-cover"
                />
                <Dialog.Close
                  aria-label="Close cover preview"
                  className="absolute top-3 right-3 inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-obsidian-950/75 text-ivory-bright hover:bg-obsidian-900 backdrop-blur-md transition-colors cursor-pointer"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </Dialog.Close>
              </div>
              <div className="text-center space-y-0.5 px-4">
                <Dialog.Title className="text-base font-extrabold text-ivory-bright">
                  {title}
                </Dialog.Title>
                {lightboxCaption && <p className="text-xs text-slate-400">{lightboxCaption}</p>}
              </div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      )}
    </section>
  );
}

export function PlaylistDetailPage() {
  const { name } = useParams();
  const navigate = useNavigate();
  const roomName = safeDecodeParam(name);
  const { catalog, isLoading, isFullReady, isError } = useCatalog();
  const recordRecentPlaylist = useLibraryStore((s) => s.recordRecentPlaylist);
  const currentTrackId = usePlayerStore((s) => s.queue[s.currentIndex]?.id ?? null);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const activeSourcePlaylist = usePlayerStore((s) => s.sourcePlaylist);
  const queueLen = usePlayerStore((s) => s.queue.length);
  const playTracks = usePlayerStore((s) => s.playTracks);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const showToast = useUiStore((s) => s.showToast);

  const { heroRef, scrolledPast: showMiniHeader } = useHeroOutOfView();
  const scrollToIndexRef = useRef<((idx: number) => void) | null>(null);

  const [activeSub, setActiveSub] = useState('All');
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);

  const [offlineIds, setOfflineIds] = useState<Set<string>>(() => new Set());
  const [dlProgress, setDlProgress] = useState<{ done: number; total: number } | null>(null);
  const dlCancelRef = useRef(false);

  useEffect(() => {
    if (!roomName) return;
    document.title = `${roomName} — The Song Drop`;
    setActiveSub('All');
    setQuery('');
    dlCancelRef.current = true;
    setDlProgress(null);
    return () => {
      document.title = 'The Song Drop';
    };
  }, [roomName]);

  useEffect(() => {
    let cancelled = false;
    void listOfflineTrackIds()
      .then((ids) => {
        if (!cancelled) setOfflineIds(new Set(ids));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const roomTracks = useMemo(() => {
    if (!catalog || !roomName) return [];
    return catalog.tracks.filter((t) => !t.hidden && t.playlists.includes(roomName));
  }, [catalog, roomName]);

  const searchIndex = useMemo(
    () =>
      roomTracks.map((t) => ({
        track: t,
        hay: foldSearchText(`${t.title} ${t.artist} ${t.album} ${t.year}`),
      })),
    [roomTracks],
  );

  useEffect(() => {
    if (roomName && (catalog?.playlist_config[roomName] || roomTracks.length > 0)) {
      recordRecentPlaylist(roomName);
    }
  }, [roomName, catalog, roomTracks.length, recordRecentPlaylist]);

  const isFiltered = activeSub !== 'All' || deferredQuery.trim().length > 0;

  useEffect(() => {
    if (isFullReady && !isFiltered && roomName && roomTracks.length > 0) {
      usePlayerStore.getState().hydrateQueueTracks(roomName, roomTracks);
    }
  }, [isFullReady, isFiltered, roomName, roomTracks]);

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
    const base: Track[] = [];
    for (const entry of searchIndex) {
      const { track: t, hay } = entry;
      if (activeSub !== 'All' && (t.playlist_subfilters?.[roomName] || '') !== activeSub) {
        continue;
      }
      if (q && !hay.includes(q)) continue;
      base.push(t);
    }
    return base;
  }, [searchIndex, activeSub, roomName, deferredQuery]);

  const eraChronoList = useMemo(() => {
    if (!catalog) return [];
    return Object.keys(catalog.playlists)
      .filter((p) => isEraPlaylist(p) && (catalog.playlists[p] ?? 0) > 0)
      .sort((a, b) => getEraSortKey(a) - getEraSortKey(b));
  }, [catalog]);

  const signatureArtists = useMemo(() => getSignatureArtists(roomTracks, 4), [roomTracks]);
  const primaryGenre = useMemo(() => getTopGenres(roomTracks, 1)[0] ?? '', [roomTracks]);
  const runtime = useMemo(() => formatTotalRuntime(roomTracks), [roomTracks]);
  const yearSpan = useMemo(() => getYearSpan(roomTracks), [roomTracks]);
  const activeTrackIndexInList = useMemo(
    () => (currentTrackId ? filteredTracks.findIndex((t) => t.id === currentTrackId) : -1),
    [currentTrackId, filteredTracks],
  );

  const cfg = catalog?.playlist_config[roomName];
  const eraMode = isEraPlaylist(roomName);
  const collectionName = cfg?.col || '';

  const siblingRooms = useMemo(() => {
    if (!catalog || !collectionName || eraMode) return [];
    return (catalog.collections[collectionName]?.playlists ?? [])
      .filter((p) => p !== roomName && (catalog.playlists[p] ?? 0) > 0)
      .slice(0, 12);
  }, [catalog, collectionName, eraMode, roomName]);

  const allOfflineSaved = useMemo(
    () => roomTracks.length > 0 && roomTracks.every((t) => offlineIds.has(t.id)),
    [roomTracks, offlineIds],
  );

  const handleDownloadPlaylist = useCallback(async () => {
    if (!roomTracks.length) return;
    if (dlProgress) {
      dlCancelRef.current = true;
      setDlProgress(null);
      showToast('Playlist download cancelled');
      return;
    }
    if (allOfflineSaved) {
      showToast('All tracks already saved offline');
      return;
    }
    const missing = roomTracks.filter((t) => !offlineIds.has(t.id));
    dlCancelRef.current = false;
    setDlProgress({ done: 0, total: missing.length });
    triggerHaptic('medium');
    showToast(`Saving ${missing.length} tracks offline…`);

    let done = 0;
    for (const track of missing) {
      if (dlCancelRef.current) break;
      try {
        await downloadTrackOffline(track.id, track.message_id);
        setOfflineIds((prev) => new Set(prev).add(track.id));
      } catch {
        // Skip failed individual track and continue
      }
      done += 1;
      if (!dlCancelRef.current) {
        setDlProgress({ done, total: missing.length });
      }
    }
    if (!dlCancelRef.current) {
      setDlProgress(null);
      triggerHaptic('success');
      showToast(`${roomName} saved for offline playback`);
    }
  }, [roomTracks, dlProgress, allOfflineSaved, offlineIds, roomName, showToast]);

  const handleMiniPlayToggle = useCallback(() => {
    if (!filteredTracks.length) return;
    if (isQueueMatchingContext(filteredTracks, isFiltered, roomName, roomName)) {
      triggerHaptic('light');
      void togglePlay();
      return;
    }
    triggerHaptic('medium');
    playTracks(filteredTracks, 0, {
      sourceLabel: roomName,
      sourcePlaylist: roomName,
      shuffle: false,
    });
    if (!isFiltered && !isFullReady && roomTracks.length < (catalog?.playlists[roomName] ?? 0)) {
      void fetchFullCatalog()
        .then((full) => {
          const fullRoomTracks = full.tracks.filter(
            (t) => !t.hidden && t.playlists.includes(roomName),
          );
          usePlayerStore.getState().hydrateQueueTracks(roomName, fullRoomTracks);
        })
        .catch(() => {});
    }
  }, [
    filteredTracks,
    isFiltered,
    roomName,
    togglePlay,
    playTracks,
    isFullReady,
    roomTracks.length,
    catalog?.playlists,
  ]);

  if (isError && !catalog) {
    return (
      <div className="rounded-3xl border border-white/10 bg-obsidian-900/90 p-6 text-center space-y-3">
        <p className="text-xs font-semibold text-slate-300">Could not load catalog.</p>
        <button
          type="button"
          onClick={() => location.reload()}
          className="inline-flex min-h-10 items-center rounded-full bg-matte-ivory px-4 py-2 text-xs font-extrabold text-obsidian-950 hover:bg-white cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  if (isLoading || !catalog || (!isFullReady && roomTracks.length === 0)) {
    return <DetailLoadingSkeleton />;
  }

  const collectionColor = collectionName ? catalog.collections[collectionName]?.color : undefined;
  const accentColor = makeLegibleAccent(cfg?.color || collectionColor || '#f6b856');
  const rgb = hexToRgbTriplet(accentColor);
  const coverArtists = getCoverFeaturedArtists(roomName);
  const { linerNote } = splitRoomDesc(cfg?.desc);
  const coverUrl = getPlaylistCoverUrl(cfg?.cover);

  const eraIdx = eraMode ? eraChronoList.indexOf(roomName) : -1;
  const prevEra = eraIdx > 0 ? eraChronoList[eraIdx - 1] : null;
  const nextEra =
    eraIdx >= 0 && eraIdx < eraChronoList.length - 1 ? eraChronoList[eraIdx + 1] : null;

  const miniIsPlaying =
    isPlaying &&
    queueLen > 0 &&
    activeSourcePlaylist === roomName &&
    isQueueMatchingContext(filteredTracks, isFiltered, roomName, roomName);

  const filterPills: FilterPill[] =
    subFilters.length > 0
      ? [{ id: 'All', label: 'All' }, ...subFilters.map(([sf]) => ({ id: sf, label: sf }))]
      : [];

  return (
    <div className="space-y-4">
      <EditorialDetailHero
        ambientCover={coverUrl}
        lightboxCover={coverUrl}
        lightboxCaption={
          coverArtists.length > 0 ? `Cover featuring ${coverArtists.join(' & ')}` : collectionName
        }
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
        shareUrl={
          typeof window !== 'undefined'
            ? `${window.location.origin}/d/p/${encodeURIComponent(roomName)}`
            : undefined
        }
        extraActions={
          <button
            type="button"
            disabled={!roomTracks.length}
            onClick={() => void handleDownloadPlaylist()}
            aria-label={
              dlProgress
                ? `Downloading ${dlProgress.done} of ${dlProgress.total}`
                : allOfflineSaved
                  ? `${roomName} saved offline`
                  : 'Download playlist for offline'
            }
            title={
              dlProgress
                ? `Downloading ${dlProgress.done}/${dlProgress.total} (tap to cancel)`
                : allOfflineSaved
                  ? 'Saved Offline'
                  : 'Download Playlist Offline'
            }
            style={
              dlProgress
                ? {
                    borderColor: `rgba(${rgb}, 0.55)`,
                    background: `rgba(${rgb}, 0.18)`,
                    color: accentColor,
                  }
                : undefined
            }
            className={`inline-flex h-10 min-w-10 sm:h-[42px] sm:min-w-[42px] items-center justify-center gap-1.5 rounded-full border active:scale-95 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 transition-all cursor-pointer ${
              dlProgress
                ? 'px-3'
                : allOfflineSaved
                  ? 'border-emerald-400/40 bg-emerald-400/15 text-emerald-400'
                  : 'border-white/14 bg-white/[0.06] text-slate-200 hover:border-white/30 hover:text-white'
            }`}
          >
            {dlProgress ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                <span className="text-[10px] font-mono font-bold tabular-nums">
                  {dlProgress.done}/{dlProgress.total}
                </span>
              </>
            ) : allOfflineSaved ? (
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Download className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        }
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
                  className="inline-flex min-h-[40px] sm:min-h-[34px] items-center gap-1 rounded-full px-3 py-1 font-bold text-slate-300 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 transition-colors cursor-pointer"
                >
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{prevEra}</span>
                </button>
              ) : (
                <span className="px-2.5 py-1 text-slate-500">·</span>
              )}
              <span
                className="rounded-full px-3 py-1.5 font-extrabold"
                style={{ background: `rgba(${rgb}, 0.20)`, color: accentColor }}
              >
                {roomName}
              </span>
              {nextEra ? (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('selection');
                    navigate(`/playlist/${encodeURIComponent(nextEra)}`);
                  }}
                  className="inline-flex min-h-[40px] sm:min-h-[34px] items-center gap-1 rounded-full px-3 py-1 font-bold text-slate-300 hover:bg-white/10 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 transition-colors cursor-pointer"
                >
                  <span>{nextEra}</span>
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              ) : (
                <span className="px-2.5 py-1 text-slate-500">·</span>
              )}
            </div>
          ) : undefined
        }
        artwork={
          <div className="relative h-24 w-24 sm:h-52 sm:w-52 overflow-hidden rounded-2xl border border-white/15 bg-obsidian-800 shadow-[0_14px_32px_rgba(0,0,0,0.58)] ring-1 ring-inset ring-white/[0.14]">
            <img
              src={coverUrl}
              alt={roomName}
              width={208}
              height={208}
              fetchPriority="high"
              decoding="async"
              onError={(e) => handleCoverFallback(e.currentTarget)}
              className="h-full w-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
            />
          </div>
        }
        eyebrow={
          <>
            {eraMode ? (
              <span
                style={{
                  borderColor: `rgba(${rgb}, 0.38)`,
                  background: `rgba(${rgb}, 0.14)`,
                  color: accentColor,
                }}
                className="inline-flex items-center rounded-full border px-2.5 py-1 text-[10px] font-mono font-bold uppercase tracking-[0.16em]"
              >
                Sonic Era · Time Capsule
              </span>
            ) : collectionName ? (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  navigate(`/vault?col=${encodeURIComponent(collectionName)}`);
                }}
                style={{
                  borderColor: `rgba(${rgb}, 0.38)`,
                  background: `rgba(${rgb}, 0.14)`,
                  color: accentColor,
                }}
                className="inline-flex items-center rounded-full border px-2.5 py-1 text-[10px] font-mono font-bold uppercase tracking-[0.16em] hover:brightness-115 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 transition-all cursor-pointer"
              >
                {collectionName}
              </button>
            ) : (
              <span
                style={{ color: accentColor }}
                className="inline-flex items-center rounded-full border border-white/12 bg-white/[0.05] px-2.5 py-1 text-[10px] font-mono font-bold uppercase tracking-[0.16em]"
              >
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
                      className="font-semibold text-ivory-bright/90 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 rounded transition-colors cursor-pointer"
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
            <div className="flex flex-wrap items-center justify-start gap-1.5">
              {signatureArtists.map((artist) => (
                <button
                  key={artist.name}
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    navigate(`/artist/${encodeURIComponent(artist.name)}`);
                  }}
                  style={{
                    borderColor: `rgba(${rgb}, 0.30)`,
                    background: `rgba(${rgb}, 0.10)`,
                    color: accentColor,
                  }}
                  className="inline-flex min-h-[34px] items-center rounded-full border px-3 py-1 text-[11px] font-semibold hover:brightness-125 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 whitespace-nowrap transition-all cursor-pointer"
                >
                  {artist.name}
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
                  className="text-slate-300 hover:text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 rounded transition-colors cursor-pointer"
                >
                  {primaryGenre}
                </button>
              </>
            )}
          </>
        }
      />

      <div ref={heroRef} aria-hidden="true" className="h-px -mb-px pointer-events-none" />
      <StickyFilterRail
        key={roomName}
        pills={filterPills}
        activePill={activeSub}
        onSelectPill={setActiveSub}
        searchQuery={query}
        onSearchChange={setQuery}
        totalCount={roomTracks.length}
        filteredCount={filteredTracks.length}
        placeholder={`Filter ${roomTracks.length} tracks in ${roomName}…`}
        accentColor={accentColor}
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

      <RoomPillRail
        title={`More in ${collectionName}`}
        rooms={siblingRooms}
        catalog={catalog}
        borderTop
        headerRight={
          <button
            type="button"
            onClick={() => navigate(`/vault?col=${encodeURIComponent(collectionName)}`)}
            className="text-[11px] font-semibold text-amber-soft hover:text-amber-gold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 rounded transition-colors cursor-pointer"
          >
            View all →
          </button>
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

export function ArtistDetailPage() {
  const { name } = useParams();
  const navigate = useNavigate();
  const artistName = safeDecodeParam(name);
  const { catalog, isLoading, isFullReady, isError } = useCatalog();
  const visualsQuery = useVisuals(true);
  const openCinema = useUiStore((s) => s.openCinema);
  const currentTrackId = usePlayerStore((s) => s.queue[s.currentIndex]?.id ?? null);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const activeSourceLabel = usePlayerStore((s) => s.sourceLabel);
  const activeSourcePlaylist = usePlayerStore((s) => s.sourcePlaylist);
  const queueLen = usePlayerStore((s) => s.queue.length);
  const playTracks = usePlayerStore((s) => s.playTracks);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const visualsDrag = useDragScroll<HTMLDivElement>();
  const neighborsDrag = useDragScroll<HTMLDivElement>();

  const { heroRef, scrolledPast: showMiniHeader } = useHeroOutOfView();
  const scrollToIndexRef = useRef<((idx: number) => void) | null>(null);

  const [query, setQuery] = useState('');
  const [activeYear, setActiveYear] = useState('All');
  const deferredQuery = useDeferredValue(query);

  useEffect(() => {
    if (!artistName) return;
    document.title = `${artistName} — The Song Drop`;
    setQuery('');
    setActiveYear('All');
    return () => {
      document.title = 'The Song Drop';
    };
  }, [artistName]);

  const artistTracks = useMemo(() => {
    if (!catalog || !artistName) return [];
    return catalog.tracks.filter((t) => !t.hidden && matchesExactArtist(t.artist, artistName));
  }, [catalog, artistName]);

  const searchIndex = useMemo(
    () =>
      artistTracks.map((t) => ({
        track: t,
        hay: foldSearchText(`${t.title} ${t.album} ${t.year}`),
      })),
    [artistTracks],
  );

  const artistYears = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of artistTracks) {
      const y = String(t.year ?? '').trim();
      if (/^\d{4}$/.test(y)) counts.set(y, (counts.get(y) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => Number(b[0]) - Number(a[0]));
  }, [artistTracks]);

  const useDecadeGrouping = artistYears.length > 10;

  const yearPills = useMemo<FilterPill[]>(() => {
    if (artistYears.length < 3) return [];
    if (useDecadeGrouping) {
      const decCounts = new Map<string, number>();
      for (const t of artistTracks) {
        for (const dec of DECADE_FILTERS) {
          if (dec !== 'All' && matchesDecade(t.year, dec)) {
            decCounts.set(dec, (decCounts.get(dec) ?? 0) + 1);
            break;
          }
        }
      }
      return DECADE_FILTERS.filter((dec) => dec === 'All' || (decCounts.get(dec) ?? 0) > 0).map(
        (dec) => ({
          id: dec,
          label: dec === 'All' ? 'All Eras' : dec,
        }),
      );
    }
    return [
      { id: 'All', label: 'All Years' },
      ...artistYears.map(([yr]) => ({ id: yr, label: yr })),
    ];
  }, [artistYears, artistTracks, useDecadeGrouping]);

  const curatedInRoomCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of artistTracks) {
      for (const pl of t.playlists) {
        if (!isEraPlaylist(pl)) counts.set(pl, (counts.get(pl) ?? 0) + 1);
      }
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]).slice(0, 8);
  }, [artistTracks]);

  const curatedInRooms = useMemo(
    () => curatedInRoomCounts.map(([room]) => room),
    [curatedInRoomCounts],
  );

  const filteredTracks = useMemo(() => {
    const q = foldSearchText(deferredQuery);
    const base: Track[] = [];
    for (const entry of searchIndex) {
      const { track: t, hay } = entry;
      if (activeYear !== 'All') {
        if (useDecadeGrouping) {
          if (!matchesDecade(t.year, activeYear)) continue;
        } else if (String(t.year ?? '') !== activeYear) {
          continue;
        }
      }
      if (q && !hay.includes(q)) continue;
      base.push(t);
    }
    return base;
  }, [searchIndex, activeYear, useDecadeGrouping, deferredQuery]);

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

  const artistIndexByFold = useMemo(() => {
    const map = new Map<string, HydratedCatalog['all_artists'][number]>();
    if (!catalog) return map;
    for (const a of catalog.all_artists) map.set(foldSearchText(a.name), a);
    return map;
  }, [catalog]);

  const artistSummary = useMemo(
    () => (artistName ? artistIndexByFold.get(foldSearchText(artistName)) : undefined),
    [artistIndexByFold, artistName],
  );

  const topGenres = useMemo(() => getTopGenres(artistTracks, 3), [artistTracks]);
  const runtime = useMemo(() => formatTotalRuntime(artistTracks), [artistTracks]);
  const yearSpan = useMemo(() => getYearSpan(artistTracks), [artistTracks]);
  const activeTrackIndexInList = useMemo(
    () => (currentTrackId ? filteredTracks.findIndex((t) => t.id === currentTrackId) : -1),
    [currentTrackId, filteredTracks],
  );

  const sonicNeighbors = useMemo(() => {
    if (!catalog || !curatedInRoomCounts.length) return [];
    const selfFold = foldSearchText(artistName);
    const roomWeights = new Map<string, number>(curatedInRoomCounts);
    const scores = new Map<string, { name: string; score: number; count: number }>();

    for (const t of catalog.tracks) {
      if (t.hidden) continue;
      let sharedWeight = 0;
      for (const pl of t.playlists) {
        sharedWeight += roomWeights.get(pl) ?? 0;
      }
      if (sharedWeight <= 0) continue;
      for (const raw of splitTrackArtists(t.artist)) {
        const key = foldSearchText(raw);
        if (!key || key === selfFold) continue;
        const prev = scores.get(key);
        if (prev) {
          prev.score += sharedWeight;
          prev.count += 1;
        } else {
          scores.set(key, { name: raw, score: sharedWeight, count: 1 });
        }
      }
    }

    return [...scores.entries()]
      .sort((a, b) => b[1].score - a[1].score || b[1].count - a[1].count)
      .slice(0, 8)
      .map(([foldKey, info]) => ({
        name: info.name,
        img: artistIndexByFold.get(foldKey)?.img ?? '',
      }));
  }, [catalog, curatedInRoomCounts, artistName, artistIndexByFold]);

  const isFiltered = activeYear !== 'All' || deferredQuery.trim().length > 0;

  const handleMiniPlayToggle = useCallback(() => {
    if (!filteredTracks.length) return;
    if (isQueueMatchingContext(filteredTracks, isFiltered, artistName, undefined)) {
      triggerHaptic('light');
      void togglePlay();
      return;
    }
    triggerHaptic('medium');
    playTracks(filteredTracks, 0, { sourceLabel: artistName, shuffle: false });
  }, [filteredTracks, isFiltered, artistName, togglePlay, playTracks]);

  if (isError && !catalog) {
    return (
      <div className="rounded-3xl border border-white/10 bg-obsidian-900/90 p-6 text-center space-y-3">
        <p className="text-xs font-semibold text-slate-300">Could not load catalog.</p>
        <button
          type="button"
          onClick={() => location.reload()}
          className="inline-flex min-h-10 items-center rounded-full bg-matte-ivory px-4 py-2 text-xs font-extrabold text-obsidian-950 hover:bg-white cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  if (isLoading || !catalog || (!isFullReady && artistTracks.length === 0)) {
    return <DetailLoadingSkeleton />;
  }

  const coverUrl = artistSummary?.img
    ? `/api/cover?url=${encodeURIComponent(artistSummary.img)}`
    : getTrackCoverUrl(artistTracks[0]);

  const miniIsPlaying =
    isPlaying &&
    queueLen > 0 &&
    !activeSourcePlaylist &&
    activeSourceLabel === artistName &&
    isQueueMatchingContext(filteredTracks, isFiltered, artistName, undefined);

  const artistLinerNote =
    yearSpan && curatedInRooms.length > 0
      ? `Pressings spanning ${yearSpan} across ${curatedInRooms.length} ${curatedInRooms.length === 1 ? 'room' : 'rooms'}.`
      : curatedInRooms.length > 0
        ? `Featured across ${curatedInRooms.length} curated ${curatedInRooms.length === 1 ? 'room' : 'rooms'}.`
        : topGenres.length > 0
          ? `Curated ${topGenres[0]} archive in The Song Drop.`
          : undefined;

  return (
    <div className="space-y-5">
      <EditorialDetailHero
        ambientCover={coverUrl}
        lightboxCover={coverUrl}
        accentColor="#e4c08a"
        title={artistName}
        linerNote={artistLinerNote}
        tracks={filteredTracks}
        isFiltered={isFiltered}
        sourceLabel={artistName}
        shareUrl={
          typeof window !== 'undefined'
            ? `${window.location.origin}/d/a/${encodeURIComponent(artistName)}`
            : undefined
        }
        artwork={
          <div className="relative h-24 w-24 sm:h-48 sm:w-48 overflow-hidden rounded-2xl border border-amber-gold/25 bg-obsidian-800 shadow-[0_24px_56px_rgba(0,0,0,0.8)]">
            <img
              src={coverUrl}
              alt={artistName}
              width={192}
              height={192}
              fetchPriority="high"
              decoding="async"
              onError={(e) => handleCoverFallback(e.currentTarget)}
              className="h-full w-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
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
            <div className="flex flex-wrap items-center justify-start gap-1.5">
              {topGenres.map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    navigate(`/genre/${encodeURIComponent(g)}`);
                  }}
                  className="inline-flex min-h-[34px] items-center rounded-full border border-white/12 bg-white/[0.05] px-2.5 py-1 text-[11px] font-semibold text-slate-200 hover:border-amber-gold/45 hover:text-amber-gold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 whitespace-nowrap transition-colors cursor-pointer"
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

      <RoomPillRail title="Curated In" rooms={curatedInRooms} catalog={catalog} />

      {/* Screening Room Appearances (kept above track list per user preference) */}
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
                aria-label={`Play ${v.kind === 'videos' ? 'music video' : 'live session'}: ${v.t}`}
                onClick={() => {
                  triggerHaptic('light');
                  openCinema(matchingVisuals, idx, v.kind);
                }}
                className="group w-56 sm:w-60 flex-shrink-0 text-left space-y-1.5 rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 cursor-pointer"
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

      <div ref={heroRef} aria-hidden="true" className="h-px -mb-px pointer-events-none" />
      <StickyFilterRail
        key={artistName}
        pills={yearPills}
        activePill={activeYear}
        onSelectPill={setActiveYear}
        searchQuery={query}
        onSearchChange={setQuery}
        totalCount={artistTracks.length}
        filteredCount={filteredTracks.length}
        placeholder={`Filter ${artistTracks.length} drops by ${artistName}…`}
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

      {/* Sonic Neighbors — Related artists sharing the most curated rooms */}
      {sonicNeighbors.length > 0 && (
        <section
          aria-label="Sonic neighbors"
          className="pt-4 border-t border-white/[0.08] space-y-2.5"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-xs sm:text-sm font-extrabold uppercase tracking-[0.12em] text-slate-300">
              Sonic Neighbors
            </h2>
            <span className="text-[11px] font-mono text-slate-400">Same rooms</span>
          </div>
          <div
            ref={neighborsDrag.ref}
            {...neighborsDrag.dragHandlers}
            className="flex items-center gap-2 overflow-x-auto hide-scrollbar fade-edges-x pr-6 cursor-grab active:cursor-grabbing overscroll-x-contain"
          >
            {sonicNeighbors.map((n) => (
              <button
                key={n.name}
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  navigate(`/artist/${encodeURIComponent(n.name)}`);
                }}
                className="group inline-flex min-h-[40px] items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] pl-1.5 pr-3.5 py-1 hover:border-amber-gold/40 hover:bg-amber-gold/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 transition-colors flex-shrink-0 cursor-pointer"
              >
                <img
                  loading="lazy"
                  decoding="async"
                  width={28}
                  height={28}
                  src={n.img ? `/api/cover?url=${encodeURIComponent(n.img)}` : FALLBACK_COVER}
                  alt=""
                  onError={(e) => handleCoverFallback(e.currentTarget)}
                  className="h-7 w-7 rounded-full object-cover bg-obsidian-800"
                />
                <span className="text-xs font-bold text-ivory-bright group-hover:text-amber-gold transition-colors whitespace-nowrap">
                  {n.name}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

function pickMosaicCovers(tracks: Track[]): string[] {
  const covers: string[] = [];
  const seenArtists = new Set<string>();
  const seenUrls = new Set<string>();
  for (const t of tracks) {
    if (!t.cover_url) continue;
    const a = foldSearchText(splitTrackArtists(t.artist)[0] ?? '');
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
  const genreName = safeDecodeParam(name);
  const { catalog, isLoading, isFullReady, isError } = useCatalog();
  const currentTrackId = usePlayerStore((s) => s.queue[s.currentIndex]?.id ?? null);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const activeSourceLabel = usePlayerStore((s) => s.sourceLabel);
  const activeSourcePlaylist = usePlayerStore((s) => s.sourcePlaylist);
  const queueLen = usePlayerStore((s) => s.queue.length);
  const playTracks = usePlayerStore((s) => s.playTracks);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const artistsDrag = useDragScroll<HTMLDivElement>();

  const { heroRef, scrolledPast: showMiniHeader } = useHeroOutOfView();
  const scrollToIndexRef = useRef<((idx: number) => void) | null>(null);

  const [query, setQuery] = useState('');
  const [activeDecade, setActiveDecade] = useState<string>('All');
  const deferredQuery = useDeferredValue(query);

  useEffect(() => {
    if (!genreName) return;
    document.title = `${genreName} — The Song Drop`;
    setQuery('');
    setActiveDecade('All');
    return () => {
      document.title = 'The Song Drop';
    };
  }, [genreName]);

  const genreTracks = useMemo(() => {
    if (!catalog || !genreName) return [];
    const target = foldSearchText(genreName);
    return catalog.tracks.filter(
      (t) => !t.hidden && t.genres.some((g) => foldSearchText(g) === target),
    );
  }, [catalog, genreName]);

  const searchIndex = useMemo(
    () =>
      genreTracks.map((t) => ({
        track: t,
        hay: foldSearchText(`${t.title} ${t.artist} ${t.album} ${t.year}`),
      })),
    [genreTracks],
  );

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
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([room]) => room);
  }, [genreTracks]);

  const filteredTracks = useMemo(() => {
    const q = foldSearchText(deferredQuery);
    const base: Track[] = [];
    for (const entry of searchIndex) {
      const { track: t, hay } = entry;
      if (!matchesDecade(t.year, activeDecade)) continue;
      if (q && !hay.includes(q)) continue;
      base.push(t);
    }
    return base;
  }, [searchIndex, activeDecade, deferredQuery]);

  const mosaicCovers = useMemo(() => pickMosaicCovers(genreTracks), [genreTracks]);
  const runtime = useMemo(() => formatTotalRuntime(genreTracks), [genreTracks]);
  const yearSpan = useMemo(() => getYearSpan(genreTracks), [genreTracks]);

  const decadePills = useMemo<FilterPill[]>(() => {
    const decCounts = new Map<string, number>();
    for (const t of genreTracks) {
      for (const dec of DECADE_FILTERS) {
        if (dec !== 'All' && matchesDecade(t.year, dec)) {
          decCounts.set(dec, (decCounts.get(dec) ?? 0) + 1);
          break;
        }
      }
    }
    return DECADE_FILTERS.filter((dec) => dec === 'All' || (decCounts.get(dec) ?? 0) > 0).map(
      (dec) => ({
        id: dec,
        label: dec,
      }),
    );
  }, [genreTracks]);

  const activeTrackIndexInList = useMemo(
    () => (currentTrackId ? filteredTracks.findIndex((t) => t.id === currentTrackId) : -1),
    [currentTrackId, filteredTracks],
  );

  const isFiltered = activeDecade !== 'All' || deferredQuery.trim().length > 0;

  const handleMiniPlayToggle = useCallback(() => {
    if (!filteredTracks.length) return;
    if (isQueueMatchingContext(filteredTracks, isFiltered, genreName, undefined)) {
      triggerHaptic('light');
      void togglePlay();
      return;
    }
    triggerHaptic('medium');
    playTracks(filteredTracks, 0, { sourceLabel: genreName, shuffle: false });
  }, [filteredTracks, isFiltered, genreName, togglePlay, playTracks]);

  if (isError && !catalog) {
    return (
      <div className="rounded-3xl border border-white/10 bg-obsidian-900/90 p-6 text-center space-y-3">
        <p className="text-xs font-semibold text-slate-300">Could not load catalog.</p>
        <button
          type="button"
          onClick={() => location.reload()}
          className="inline-flex min-h-10 items-center rounded-full bg-matte-ivory px-4 py-2 text-xs font-extrabold text-obsidian-950 hover:bg-white cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  if (isLoading || !catalog || (!isFullReady && genreTracks.length === 0)) {
    return <DetailLoadingSkeleton />;
  }

  const miniIsPlaying =
    isPlaying &&
    queueLen > 0 &&
    !activeSourcePlaylist &&
    activeSourceLabel === genreName &&
    isQueueMatchingContext(filteredTracks, isFiltered, genreName, undefined);

  const primaryCover = mosaicCovers[0] ?? getTrackCoverUrl(genreTracks[0]);

  return (
    <div className="space-y-5">
      <EditorialDetailHero
        ambientCover={primaryCover}
        accentColor="#f6b856"
        title={genreName}
        linerNote={catalog.genres[genreName]?.desc || `Curated ${genreName} archive.`}
        tracks={filteredTracks}
        isFiltered={isFiltered}
        sourceLabel={genreName}
        artwork={
          mosaicCovers.length >= 4 ? (
            <div className="grid grid-cols-2 gap-[2px] h-24 w-24 sm:h-48 sm:w-48 overflow-hidden rounded-2xl border border-white/15 bg-obsidian-950 shadow-[0_24px_56px_rgba(0,0,0,0.8)]">
              {mosaicCovers.map((src) => (
                <img
                  key={src}
                  src={src}
                  alt=""
                  width={96}
                  height={96}
                  fetchPriority="high"
                  decoding="async"
                  onError={(e) => handleCoverFallback(e.currentTarget)}
                  className="h-full w-full object-cover bg-obsidian-800"
                />
              ))}
            </div>
          ) : (
            <div className="h-24 w-24 sm:h-48 sm:w-48 overflow-hidden rounded-2xl border border-white/15 bg-obsidian-800 shadow-[0_24px_56px_rgba(0,0,0,0.8)]">
              <img
                src={getTrackCoverUrl(genreTracks[0])}
                alt={genreName}
                width={192}
                height={192}
                fetchPriority="high"
                decoding="async"
                onError={(e) => handleCoverFallback(e.currentTarget)}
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
                className="group inline-flex min-h-[40px] items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] pl-1.5 pr-3.5 py-1 hover:border-amber-gold/40 hover:bg-amber-gold/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 transition-colors flex-shrink-0 cursor-pointer"
              >
                <img
                  loading="lazy"
                  decoding="async"
                  width={28}
                  height={28}
                  src={a.img ? `/api/cover?url=${encodeURIComponent(a.img)}` : FALLBACK_COVER}
                  alt=""
                  onError={(e) => handleCoverFallback(e.currentTarget)}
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

      <RoomPillRail title="Related Rooms" rooms={relatedRooms} catalog={catalog} />

      <div ref={heroRef} aria-hidden="true" className="h-px -mb-px pointer-events-none" />
      <StickyFilterRail
        key={genreName}
        pills={decadePills}
        activePill={activeDecade}
        onSelectPill={setActiveDecade}
        searchQuery={query}
        onSearchChange={setQuery}
        totalCount={genreTracks.length}
        filteredCount={filteredTracks.length}
        placeholder={`Filter ${genreTracks.length} ${genreName} drops…`}
        showMiniHeader={showMiniHeader}
        miniTitle={genreName}
        miniCover={primaryCover}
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
