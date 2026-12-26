import * as Dialog from '@radix-ui/react-dialog';
import type { HydratedCatalog, Track } from '@shared/types';
import {
  ArrowDown,
  Bookmark,
  Maximize2,
  Pause,
  Play,
  Search,
  Share2,
  Shuffle,
  X,
} from 'lucide-react';
import { type ReactNode, type RefObject, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { FALLBACK_COVER, getPlaylistCoverThumbUrl, getPlaylistCoverUrl } from '@/data/homeContexts';
import { useDragScroll } from '@/hooks/useDragScroll';
import { triggerHaptic } from '@/services/telegram';
import { useLibraryStore } from '@/stores/libraryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';
import { foldSearchText, splitTrackArtists } from '@/workers/catalogEngine';

export const DECADE_FILTERS = ['All', '2020s', '2010s', '2000s', '90s', 'Classics'] as const;

export function matchesDecade(yearVal: string | number, decade: string): boolean {
  if (decade === 'All') return true;
  const y = Number.parseInt(String(yearVal ?? ''), 10);
  if (Number.isNaN(y)) return false;
  if (decade === '2020s') return y >= 2020;
  if (decade === '2010s') return y >= 2010 && y < 2020;
  if (decade === '2000s') return y >= 2000 && y < 2010;
  if (decade === '90s') return y >= 1990 && y < 2000;
  return y < 1990;
}

export function safeDecodeParam(param: string | undefined): string {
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

export function hexToRgbTriplet(hex: string): string {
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

export function handleCoverFallback(img: HTMLImageElement, fullUrl?: string): void {
  if (fullUrl && !img.dataset.fb1) {
    img.dataset.fb1 = '1';
    img.src = fullUrl;
  } else if (!img.dataset.fb2) {
    img.dataset.fb2 = '1';
    img.src = FALLBACK_COVER;
  }
}

export function matchesArtistWordBoundary(title: string, artist: string): boolean {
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
export function matchesExactArtist(trackArtist: string, targetArtist: string): boolean {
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

export function formatTotalRuntime(tracks: Track[]): string {
  const totalSec = tracks.reduce((acc, t) => acc + (Number(t.duration) || 0), 0);
  if (totalSec <= 0) return '';
  const totalMin = Math.round(totalSec / 60);
  if (totalMin < 60) return `${totalMin} min`;
  const hrs = Math.floor(totalMin / 60);
  const mins = totalMin % 60;
  return mins > 0 ? `${hrs}h ${mins}m` : `${hrs}h`;
}

export function getYearSpan(tracks: Track[]): string {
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

export function getTopArtists(tracks: Track[], limit = 6): string[] {
  return getSignatureArtists(tracks, limit).map((a) => a.name);
}

export function getTopGenres(tracks: Track[], limit = 2): string[] {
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

export function splitRoomDesc(desc?: string): { linerNote: string } {
  if (!desc) return { linerNote: '' };
  const parts = desc.split(/\s*[•·]\s*/);
  return { linerNote: (parts[0] ?? '').trim() };
}

export function useHeroOutOfView(): {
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

export async function shareDetailPage(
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

export function isQueueMatchingContext(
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

export function DetailLoadingSkeleton() {
  return (
    <div className="space-y-5 animate-pulse">
      <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-4 sm:p-7 grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-3.5 gap-y-3 sm:gap-x-7">
        <div className="h-24 w-24 sm:h-48 sm:w-48 sm:row-span-2 rounded-2xl bg-white/[0.06] flex-shrink-0" />
        <div className="w-full space-y-2.5 flex flex-col items-start">
          <div className="h-4 w-28 rounded-full bg-white/[0.06]" />
          <div className="h-6 sm:h-7 w-44 sm:w-56 rounded-lg bg-white/[0.08]" />
          <div className="h-3.5 w-36 rounded bg-white/[0.05]" />
        </div>
        <div className="col-span-2 sm:col-span-1 sm:col-start-2 flex gap-2 pt-1">
          <div className="h-10 w-24 rounded-full bg-white/[0.08]" />
          <div className="h-10 w-24 rounded-full bg-white/[0.06]" />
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

export interface FilterPill {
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
export function StickyFilterRail({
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
                className="inline-flex min-h-[40px] items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] font-mono font-bold hover:brightness-110 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 transition-[transform,background-color,border-color,color] cursor-pointer"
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
              className="inline-flex h-10 w-10 items-center justify-center rounded-full text-obsidian-950 shadow-md hover:brightness-110 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 transition-[transform,background-color,border-color,color] cursor-pointer"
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
                className="w-full min-h-[40px] rounded-full border border-white/12 bg-white/[0.05] pl-10 pr-11 py-2 text-base sm:text-sm text-ivory-bright placeholder:text-slate-400 focus:border-white/30 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
              />
              {(searchQuery || hasPills) && (
                <button
                  type="button"
                  onClick={() => {
                    onSearchChange('');
                    setSearchExpanded(false);
                  }}
                  aria-label={searchQuery ? 'Clear filter' : 'Close filter search'}
                  className="absolute right-0.5 top-1/2 -translate-y-1/2 inline-flex h-10 w-10 items-center justify-center rounded-full text-slate-400 hover:text-ivory-bright active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 transition-[transform,color] cursor-pointer"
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
                className="relative inline-flex min-h-[30px] items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11px] font-bold hover:brightness-115 active:scale-[0.97] transition-[transform,background-color,border-color,color] cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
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
                  className={`inline-flex min-h-[40px] items-center rounded-full px-3.5 py-1.5 text-[11px] leading-none font-bold whitespace-nowrap flex-shrink-0 border active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 transition-[transform,background-color,border-color,color] cursor-pointer ${
                    active
                      ? ''
                      : 'border-white/[0.09] bg-white/[0.045] text-slate-300 hover:text-ivory-bright hover:bg-white/[0.09] hover:border-white/[0.18]'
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
            className="inline-flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full border border-white/12 bg-white/[0.05] text-slate-300 hover:border-white/30 hover:text-ivory-bright active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 transition-[transform,background-color,border-color,color] cursor-pointer"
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

export function RoomPillRail({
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
            className="group inline-flex min-h-[40px] items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] pl-1.5 pr-3.5 py-1 hover:border-amber-gold/40 hover:bg-amber-gold/10 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 transition-[transform,background-color,border-color,color] flex-shrink-0 cursor-pointer"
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

export function EditorialDetailHero({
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
        background: `radial-gradient(ellipse 90% 75% at 50% -10%, rgba(${rgb}, 0.24), transparent 66%), radial-gradient(ellipse 60% 60% at 95% 95%, rgba(${rgb}, 0.12), transparent 70%), #0b0d14`,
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
          className="pointer-events-none select-none absolute -right-3 -bottom-6 font-extrabold text-[110px] sm:text-[156px] leading-none tracking-[-0.04em] text-white/[0.04] tabular-nums"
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
              className="group relative block rounded-2xl active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 transition-transform cursor-zoom-in"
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

          {/* Action Bar (all 5 buttons stay strictly single-row on 390px) */}
          <div className="flex flex-nowrap items-center gap-1.5 sm:gap-2 pt-0.5 max-w-full">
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
              className={`inline-flex flex-shrink-0 min-h-[40px] sm:min-h-[42px] min-w-[78px] sm:min-w-[112px] justify-center items-center gap-1.5 sm:gap-2 rounded-full px-3 sm:px-5 py-2 sm:py-2.5 text-xs font-extrabold whitespace-nowrap active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 transition-[transform,background-color,border-color,color] disabled:opacity-40 cursor-pointer ${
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
              className="inline-flex flex-shrink-0 min-h-[40px] sm:min-h-[42px] items-center gap-1.5 rounded-full border border-white/[0.11] bg-white/[0.06] backdrop-blur-md px-2.5 sm:px-4 py-2 sm:py-2.5 text-xs font-bold whitespace-nowrap text-ivory-bright hover:bg-white/[0.11] hover:border-white/25 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 transition-[transform,background-color,border-color,color] disabled:opacity-40 cursor-pointer"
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
                className={`inline-flex flex-shrink-0 h-10 w-10 sm:h-[42px] sm:w-[42px] items-center justify-center rounded-full border active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 transition-[transform,background-color,border-color,color] cursor-pointer ${
                  isPinned
                    ? ''
                    : 'border-white/14 bg-white/[0.06] text-slate-200 hover:border-white/30 hover:text-ivory-bright'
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
              className="inline-flex flex-shrink-0 h-10 w-10 sm:h-[42px] sm:w-[42px] items-center justify-center rounded-full border border-white/14 bg-white/[0.06] text-slate-200 hover:border-white/30 hover:text-ivory-bright active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 transition-[transform,background-color,border-color,color] cursor-pointer"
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
                  className="absolute top-3 right-3 inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/15 bg-obsidian-950/75 text-ivory-bright hover:bg-obsidian-900 active:scale-[0.97] backdrop-blur-md transition-[transform,background-color] cursor-pointer"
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
