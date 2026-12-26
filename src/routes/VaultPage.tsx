import * as Tabs from '@radix-ui/react-tabs';
import type { VisualItem } from '@shared/types';
import {
  ArrowUpDown,
  ChevronRight,
  Dices,
  LayoutGrid,
  LayoutList,
  Pause,
  Play,
  RefreshCw,
  Search,
  Shuffle,
  X,
} from 'lucide-react';
import { memo, useCallback, useDeferredValue, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { RoomCard } from '@/components/cards/RoomCard';
import {
  getEraSortKey,
  getLocalTimeSlot,
  getPlaylistCoverThumbUrl,
  getPlaylistCoverUrl,
  rotateRoomsForDay,
} from '@/data/homeContexts';
import { useCatalog } from '@/hooks/useCatalog';
import { useDragScroll } from '@/hooks/useDragScroll';
import { useVisuals } from '@/hooks/useVisuals';
import { triggerHaptic } from '@/services/telegram';
import { useLibraryStore } from '@/stores/libraryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';
import { foldSearchText, isEraPlaylist, isGlobalTrack } from '@/workers/catalogEngine';

type VaultTab = 'rooms' | 'eras' | 'visuals';
type RoomsViewMode = 'chapters' | 'grid';
type RoomsSortMode = 'largest' | 'az';

const VAULT_TABS: readonly [VaultTab, string][] = [
  ['rooms', 'Rooms'],
  ['eras', 'Eras'],
  ['visuals', 'Visuals'],
];

const VISUAL_GENRES = [
  'All',
  'Indie & Alt',
  'Hip-Hop & R&B',
  'Pop & Electronic',
  'Rock & Metal',
  'Jazz, Soul & Folk',
] as const;

const SHORT_COLLECTION_LABELS: Record<string, string> = {
  'The Groove Drops': 'Groove',
  'The Riff Drops': 'Riff',
  'The Nocturnes': 'Nocturnes',
  'The Blue Note Salon': 'Blue Note',
  'The Flow Drops': 'Flow',
  'The Boutiques': 'Boutiques',
  'The Persian Sanctuary': 'Persian',
};

function normalizeTab(raw: string | null): VaultTab {
  if (raw === 'eras' || raw === 'visuals') return raw;
  return 'rooms';
}

function getShortCollectionLabel(name: string): string {
  return SHORT_COLLECTION_LABELS[name] ?? name.replace(/^The\s+/i, '');
}

function prefersReducedMotion(): boolean {
  return (
    typeof window !== 'undefined' &&
    Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches)
  );
}

function hexToRgbTriplet(hex?: string): string {
  const clean = (hex ?? '').trim().replace(/^#/, '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return '246, 184, 86';
  const r = Number.parseInt(clean.slice(0, 2), 16);
  const g = Number.parseInt(clean.slice(2, 4), 16);
  const b = Number.parseInt(clean.slice(4, 6), 16);
  return `${r}, ${g}, ${b}`;
}

function shuffleCopy<T>(arr: T[]): T[] {
  const out = [...arr];
  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = out[i];
    out[i] = out[j] as T;
    out[j] = tmp as T;
  }
  return out;
}

interface CollectionShelfProps {
  colName: string;
  tagline?: string;
  rooms: string[];
  playlists: Record<string, number>;
  playlistConfig: Record<string, { cover?: string } | undefined>;
  isPlaying: boolean;
  sourcePlaylist: string | null;
  deferRender?: boolean;
  eagerCount?: number;
  onOpenRoom: (room: string) => void;
  onPlayRoom: (room: string) => void;
  onShuffleCollection: (colName: string, rooms: string[]) => void;
  onFocusCollection: (colName: string) => void;
}

const CollectionShelf = memo(function CollectionShelf({
  colName,
  tagline,
  rooms,
  playlists,
  playlistConfig,
  isPlaying,
  sourcePlaylist,
  deferRender = false,
  eagerCount = 0,
  onOpenRoom,
  onPlayRoom,
  onShuffleCollection,
  onFocusCollection,
}: CollectionShelfProps) {
  const shelfDrag = useDragScroll<HTMLDivElement>();

  return (
    <section
      aria-label={colName}
      className={`space-y-3 ${deferRender ? 'home-defer-section' : ''}`}
    >
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <h2 className="text-sm sm:text-base font-extrabold text-ivory-bright tracking-tight truncate">
            {colName}
          </h2>
          {tagline && (
            <p className="text-[11px] sm:text-xs text-slate-400 leading-snug line-clamp-1">
              {tagline}
            </p>
          )}
        </div>

        <div className="flex items-center gap-1.5 flex-shrink-0">
          <button
            type="button"
            onClick={() => onShuffleCollection(colName, rooms)}
            aria-label={`Shuffle ${colName}`}
            className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.05] px-3.5 py-2 text-[11px] leading-none font-bold text-slate-200 hover:border-amber-gold/45 hover:bg-amber-gold/12 hover:text-amber-gold active:scale-[0.98] transition-[transform,background-color,border-color,color] cursor-pointer"
          >
            <Shuffle className="h-3 w-3" aria-hidden="true" />
            <span>Shuffle</span>
          </button>
          <button
            type="button"
            onClick={() => onFocusCollection(colName)}
            aria-label={`View all ${colName} rooms`}
            className="inline-flex min-h-[40px] min-w-[40px] items-center justify-center gap-0.5 rounded-full px-2.5 py-2 text-[11px] leading-none font-semibold text-slate-400 hover:text-ivory-bright active:scale-[0.98] transition-[transform,color] cursor-pointer"
          >
            <span className="hidden sm:inline">All</span>
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div
        ref={shelfDrag.ref}
        {...shelfDrag.dragHandlers}
        className="flex gap-3 sm:gap-3.5 overflow-x-auto hide-scrollbar fade-edges-x pr-8 cursor-grab active:cursor-grabbing overscroll-x-contain"
      >
        {rooms.map((pl, idx) => (
          <RoomCard
            key={pl}
            name={pl}
            count={playlists[pl] ?? 0}
            cover={playlistConfig[pl]?.cover}
            isSpinning={isPlaying && sourcePlaylist === pl}
            eager={idx < eagerCount}
            onOpen={() => onOpenRoom(pl)}
            onPlay={() => onPlayRoom(pl)}
          />
        ))}
      </div>
    </section>
  );
});

export function VaultPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  // Derive URL-backed state directly from searchParams (eliminates redundant useState + useEffect double-renders)
  const activeTab = normalizeTab(searchParams.get('tab'));
  const viewParam = searchParams.get('view');
  const roomsView: RoomsViewMode = viewParam === 'grid' ? 'grid' : 'chapters';
  const roomColFilter = searchParams.get('col') || 'All';
  const visualType: 'live' | 'videos' = searchParams.get('cat') === 'videos' ? 'videos' : 'live';
  const rawGenre = searchParams.get('genre') ?? 'All';
  const visualGenre = (VISUAL_GENRES as readonly string[]).includes(rawGenre) ? rawGenre : 'All';

  const [roomQuery, setRoomQuery] = useState('');
  const deferredRoomQuery = useDeferredValue(roomQuery);
  const [roomsSort, setRoomsSort] = useState<RoomsSortMode>('largest');
  const [rolledDoorwayRoom, setRolledDoorwayRoom] = useState<string | null>(null);
  const [diceSpin, setDiceSpin] = useState(false);

  const [visualQuery, setVisualQuery] = useState('');
  const deferredVisualQuery = useDeferredValue(visualQuery);
  const [visualLimit, setVisualLimit] = useState(24);

  const colPillsDrag = useDragScroll<HTMLDivElement>();
  const visualGenreDrag = useDragScroll<HTMLDivElement>();

  const updateUrlParams = useCallback(
    (patch: Record<string, string | null>) => {
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev);
          for (const [k, v] of Object.entries(patch)) {
            if (!v) next.delete(k);
            else next.set(k, v);
          }
          return next;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const { catalog, isLoading, isFullReady, isError } = useCatalog();
  const visualsQuery = useVisuals(activeTab === 'visuals');
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const sourcePlaylist = usePlayerStore((s) => s.sourcePlaylist);
  const playTracks = usePlayerStore((s) => s.playTracks);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const recordRecentPlaylist = useLibraryStore((s) => s.recordRecentPlaylist);
  const openCinema = useUiStore((s) => s.openCinema);
  const showToast = useUiStore((s) => s.showToast);

  const collectionEntries = useMemo(
    () => (catalog ? Object.entries(catalog.collections) : []),
    [catalog],
  );

  const collectionShelves = useMemo(() => {
    if (!catalog) return [];
    return collectionEntries
      .map(([colName, col]) => ({
        colName,
        tagline: col.tagline || col.subtitle,
        rooms: col.playlists.filter((p) => (catalog.playlists[p] ?? 0) > 0),
      }))
      .filter((s) => s.rooms.length > 0);
  }, [catalog, collectionEntries]);

  const allRooms = useMemo(() => {
    if (!catalog) return [];
    return Object.keys(catalog.playlists)
      .filter((p) => !isEraPlaylist(p) && (catalog.playlists[p] ?? 0) > 0)
      .sort((a, b) => (catalog.playlists[b] ?? 0) - (catalog.playlists[a] ?? 0));
  }, [catalog]);

  // Pre-folded per-room search index computed ONCE per catalog (eliminates O(8,935) regex folds per keystroke)
  const roomSearchIndex = useMemo(() => {
    const map = new Map<string, string>();
    if (!catalog) return map;
    const trackBuckets = new Map<string, string[]>();
    for (const t of catalog.tracks) {
      if (t.hidden) continue;
      const foldedTrack = foldSearchText(`${t.artist} ${t.title}`);
      if (!foldedTrack) continue;
      for (const pl of t.playlists) {
        let bucket = trackBuckets.get(pl);
        if (!bucket) {
          bucket = [];
          trackBuckets.set(pl, bucket);
        }
        bucket.push(foldedTrack);
      }
    }
    for (const room of allRooms) {
      const cfg = catalog.playlist_config[room];
      const meta = foldSearchText(`${room} ${cfg?.desc ?? ''} ${cfg?.col ?? ''}`);
      const tracksHay = trackBuckets.get(room)?.join(' ') ?? '';
      map.set(room, `${meta} ${tracksHay}`);
    }
    return map;
  }, [catalog, allRooms]);

  const filteredRooms = useMemo(() => {
    if (!catalog) return [];
    let pool = allRooms;
    if (roomColFilter !== 'All') {
      const colRooms = new Set(catalog.collections[roomColFilter]?.playlists ?? []);
      pool = pool.filter((r) => colRooms.has(r));
    }
    const q = foldSearchText(deferredRoomQuery);
    if (q) {
      pool = pool.filter((r) => (roomSearchIndex.get(r) ?? '').includes(q));
    }
    if (roomsSort === 'az') {
      return [...pool].sort((a, b) => a.localeCompare(b));
    }
    return pool;
  }, [allRooms, roomColFilter, deferredRoomQuery, roomsSort, catalog, roomSearchIndex]);

  const eraPlaylists = useMemo(() => {
    if (!catalog) return [];
    return Object.keys(catalog.playlists)
      .filter((p) => isEraPlaylist(p) && (catalog.playlists[p] ?? 0) > 0)
      .sort((a, b) => getEraSortKey(b) - getEraSortKey(a));
  }, [catalog]);

  const eraChapters = useMemo(() => {
    const recent2020s: string[] = [];
    const decade2010s: string[] = [];
    const legacy: string[] = [];
    for (const era of eraPlaylists) {
      const key = getEraSortKey(era);
      if (key >= 2020) recent2020s.push(era);
      else if (key >= 2010) decade2010s.push(era);
      else legacy.push(era);
    }
    return [
      {
        id: '2020s',
        title: 'The 2020s',
        span: '2020–2026',
        sub: 'Contemporary pressings from 2020 to today',
        items: recent2020s,
      },
      {
        id: '2010s',
        title: 'The 2010s',
        span: '2010–2019',
        sub: 'A decade of indie breakthroughs, dark R&B, and revival',
        items: decade2010s,
      },
      {
        id: 'legacy',
        title: 'Legacy Vault',
        span: 'Archive',
        sub: 'Foundational albums from the 2000s, 90s, and timeless classics',
        items: legacy,
      },
    ].filter((c) => c.items.length > 0);
  }, [eraPlaylists]);

  const doorwaySpec = useMemo(() => getLocalTimeSlot(), []);
  const defaultDoorwayRoom = useMemo(() => {
    if (!catalog) return null;
    const valid = doorwaySpec.rooms.filter((r) => (catalog.playlists[r] ?? 0) > 0);
    return rotateRoomsForDay(valid, `doorway:${doorwaySpec.key}`)[0] ?? allRooms[0] ?? null;
  }, [catalog, doorwaySpec, allRooms]);

  const activeDoorwayRoom =
    rolledDoorwayRoom && catalog && (catalog.playlists[rolledDoorwayRoom] ?? 0) > 0
      ? rolledDoorwayRoom
      : defaultDoorwayRoom;

  // Pre-folded visual titles computed ONCE when visuals.json loads
  const indexedVisuals = useMemo(() => {
    const data = visualsQuery.data;
    if (!data) return { live: [], videos: [] };
    const mapPool = (items: VisualItem[]) =>
      items.map((item) => ({ item, folded: foldSearchText(item.t) }));
    return {
      live: mapPool(data.live),
      videos: mapPool(data.videos),
    };
  }, [visualsQuery.data]);

  const filteredVisuals = useMemo(() => {
    const pool = visualType === 'videos' ? indexedVisuals.videos : indexedVisuals.live;
    const q = foldSearchText(deferredVisualQuery);
    const out: VisualItem[] = [];
    for (const entry of pool) {
      if (visualGenre !== 'All' && (entry.item.g || '') !== visualGenre) continue;
      if (q && !entry.folded.includes(q)) continue;
      out.push(entry.item);
    }
    return out;
  }, [indexedVisuals, visualType, visualGenre, deferredVisualQuery]);

  const handleOpenRoom = useCallback(
    (room: string) => {
      navigate(`/playlist/${encodeURIComponent(room)}`);
    },
    [navigate],
  );

  const handleFocusCollection = useCallback(
    (name: string) => {
      triggerHaptic('selection');
      updateUrlParams({ col: name });
    },
    [updateUrlParams],
  );

  const handlePlayRoom = useCallback(
    (roomName: string) => {
      if (!catalog) return;
      if (sourcePlaylist === roomName && usePlayerStore.getState().queue.length > 0) {
        triggerHaptic('light');
        void togglePlay();
        return;
      }
      if (!isFullReady) {
        navigate(`/playlist/${encodeURIComponent(roomName)}`);
        return;
      }
      const tracks = catalog.tracks.filter((t) => !t.hidden && t.playlists.includes(roomName));
      if (!tracks.length) {
        navigate(`/playlist/${encodeURIComponent(roomName)}`);
        return;
      }
      triggerHaptic('medium');
      recordRecentPlaylist(roomName);
      playTracks(tracks, 0, { sourceLabel: roomName, sourcePlaylist: roomName });
      showToast(`Spinning ${roomName}`);
    },
    [
      catalog,
      sourcePlaylist,
      togglePlay,
      isFullReady,
      navigate,
      recordRecentPlaylist,
      playTracks,
      showToast,
    ],
  );

  const handleShuffleCollection = useCallback(
    (colName: string, rooms: string[]) => {
      if (!catalog || !rooms.length) return;
      if (!isFullReady) {
        showToast('Loading full vault catalog…');
        return;
      }
      const roomSet = new Set(rooms);
      const pool = catalog.tracks.filter(
        (t) => !t.hidden && t.playlists.some((p) => roomSet.has(p)),
      );
      if (!pool.length) return;
      triggerHaptic('medium');
      playTracks(pool, 0, { sourceLabel: colName, shuffle: true });
      showToast(`Shuffling ${colName}`);
    },
    [catalog, isFullReady, playTracks, showToast],
  );

  const handleShuffleEraChapter = useCallback(
    (chapterTitle: string, eraNames: string[]) => {
      if (!catalog || !eraNames.length) return;
      if (!isFullReady) {
        showToast('Loading full vault catalog…');
        return;
      }
      const eraSet = new Set(eraNames);
      // Enforce strict Persian Quarantine in Era shuffles via isGlobalTrack
      const pool = catalog.tracks.filter(
        (t) => isGlobalTrack(t) && t.playlists.some((p) => eraSet.has(p)),
      );
      if (!pool.length) return;
      triggerHaptic('medium');
      playTracks(pool, 0, { sourceLabel: chapterTitle, shuffle: true });
      showToast(`Shuffling ${chapterTitle}`);
    },
    [catalog, isFullReady, playTracks, showToast],
  );

  const handleRollDoorwayRoom = useCallback(() => {
    if (allRooms.length <= 1) return;
    triggerHaptic('selection');
    setDiceSpin(true);
    const candidates = allRooms.filter((r) => r !== activeDoorwayRoom);
    const picked = candidates[Math.floor(Math.random() * candidates.length)];
    if (picked) setRolledDoorwayRoom(picked);
  }, [allRooms, activeDoorwayRoom]);

  const handleStartScreeningReel = useCallback(() => {
    if (!filteredVisuals.length) return;
    triggerHaptic('medium');
    openCinema(shuffleCopy(filteredVisuals), 0, visualType);
  }, [filteredVisuals, openCinema, visualType]);

  useEffect(() => {
    document.title = 'Sound Vault — The Song Drop';
    return () => {
      document.title = 'The Song Drop';
    };
  }, []);

  if (isError && !catalog) {
    return (
      <div className="rounded-3xl border border-white/10 bg-obsidian-900/90 p-6 text-center space-y-3">
        <p className="text-xs font-semibold text-slate-300">Could not load Sound Vault.</p>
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

  if (isLoading || !catalog) {
    return (
      <div className="space-y-5 animate-pulse">
        <div className="space-y-2">
          <div className="h-7 w-40 rounded-lg bg-white/[0.07]" />
          <div className="h-3.5 w-64 rounded bg-white/[0.05]" />
        </div>
        <div className="h-11 rounded-full bg-white/[0.05]" />
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5">
          {['v1', 'v2', 'v3', 'v4', 'v5', 'v6'].map((k) => (
            <div key={k} className="space-y-2">
              <div className="aspect-square rounded-2xl bg-white/[0.05]" />
              <div className="h-3 w-2/3 rounded bg-white/[0.04]" />
            </div>
          ))}
        </div>
      </div>
    );
  }

  const activeTabIdx = Math.max(
    0,
    VAULT_TABS.findIndex(([v]) => v === activeTab),
  );
  const activeCollectionMeta =
    roomColFilter !== 'All' ? catalog.collections[roomColFilter] : undefined;
  const activeCollectionTagline = activeCollectionMeta?.tagline || activeCollectionMeta?.subtitle;
  const colAccentRgb = hexToRgbTriplet(activeCollectionMeta?.color);
  const trimmedRoomQuery = roomQuery.trim();
  const showFlatRoomsGrid =
    roomsView === 'grid' || roomColFilter !== 'All' || deferredRoomQuery.trim().length > 0;
  const doorwaySpinning = Boolean(
    activeDoorwayRoom && isPlaying && sourcePlaylist === activeDoorwayRoom,
  );
  const totalVisualsCount = visualsQuery.data
    ? visualsQuery.data.live.length + visualsQuery.data.videos.length
    : 656;

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Header */}
      <header className="space-y-1">
        <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-ivory-bright">
          Sound Vault
        </h1>
        <p className="text-xs text-slate-400">
          {allRooms.length} rooms · {collectionEntries.length} collections · {eraPlaylists.length}{' '}
          eras · {totalVisualsCount} screenings
        </p>
      </header>

      {/* Unified 3-Tab Navigation with GPU Sliding Matte-Ivory Pill */}
      <Tabs.Root
        value={activeTab}
        onValueChange={(v) => {
          const next = v as VaultTab;
          updateUrlParams({
            tab: next === 'rooms' ? null : next,
            ...(next !== 'visuals' ? { cat: null, genre: null } : {}),
          });
          triggerHaptic('selection');
        }}
        className="space-y-5"
      >
        <Tabs.List
          aria-label="Sound Vault sections"
          className="relative grid grid-cols-3 rounded-full border border-white/[0.09] bg-white/[0.05] p-1 gap-1"
        >
          <span
            aria-hidden="true"
            className="pointer-events-none absolute top-1 bottom-1 left-1 w-[calc((100%-0.5rem)/3)] rounded-full bg-matte-ivory shadow-[0_4px_14px_rgba(0,0,0,0.35)] transition-transform duration-[260ms] ease-[cubic-bezier(0.22,1,0.36,1)]"
            style={{ transform: `translate3d(${activeTabIdx * 100}%, 0, 0)` }}
          />
          {VAULT_TABS.map(([val, label]) => (
            <Tabs.Trigger
              key={val}
              value={val}
              className="relative z-10 min-h-[40px] rounded-full px-3 py-2 text-xs sm:text-[13px] font-extrabold text-slate-400 hover:text-ivory-bright data-[state=active]:text-obsidian-950 active:scale-[0.98] transition-[transform,color] cursor-pointer"
            >
              {label}
            </Tabs.Trigger>
          ))}
        </Tabs.List>

        {/* TAB 1: UNIFIED ROOMS (Collections Chapters + All Rooms Grid) */}
        <Tabs.Content value="rooms" className="hero-swap-in space-y-5 focus:outline-none">
          {/* Living "Roll a Room" Curator's Doorway — Stretched-Card Button + Peeking Vinyl Disc */}
          {activeDoorwayRoom && roomColFilter === 'All' && !trimmedRoomQuery && (
            <div className="group relative overflow-hidden rounded-3xl border border-white/10 bg-gradient-to-r from-amber-gold/[0.09] via-obsidian-900/90 to-obsidian-900/95 p-3.5 sm:p-4 transition-[transform,border-color] hover:border-amber-gold/30 active:scale-[0.99]">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 h-px"
                style={{
                  background:
                    'linear-gradient(to right, transparent, rgba(246,184,86,0.55), transparent)',
                }}
              />
              {/* WCAG-clean full-card stretched open button */}
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  handleOpenRoom(activeDoorwayRoom);
                }}
                aria-label={`Open ${activeDoorwayRoom}`}
                className="absolute inset-0 z-10 rounded-3xl cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-amber-gold/75"
              />
              <div className="flex items-center gap-3.5">
                {/* Sleeve + Peeking Grooved Vinyl Disc */}
                <div className="relative h-14 w-[70px] sm:h-16 sm:w-[78px] flex-shrink-0 pointer-events-none select-none">
                  <div
                    aria-hidden="true"
                    className="absolute right-0 top-1 h-12 w-12 sm:h-14 sm:w-14 transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
                    style={{
                      transform: doorwaySpinning
                        ? 'translate3d(3px, 0, 0)'
                        : 'translate3d(-3px, 0, 0)',
                    }}
                  >
                    <div
                      className="h-full w-full rounded-full border border-white/20 shadow-lg animate-vinyl-spin"
                      style={{
                        animationPlayState: doorwaySpinning ? 'running' : 'paused',
                        background:
                          'radial-gradient(circle,#f6b856 0%,#f6b856 18%,#1b1e29 19%,#0d0f16 38%,#232736 39%,#0d0f16 66%,#232736 67%,#0a0c12 100%)',
                      }}
                    />
                  </div>
                  <div className="relative z-10 h-14 w-14 sm:h-16 sm:w-16 overflow-hidden rounded-2xl border border-white/18 bg-obsidian-800 shadow-lg">
                    <img
                      key={activeDoorwayRoom}
                      src={getPlaylistCoverThumbUrl(
                        catalog.playlist_config[activeDoorwayRoom]?.cover,
                      )}
                      alt=""
                      width={64}
                      height={64}
                      fetchPriority="high"
                      decoding="async"
                      onError={(e) => {
                        const img = e.currentTarget;
                        if (!img.dataset.fallback) {
                          img.dataset.fallback = '1';
                          img.src = getPlaylistCoverUrl(
                            catalog.playlist_config[activeDoorwayRoom]?.cover,
                          );
                        }
                      }}
                      className="hero-swap-in h-full w-full object-cover"
                    />
                  </div>
                </div>

                <div className="min-w-0 flex-1 pointer-events-none">
                  <div className="flex items-center gap-1.5 text-[10px] font-mono font-bold uppercase tracking-[0.14em] text-amber-gold">
                    <span
                      className={`h-1.5 w-1.5 rounded-full bg-amber-gold flex-shrink-0 ${
                        doorwaySpinning ? 'animate-pulse' : ''
                      }`}
                    />
                    <span className="truncate">DOORWAY · {doorwaySpec.eyebrow}</span>
                  </div>
                  <div
                    key={activeDoorwayRoom}
                    className="hero-swap-in text-sm sm:text-base font-extrabold text-ivory-bright group-hover:text-amber-gold transition-colors truncate mt-0.5"
                  >
                    {activeDoorwayRoom}
                  </div>
                  <p className="text-[11px] text-slate-400 truncate">
                    {catalog.playlist_config[activeDoorwayRoom]?.desc ||
                      `${catalog.playlists[activeDoorwayRoom] ?? 0} curated tracks`}
                  </p>
                </div>

                <div className="relative z-20 flex items-center gap-1.5 flex-shrink-0">
                  {allRooms.length > 1 && (
                    <button
                      type="button"
                      onClick={handleRollDoorwayRoom}
                      aria-label="Roll another room"
                      title="Roll another room"
                      className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/12 bg-white/[0.06] text-slate-200 hover:border-amber-gold/45 hover:text-amber-gold active:scale-[0.95] transition-[transform,border-color,color] cursor-pointer"
                    >
                      <Dices
                        onAnimationEnd={() => setDiceSpin(false)}
                        className={`h-4 w-4 ${diceSpin ? 'spin-once' : ''}`}
                        aria-hidden="true"
                      />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => handlePlayRoom(activeDoorwayRoom)}
                    aria-label={
                      doorwaySpinning ? `Pause ${activeDoorwayRoom}` : `Play ${activeDoorwayRoom}`
                    }
                    className={`inline-flex h-10 w-10 items-center justify-center rounded-full shadow-lg active:scale-[0.95] transition-[transform,background-color,color] cursor-pointer ${
                      doorwaySpinning
                        ? 'bg-amber-gold text-obsidian-950'
                        : 'bg-matte-ivory text-obsidian-950 hover:bg-amber-gold'
                    }`}
                  >
                    {doorwaySpinning ? (
                      <Pause className="h-4 w-4 fill-current" aria-hidden="true" />
                    ) : (
                      <Play className="h-4 w-4 fill-current ml-0.5" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>
            </div>
          )}

          {/* Room Instant Search + Collection Filter Bar + Chapters/Grid Toggle */}
          <div className="space-y-3">
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={roomQuery}
                onChange={(e) => setRoomQuery(e.target.value)}
                aria-label="Filter listening rooms"
                placeholder={`Filter ${allRooms.length} rooms, moods, artists…`}
                className="w-full min-h-[42px] rounded-2xl border border-white/10 bg-white/[0.04] pl-10 pr-11 py-2.5 text-base sm:text-sm text-ivory-bright placeholder:text-slate-400 focus:border-amber-gold/50 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
              />
              {roomQuery && (
                <button
                  type="button"
                  onClick={() => setRoomQuery('')}
                  aria-label="Clear room search"
                  className="absolute right-0.5 top-1/2 -translate-y-1/2 inline-flex h-10 w-10 items-center justify-center rounded-full text-slate-400 hover:text-ivory-bright active:scale-[0.95] transition-[transform,color] cursor-pointer"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>

            {/* Search-to-Tracks Bridge Bar when filtering rooms */}
            {trimmedRoomQuery && (
              <div className="flex flex-wrap items-center justify-between gap-2 px-1">
                <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                  {filteredRooms.length} {filteredRooms.length === 1 ? 'room' : 'rooms'} match
                  &ldquo;{trimmedRoomQuery}&rdquo;
                </span>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    navigate(`/search?q=${encodeURIComponent(trimmedRoomQuery)}`);
                  }}
                  className="inline-flex min-h-[40px] items-center gap-1 rounded-full border border-amber-gold/30 bg-amber-gold/10 px-3 py-1.5 text-[11px] font-bold text-amber-gold hover:bg-amber-gold/20 active:scale-[0.98] transition-[transform,background-color] cursor-pointer"
                >
                  <span className="truncate max-w-[200px]">
                    Search tracks for &ldquo;{trimmedRoomQuery}&rdquo;
                  </span>
                  <ChevronRight className="h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />
                </button>
              </div>
            )}

            <div className="flex items-center gap-2">
              <div
                ref={colPillsDrag.ref}
                {...colPillsDrag.dragHandlers}
                className="flex items-center gap-1.5 overflow-x-auto hide-scrollbar fade-edges-x pr-6 flex-1 min-w-0 cursor-grab active:cursor-grabbing overscroll-x-contain"
              >
                <button
                  type="button"
                  aria-pressed={roomColFilter === 'All'}
                  onClick={() => {
                    triggerHaptic('selection');
                    updateUrlParams({ col: null });
                  }}
                  className={`min-h-[40px] rounded-full px-3.5 py-1.5 text-[11px] leading-none font-bold whitespace-nowrap flex-shrink-0 border active:scale-[0.98] transition-[transform,background-color,border-color,color] cursor-pointer ${
                    roomColFilter === 'All'
                      ? 'bg-matte-ivory text-obsidian-950 border-matte-ivory'
                      : 'border-white/[0.09] bg-white/[0.045] text-slate-300 hover:text-ivory-bright hover:bg-white/[0.09] hover:border-white/[0.18]'
                  }`}
                >
                  All
                </button>
                {collectionEntries.map(([colName]) => {
                  const active = roomColFilter === colName;
                  return (
                    <button
                      key={colName}
                      type="button"
                      aria-pressed={active}
                      onClick={() => handleFocusCollection(colName)}
                      className={`min-h-[40px] rounded-full px-3.5 py-1.5 text-[11px] leading-none font-bold whitespace-nowrap flex-shrink-0 border active:scale-[0.98] transition-[transform,background-color,border-color,color] cursor-pointer ${
                        active
                          ? 'bg-amber-gold/15 text-amber-gold border-amber-gold/40'
                          : 'border-white/[0.09] bg-white/[0.045] text-slate-300 hover:text-ivory-bright hover:bg-white/[0.09] hover:border-white/[0.18]'
                      }`}
                    >
                      {getShortCollectionLabel(colName)}
                    </button>
                  );
                })}
              </div>

              {/* Compact Chapters vs All-Grid Toggle (shown when All is active & no search) */}
              {roomColFilter === 'All' && !deferredRoomQuery.trim() && (
                <div
                  role="group"
                  aria-label="Rooms layout view"
                  className="inline-flex flex-shrink-0 rounded-full border border-white/10 bg-white/[0.04] p-0.5"
                >
                  <button
                    type="button"
                    aria-pressed={roomsView === 'chapters'}
                    aria-label="Chapters view"
                    title="Chapters view"
                    onClick={() => {
                      triggerHaptic('selection');
                      updateUrlParams({ view: null });
                    }}
                    className={`inline-flex h-10 w-10 items-center justify-center rounded-full active:scale-[0.95] transition-[transform,background-color,color] cursor-pointer ${
                      roomsView === 'chapters'
                        ? 'bg-matte-ivory text-obsidian-950'
                        : 'text-slate-400 hover:text-ivory-bright'
                    }`}
                  >
                    <LayoutList className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    aria-pressed={roomsView === 'grid'}
                    aria-label="All rooms grid view"
                    title="All rooms grid"
                    onClick={() => {
                      triggerHaptic('selection');
                      updateUrlParams({ view: 'grid' });
                    }}
                    className={`inline-flex h-10 w-10 items-center justify-center rounded-full active:scale-[0.95] transition-[transform,background-color,color] cursor-pointer ${
                      roomsView === 'grid'
                        ? 'bg-matte-ivory text-obsidian-950'
                        : 'text-slate-400 hover:text-ivory-bright'
                    }`}
                  >
                    <LayoutGrid className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Box-Set Focused Collection Editorial Banner */}
          {activeCollectionMeta && roomColFilter !== 'All' && (
            <div
              key={roomColFilter}
              className="hero-swap-in relative overflow-hidden rounded-3xl border border-white/10 p-4 sm:p-5"
              style={{
                background: `radial-gradient(ellipse 80% 90% at 95% 15%, rgba(${colAccentRgb}, 0.18), transparent 65%), #0b0d14`,
              }}
            >
              <div
                aria-hidden="true"
                className="pointer-events-none absolute inset-x-0 top-0 h-px"
                style={{
                  background: `linear-gradient(to right, transparent, rgba(${colAccentRgb}, 0.6), transparent)`,
                }}
              />
              <div className="relative z-10 flex items-center justify-between gap-4">
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="space-y-0.5">
                    <div className="text-[10px] font-mono font-bold uppercase tracking-[0.18em] text-amber-gold">
                      COLLECTION · {filteredRooms.length} ROOMS
                    </div>
                    <h2 className="text-base sm:text-lg font-extrabold text-ivory-bright tracking-tight truncate">
                      {roomColFilter}
                    </h2>
                  </div>
                  {(activeCollectionTagline || activeCollectionMeta.desc) && (
                    <p className="text-xs text-slate-300/85 leading-relaxed max-w-xl">
                      {activeCollectionTagline || activeCollectionMeta.desc}
                    </p>
                  )}
                  <div className="pt-0.5">
                    <button
                      type="button"
                      onClick={() => handleShuffleCollection(roomColFilter, filteredRooms)}
                      className="inline-flex min-h-[40px] flex-shrink-0 items-center gap-1.5 rounded-full bg-matte-ivory px-4 py-2 text-xs font-extrabold text-obsidian-950 hover:bg-amber-gold active:scale-[0.98] transition-[transform,background-color] cursor-pointer"
                    >
                      <Shuffle className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Shuffle Collection</span>
                    </button>
                  </div>
                </div>

                {/* Peeking 3-Sleeve Mini-Fan on sm+ */}
                {filteredRooms.length > 0 && (
                  <div
                    aria-hidden="true"
                    className="hidden sm:flex relative h-24 w-32 flex-shrink-0 items-center justify-end select-none pointer-events-none"
                  >
                    {filteredRooms
                      .slice(0, 3)
                      .reverse()
                      .map((rName, idx, arr) => {
                        const pos = arr.length - 1 - idx;
                        const offsets = [
                          'right-0 rotate-0 z-30 opacity-100',
                          'right-7 -rotate-6 z-20 opacity-80',
                          'right-14 -rotate-12 z-10 opacity-55',
                        ];
                        return (
                          <div
                            key={rName}
                            className={`absolute top-2 h-20 w-20 overflow-hidden rounded-xl border border-white/18 bg-obsidian-800 shadow-xl ${offsets[pos] ?? ''}`}
                          >
                            <img
                              src={getPlaylistCoverThumbUrl(catalog.playlist_config[rName]?.cover)}
                              alt=""
                              width={80}
                              height={80}
                              decoding="async"
                              className="h-full w-full object-cover"
                            />
                          </div>
                        );
                      })}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* Chapters View (Curated Editorial Shelves) OR Unified Flat Grid */}
          <div key={`${roomsView}:${roomColFilter}`} className="hero-swap-in">
            {!showFlatRoomsGrid ? (
              <div className="space-y-7">
                {collectionShelves.map((shelf, idx) => (
                  <CollectionShelf
                    key={shelf.colName}
                    colName={shelf.colName}
                    tagline={shelf.tagline}
                    rooms={shelf.rooms}
                    playlists={catalog.playlists}
                    playlistConfig={catalog.playlist_config}
                    isPlaying={isPlaying}
                    sourcePlaylist={sourcePlaylist}
                    deferRender={idx >= 2}
                    eagerCount={idx === 0 ? 3 : 0}
                    onOpenRoom={handleOpenRoom}
                    onPlayRoom={handlePlayRoom}
                    onShuffleCollection={handleShuffleCollection}
                    onFocusCollection={handleFocusCollection}
                  />
                ))}

                {/* Footer CTA to jump straight to All Rooms in Grid */}
                <div className="pt-2 text-center">
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('selection');
                      updateUrlParams({ view: 'grid' });
                      window.scrollTo({
                        top: 0,
                        behavior: prefersReducedMotion() ? 'auto' : 'smooth',
                      });
                    }}
                    className="inline-flex min-h-[42px] items-center gap-2 rounded-full border border-white/12 bg-white/[0.05] px-5 py-2.5 text-xs font-bold text-ivory-bright hover:border-amber-gold/45 hover:bg-amber-gold/10 hover:text-amber-gold active:scale-[0.98] transition-[transform,background-color,border-color,color] cursor-pointer"
                  >
                    <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Browse all {allRooms.length} rooms in Grid</span>
                  </button>
                </div>
              </div>
            ) : filteredRooms.length === 0 ? (
              <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-8 text-center space-y-3">
                <p className="text-sm font-bold text-ivory-bright">
                  No rooms match &ldquo;{roomQuery}&rdquo;.
                </p>
                <div className="flex flex-wrap items-center justify-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setRoomQuery('');
                      updateUrlParams({ col: null });
                    }}
                    className="inline-flex min-h-[40px] items-center rounded-full bg-matte-ivory px-4 py-2 text-xs font-extrabold text-obsidian-950 hover:bg-amber-gold active:scale-[0.98] transition-[transform,background-color] cursor-pointer"
                  >
                    Reset filters
                  </button>
                  {trimmedRoomQuery && (
                    <button
                      type="button"
                      onClick={() => navigate(`/search?q=${encodeURIComponent(trimmedRoomQuery)}`)}
                      className="inline-flex min-h-[40px] items-center gap-1 rounded-full border border-amber-gold/35 bg-amber-gold/12 px-4 py-2 text-xs font-bold text-amber-gold hover:bg-amber-gold/20 active:scale-[0.98] transition-[transform,background-color] cursor-pointer"
                    >
                      <span>Search tracks instead</span>
                      <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            ) : (
              <div className="space-y-3">
                {/* 2-State Grid Sort Bar */}
                <div className="flex items-center justify-between gap-2 px-0.5">
                  <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                    {filteredRooms.length} {filteredRooms.length === 1 ? 'room' : 'rooms'}
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('selection');
                      setRoomsSort((prev) => (prev === 'largest' ? 'az' : 'largest'));
                    }}
                    aria-label={`Sort rooms: currently ${roomsSort === 'largest' ? 'Largest' : 'A to Z'}`}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-3 py-1.5 text-[11px] font-bold text-slate-300 hover:border-amber-gold/40 hover:text-amber-gold active:scale-[0.98] transition-[transform,border-color,color] cursor-pointer"
                  >
                    <ArrowUpDown className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{roomsSort === 'largest' ? 'Largest' : 'A–Z'}</span>
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5 sm:gap-4">
                  {filteredRooms.map((pl, idx) => (
                    <RoomCard
                      key={pl}
                      fluid
                      name={pl}
                      count={catalog.playlists[pl] ?? 0}
                      cover={catalog.playlist_config[pl]?.cover}
                      isSpinning={isPlaying && sourcePlaylist === pl}
                      eager={idx < 4}
                      onOpen={() => handleOpenRoom(pl)}
                      onPlay={() => handlePlayRoom(pl)}
                    />
                  ))}
                </div>
              </div>
            )}
          </div>
        </Tabs.Content>

        {/* TAB 2: SONIC ERAS (Archival Decade Spines + Jump Strip + Chapter Shuffle) */}
        <Tabs.Content value="eras" className="hero-swap-in space-y-6 focus:outline-none">
          {/* Quick Decade Jump Strip */}
          {eraChapters.length > 1 && (
            <div className="flex items-center gap-2 overflow-x-auto hide-scrollbar">
              {eraChapters.map((chapter) => (
                <button
                  key={chapter.id}
                  type="button"
                  onClick={() => {
                    triggerHaptic('selection');
                    document.getElementById(`era-${chapter.id}`)?.scrollIntoView({
                      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
                      block: 'start',
                    });
                  }}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.04] px-3.5 py-1.5 text-[11px] font-bold text-slate-200 hover:border-amber-gold/40 hover:text-amber-gold active:scale-[0.98] whitespace-nowrap flex-shrink-0 transition-[transform,border-color,color] cursor-pointer"
                >
                  <span>{chapter.title}</span>
                  <span className="font-mono text-[10px] text-slate-400">{chapter.span}</span>
                </button>
              ))}
            </div>
          )}

          {eraChapters.map((chapter, chIdx) => (
            <section
              key={chapter.id}
              id={`era-${chapter.id}`}
              aria-label={chapter.title}
              className={`scroll-mt-20 space-y-3 ${chIdx > 0 ? 'pt-5 border-t border-white/[0.07] home-defer-section' : ''}`}
            >
              <div className="flex items-end justify-between gap-3">
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2">
                    <h2 className="text-sm sm:text-base font-extrabold text-ivory-bright tracking-tight">
                      {chapter.title}
                    </h2>
                    <span className="rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 font-mono text-[10px] font-semibold text-amber-soft/90">
                      {chapter.span}
                    </span>
                  </div>
                  <p className="text-[11px] sm:text-xs text-slate-400">{chapter.sub}</p>
                </div>

                <button
                  type="button"
                  onClick={() => handleShuffleEraChapter(chapter.title, chapter.items)}
                  aria-label={`Shuffle ${chapter.title}`}
                  className="inline-flex min-h-[40px] flex-shrink-0 items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.05] px-3.5 py-2 text-[11px] leading-none font-bold text-slate-200 hover:border-amber-gold/45 hover:bg-amber-gold/12 hover:text-amber-gold active:scale-[0.98] transition-[transform,background-color,border-color,color] cursor-pointer"
                >
                  <Shuffle className="h-3 w-3" aria-hidden="true" />
                  <span>Shuffle</span>
                </button>
              </div>

              <div
                className={
                  chapter.id === 'legacy'
                    ? 'grid grid-cols-3 gap-2.5 sm:gap-4'
                    : 'grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5 sm:gap-4'
                }
              >
                {chapter.items.map((pl, idx) => (
                  <RoomCard
                    key={pl}
                    fluid
                    name={pl}
                    count={catalog.playlists[pl] ?? 0}
                    cover={catalog.playlist_config[pl]?.cover}
                    isSpinning={isPlaying && sourcePlaylist === pl}
                    eager={chIdx === 0 && idx < 4}
                    onOpen={() => handleOpenRoom(pl)}
                    onPlay={() => handlePlayRoom(pl)}
                  />
                ))}
              </div>
            </section>
          ))}
        </Tabs.Content>

        {/* TAB 3: VISUALS (Screening Room — Archival 35mm Uncropped 16:9 Frames) */}
        <Tabs.Content value="visuals" className="hero-swap-in space-y-4 focus:outline-none">
          <div className="space-y-3">
            {/* Search Box */}
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="search"
                value={visualQuery}
                onChange={(e) => {
                  setVisualQuery(e.target.value);
                  setVisualLimit(24);
                }}
                aria-label="Search screenings"
                placeholder={
                  visualType === 'videos'
                    ? 'Search artist or music video…'
                    : 'Search artist or live performance…'
                }
                className="w-full min-h-[42px] rounded-2xl border border-white/10 bg-white/[0.04] pl-10 pr-11 py-2.5 text-base sm:text-sm text-ivory-bright placeholder:text-slate-400 focus:border-amber-gold/50 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
              />
              {visualQuery && (
                <button
                  type="button"
                  onClick={() => {
                    setVisualQuery('');
                    setVisualLimit(24);
                  }}
                  aria-label="Clear search"
                  className="absolute right-0.5 top-1/2 -translate-y-1/2 inline-flex h-10 w-10 items-center justify-center rounded-full text-slate-400 hover:text-ivory-bright active:scale-[0.95] transition-[transform,color] cursor-pointer"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>

            {/* Category Switcher + Live Count + 1-Tap Screening Reel Shuffle */}
            <div className="flex items-center justify-between gap-2 flex-wrap">
              <div
                role="tablist"
                aria-label="Screening Room category"
                className="inline-flex rounded-full border border-white/10 bg-white/[0.04] p-0.5 text-xs font-bold"
              >
                {(['live', 'videos'] as const).map((cat) => {
                  const active = visualType === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      role="tab"
                      tabIndex={active ? 0 : -1}
                      aria-selected={active}
                      onKeyDown={(e) => {
                        if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                          e.preventDefault();
                          const nextCat = cat === 'live' ? 'videos' : 'live';
                          const nextIdx = nextCat === 'live' ? 0 : 1;
                          triggerHaptic('selection');
                          setVisualLimit(24);
                          updateUrlParams({ tab: 'visuals', cat: nextCat });
                          e.currentTarget.parentElement
                            ?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
                            [nextIdx]?.focus();
                        }
                      }}
                      onClick={() => {
                        triggerHaptic('selection');
                        setVisualLimit(24);
                        updateUrlParams({ tab: 'visuals', cat });
                      }}
                      className={`min-h-[40px] rounded-full px-3.5 py-1.5 leading-none active:scale-[0.98] transition-[transform,background-color,color] cursor-pointer ${
                        active
                          ? 'bg-matte-ivory text-obsidian-950'
                          : 'text-slate-400 hover:text-ivory-bright'
                      }`}
                    >
                      {cat === 'live' ? 'Live' : 'Music Videos'}
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2">
                {!visualsQuery.isLoading && (
                  <span className="text-[11px] font-mono text-slate-400 tabular-nums">
                    {filteredVisuals.length}{' '}
                    {filteredVisuals.length === 1 ? 'screening' : 'screenings'}
                  </span>
                )}
                {filteredVisuals.length > 0 && (
                  <button
                    type="button"
                    onClick={handleStartScreeningReel}
                    className="inline-flex min-h-[40px] items-center gap-1.5 rounded-full border border-amber-gold/35 bg-amber-gold/12 px-3.5 py-2 text-[11px] leading-none font-bold text-amber-gold hover:bg-amber-gold/20 active:scale-[0.98] transition-[transform,background-color] cursor-pointer"
                  >
                    <Shuffle className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Screening Reel</span>
                  </button>
                )}
              </div>
            </div>

            {/* Genre Filter Pills (>=40px tap targets) */}
            <div
              ref={visualGenreDrag.ref}
              {...visualGenreDrag.dragHandlers}
              className="flex items-center gap-1.5 overflow-x-auto hide-scrollbar fade-edges-x pr-6 cursor-grab active:cursor-grabbing overscroll-x-contain"
            >
              {VISUAL_GENRES.map((g) => {
                const active = visualGenre === g;
                return (
                  <button
                    key={g}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      triggerHaptic('selection');
                      setVisualLimit(24);
                      updateUrlParams({
                        tab: 'visuals',
                        cat: visualType,
                        genre: g === 'All' ? null : g,
                      });
                    }}
                    className={`min-h-[40px] rounded-full px-3.5 py-1.5 text-[11px] leading-none font-bold whitespace-nowrap flex-shrink-0 border active:scale-[0.98] transition-[transform,background-color,border-color,color] cursor-pointer ${
                      active
                        ? 'bg-amber-gold/18 text-amber-gold border-amber-gold/50'
                        : 'bg-white/[0.04] text-slate-300 border-white/10 hover:text-ivory-bright hover:bg-white/[0.08]'
                    }`}
                  >
                    {g}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Loading Skeleton / Error Retry / Empty State / Native 16:9 Visuals Grid */}
          <div key={`${visualType}:${visualGenre}`} className="hero-swap-in">
            {visualsQuery.isLoading ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4 animate-pulse">
                {['sk1', 'sk2', 'sk3', 'sk4', 'sk5', 'sk6'].map((k) => (
                  <div key={k} className="space-y-2">
                    <div className="aspect-video rounded-2xl bg-white/[0.05] border border-white/8" />
                    <div className="h-3.5 w-3/4 rounded bg-white/[0.05]" />
                  </div>
                ))}
              </div>
            ) : visualsQuery.isError ? (
              <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-8 text-center space-y-3">
                <p className="text-sm font-bold text-ivory-bright">
                  Could not load Screening Room archive.
                </p>
                <button
                  type="button"
                  onClick={() => void visualsQuery.refetch()}
                  className="inline-flex min-h-[40px] items-center gap-2 rounded-full bg-matte-ivory px-4 py-2 text-xs font-extrabold text-obsidian-950 hover:bg-amber-gold active:scale-[0.98] transition-[transform,background-color] cursor-pointer"
                >
                  <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Retry</span>
                </button>
              </div>
            ) : filteredVisuals.length === 0 ? (
              <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-8 text-center space-y-3">
                <p className="text-sm font-bold text-ivory-bright">
                  No screenings match your current filters.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setVisualQuery('');
                    setVisualLimit(24);
                    updateUrlParams({ tab: 'visuals', cat: visualType, genre: null });
                  }}
                  className="inline-flex min-h-[40px] items-center rounded-full bg-matte-ivory px-4 py-2 text-xs font-extrabold text-obsidian-950 hover:bg-amber-gold active:scale-[0.98] transition-[transform,background-color] cursor-pointer"
                >
                  Reset filters
                </button>
              </div>
            ) : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
                  {filteredVisuals.slice(0, visualLimit).map((v, idx) => (
                    <button
                      key={v.id}
                      type="button"
                      onClick={() => {
                        triggerHaptic('light');
                        openCinema(filteredVisuals, idx, visualType);
                      }}
                      className="group text-left space-y-2 active:scale-[0.98] transition-transform cursor-pointer"
                    >
                      <div className="relative aspect-video overflow-hidden rounded-2xl border border-white/10 ring-1 ring-inset ring-white/[0.12] bg-obsidian-800 group-hover:border-white/25 transition-colors">
                        <img
                          loading={idx < 3 ? 'eager' : 'lazy'}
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
                              img.src = '/assets/logo.png?v=6';
                            }
                          }}
                          className="h-full w-full object-cover group-hover:scale-105 transition-transform duration-500"
                        />
                        <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent" />
                        <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                          <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-obsidian-950/80 border border-white/20 text-ivory-bright group-hover:scale-110 group-hover:bg-amber-gold group-hover:text-obsidian-950 group-hover:border-amber-gold transition-[transform,background-color,border-color,color]">
                            <Play className="h-4 w-4 fill-current ml-0.5" aria-hidden="true" />
                          </span>
                        </div>
                        {v.d && (
                          <span className="absolute bottom-2 right-2 rounded-md bg-black/80 px-1.5 py-0.5 text-[10px] font-mono font-bold text-ivory-bright tabular-nums">
                            {v.d}
                          </span>
                        )}
                        {v.g && (
                          <span className="absolute bottom-2 left-2 rounded-full bg-black/75 border border-white/10 px-2 py-0.5 text-[10px] font-semibold text-amber-soft/95">
                            {v.g}
                          </span>
                        )}
                      </div>
                      <div
                        dir="auto"
                        className="text-xs font-bold text-ivory-bright group-hover:text-amber-gold transition-colors line-clamp-1"
                      >
                        {v.t}
                      </div>
                    </button>
                  ))}
                </div>

                {filteredVisuals.length > visualLimit && (
                  <div className="text-center pt-4">
                    <button
                      type="button"
                      onClick={() => setVisualLimit((n) => n + 24)}
                      className="inline-flex min-h-[42px] items-center rounded-full border border-white/12 bg-white/[0.06] px-5 py-2.5 text-xs font-bold text-ivory-bright hover:bg-white/12 active:scale-[0.98] transition-[transform,background-color] cursor-pointer"
                    >
                      Load more ({filteredVisuals.length - visualLimit} remaining)
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </Tabs.Content>
      </Tabs.Root>
    </div>
  );
}
