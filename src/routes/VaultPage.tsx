import * as Tabs from '@radix-ui/react-tabs';
import {
  ChevronRight,
  LayoutGrid,
  LayoutList,
  Pause,
  Play,
  RefreshCw,
  Search,
  Shuffle,
  X,
} from 'lucide-react';
import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { RoomCard } from '@/components/cards/RoomCard';
import {
  getEraSortKey,
  getLocalTimeSlot,
  getPlaylistCoverThumbUrl,
  getPlaylistCoverUrl,
} from '@/data/homeContexts';
import { useCatalog } from '@/hooks/useCatalog';
import { useDragScroll } from '@/hooks/useDragScroll';
import { useVisuals } from '@/hooks/useVisuals';
import { triggerHaptic } from '@/services/telegram';
import { useLibraryStore } from '@/stores/libraryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';
import { foldSearchText, isEraPlaylist } from '@/workers/catalogEngine';

type VaultTab = 'rooms' | 'eras' | 'visuals';
type RoomsViewMode = 'chapters' | 'grid';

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
  // Backward-compatible: ?tab=collections or null -> unified 'rooms' tab
  return 'rooms';
}

function getShortCollectionLabel(name: string): string {
  return SHORT_COLLECTION_LABELS[name] ?? name.replace(/^The\s+/i, '');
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
  onOpenRoom: (room: string) => void;
  onPlayRoom: (room: string) => void;
  onShuffleCollection: (colName: string, rooms: string[]) => void;
  onFocusCollection: (colName: string) => void;
}

function CollectionShelf({
  colName,
  tagline,
  rooms,
  playlists,
  playlistConfig,
  isPlaying,
  sourcePlaylist,
  onOpenRoom,
  onPlayRoom,
  onShuffleCollection,
  onFocusCollection,
}: CollectionShelfProps) {
  const shelfDrag = useDragScroll<HTMLDivElement>();

  return (
    <section aria-label={colName} className="space-y-3">
      <div className="flex items-end justify-between gap-3">
        <div className="min-w-0 space-y-0.5">
          <div className="flex items-center gap-2">
            <h2 className="text-sm sm:text-base font-extrabold text-ivory-bright tracking-tight truncate">
              {colName}
            </h2>
          </div>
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
            className="relative inline-flex min-h-[34px] items-center gap-1.5 rounded-full border border-white/10 bg-white/[0.05] px-3 py-1.5 text-[11px] leading-none font-bold text-slate-200 hover:border-amber-gold/45 hover:bg-amber-gold/12 hover:text-amber-gold active:scale-95 transition-all cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-0.5"
          >
            <Shuffle className="h-3 w-3" aria-hidden="true" />
            <span>Shuffle</span>
          </button>
          <button
            type="button"
            onClick={() => onFocusCollection(colName)}
            aria-label={`View all ${colName} rooms`}
            className="relative inline-flex min-h-[34px] items-center gap-0.5 rounded-full px-2 py-1.5 text-[11px] leading-none font-semibold text-slate-400 hover:text-white transition-colors cursor-pointer before:content-[''] before:absolute before:-inset-y-1.5 before:-inset-x-1"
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
        {rooms.map((pl) => (
          <RoomCard
            key={pl}
            name={pl}
            count={playlists[pl] ?? 0}
            cover={playlistConfig[pl]?.cover}
            isSpinning={isPlaying && sourcePlaylist === pl}
            onOpen={() => onOpenRoom(pl)}
            onPlay={() => onPlayRoom(pl)}
          />
        ))}
      </div>
    </section>
  );
}

export function VaultPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [activeTab, setActiveTab] = useState<VaultTab>(() => normalizeTab(searchParams.get('tab')));
  const [roomsView, setRoomsView] = useState<RoomsViewMode>(() =>
    searchParams.get('view') === 'grid' ? 'grid' : 'chapters',
  );
  const [roomColFilter, setRoomColFilter] = useState<string>(
    () => searchParams.get('col') || 'All',
  );
  const [roomQuery, setRoomQuery] = useState('');
  const deferredRoomQuery = useDeferredValue(roomQuery);

  const [visualType, setVisualType] = useState<'live' | 'videos'>(() =>
    searchParams.get('cat') === 'videos' ? 'videos' : 'live',
  );
  const [visualGenre, setVisualGenre] = useState<string>(() => {
    const g = searchParams.get('genre') ?? 'All';
    return (VISUAL_GENRES as readonly string[]).includes(g) ? g : 'All';
  });
  const [visualQuery, setVisualQuery] = useState('');
  const deferredVisualQuery = useDeferredValue(visualQuery);
  const [visualLimit, setVisualLimit] = useState(24);

  const colPillsDrag = useDragScroll<HTMLDivElement>();
  const visualGenreDrag = useDragScroll<HTMLDivElement>();

  // Two-way URL query sync (handles Back/Forward + CinemaModal genre deep-links cleanly)
  useEffect(() => {
    const nextTab = normalizeTab(searchParams.get('tab'));
    setActiveTab(nextTab);

    const viewParam = searchParams.get('view');
    if (viewParam === 'grid' || viewParam === 'chapters') {
      setRoomsView(viewParam);
    } else if (!searchParams.get('tab') || searchParams.get('tab') === 'collections') {
      setRoomsView('chapters');
    }

    const colParam = searchParams.get('col');
    setRoomColFilter(colParam || 'All');

    const catParam = searchParams.get('cat');
    if (catParam === 'live' || catParam === 'videos') {
      setVisualType(catParam);
    }

    const genreParam = searchParams.get('genre');
    if (genreParam && (VISUAL_GENRES as readonly string[]).includes(genreParam)) {
      setVisualGenre(genreParam);
      setVisualQuery('');
      setVisualLimit(24);
    } else if (nextTab === 'visuals' && !genreParam) {
      setVisualGenre('All');
    }
  }, [searchParams]);

  const updateUrlParams = (patch: Record<string, string | null>) => {
    const next = new URLSearchParams(searchParams);
    for (const [k, v] of Object.entries(patch)) {
      if (!v) next.delete(k);
      else next.set(k, v);
    }
    setSearchParams(next, { replace: true });
  };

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

  const allRooms = useMemo(() => {
    if (!catalog) return [];
    return Object.keys(catalog.playlists)
      .filter((p) => !isEraPlaylist(p) && (catalog.playlists[p] ?? 0) > 0)
      .sort((a, b) => (catalog.playlists[b] ?? 0) - (catalog.playlists[a] ?? 0));
  }, [catalog]);

  const filteredRooms = useMemo(() => {
    if (!catalog) return [];
    let pool = allRooms;
    if (roomColFilter !== 'All') {
      const colRooms = new Set(catalog.collections[roomColFilter]?.playlists ?? []);
      pool = pool.filter((r) => colRooms.has(r));
    }
    const q = foldSearchText(deferredRoomQuery);
    if (!q) return pool;

    const matchedByTracks = new Set<string>();
    for (const t of catalog.tracks) {
      if (t.hidden) continue;
      if (foldSearchText(`${t.artist} ${t.title}`).includes(q)) {
        for (const pl of t.playlists) {
          matchedByTracks.add(pl);
        }
      }
    }

    return pool.filter((r) => {
      if (matchedByTracks.has(r)) return true;
      const cfg = catalog.playlist_config[r];
      return foldSearchText(`${r} ${cfg?.desc ?? ''} ${cfg?.col ?? ''}`).includes(q);
    });
  }, [allRooms, roomColFilter, deferredRoomQuery, catalog]);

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
        sub: 'Contemporary pressings from 2020 to today',
        items: recent2020s,
      },
      {
        id: '2010s',
        title: 'The 2010s',
        sub: 'A decade of indie breakthroughs, dark R&B, and revival',
        items: decade2010s,
      },
      {
        id: 'legacy',
        title: 'Legacy Vault',
        sub: 'Foundational albums from the 2000s, 90s, and timeless classics',
        items: legacy,
      },
    ].filter((c) => c.items.length > 0);
  }, [eraPlaylists]);

  const doorwaySpec = useMemo(() => getLocalTimeSlot(), []);
  const doorwayRoom = useMemo(() => {
    if (!catalog) return null;
    return doorwaySpec.rooms.find((r) => (catalog.playlists[r] ?? 0) > 0) ?? null;
  }, [catalog, doorwaySpec]);

  const filteredVisuals = useMemo(() => {
    const data = visualsQuery.data;
    if (!data) return [];
    const pool = visualType === 'videos' ? data.videos : data.live;
    const q = foldSearchText(deferredVisualQuery);
    return pool.filter((v) => {
      if (visualGenre !== 'All' && (v.g || '') !== visualGenre) return false;
      if (q && !foldSearchText(v.t).includes(q)) return false;
      return true;
    });
  }, [visualsQuery.data, visualType, visualGenre, deferredVisualQuery]);

  const handlePlayRoom = (roomName: string) => {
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
  };

  const handleShuffleCollection = (colName: string, rooms: string[]) => {
    if (!catalog || !rooms.length) return;
    if (!isFullReady) {
      showToast('Loading full vault catalog…');
      return;
    }
    const roomSet = new Set(rooms);
    const pool = catalog.tracks.filter((t) => !t.hidden && t.playlists.some((p) => roomSet.has(p)));
    if (!pool.length) return;
    triggerHaptic('medium');
    playTracks(pool, 0, { sourceLabel: colName, shuffle: true });
    showToast(`Shuffling ${colName}`);
  };

  const handleStartScreeningReel = () => {
    if (!filteredVisuals.length) return;
    triggerHaptic('medium');
    const shuffled = shuffleCopy(filteredVisuals);
    openCinema(shuffled, 0, visualType);
  };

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

  const activeCollectionMeta =
    roomColFilter !== 'All' ? catalog.collections[roomColFilter] : undefined;
  const activeCollectionTagline = activeCollectionMeta?.tagline || activeCollectionMeta?.subtitle;
  const showFlatRoomsGrid =
    roomsView === 'grid' || roomColFilter !== 'All' || deferredRoomQuery.trim().length > 0;
  const doorwaySpinning = Boolean(doorwayRoom && isPlaying && sourcePlaylist === doorwayRoom);

  return (
    <div className="space-y-5 sm:space-y-6">
      {/* Header */}
      <header className="space-y-1">
        <h1 className="text-xl sm:text-2xl font-black tracking-tight text-ivory-bright">
          Sound Vault
        </h1>
        <p className="text-xs text-slate-400">
          {allRooms.length} curated rooms across {collectionEntries.length} collections ·{' '}
          {eraPlaylists.length} sonic eras
        </p>
      </header>

      {/* Unified 3-Tab Navigation: Rooms · Eras · Visuals */}
      <Tabs.Root
        value={activeTab}
        onValueChange={(v) => {
          const next = v as VaultTab;
          setActiveTab(next);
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
          className="grid grid-cols-3 rounded-full border border-white/[0.09] bg-white/[0.05] backdrop-blur-md p-1 gap-1"
        >
          {(
            [
              ['rooms', `Rooms`],
              ['eras', `Eras`],
              ['visuals', `Visuals`],
            ] as const
          ).map(([val, label]) => (
            <Tabs.Trigger
              key={val}
              value={val}
              className="min-h-[40px] rounded-full px-3 py-2 text-xs sm:text-[13px] font-extrabold text-slate-400 hover:text-white data-[state=active]:bg-matte-ivory data-[state=active]:text-obsidian-950 data-[state=active]:shadow-[0_4px_14px_rgba(0,0,0,0.35)] transition-all cursor-pointer"
            >
              {label}
            </Tabs.Trigger>
          ))}
        </Tabs.List>

        {/* TAB 1: UNIFIED ROOMS (Collections Chapters + All 45 Rooms Grid) */}
        <Tabs.Content value="rooms" className="space-y-5 focus:outline-none">
          {/* Curator's Doorway — Contextual Time-Aware Room Spotlight */}
          {doorwayRoom && roomColFilter === 'All' && !roomQuery.trim() && (
            <div className="relative overflow-hidden rounded-3xl border border-white/10 bg-gradient-to-r from-amber-gold/[0.08] via-obsidian-900/90 to-obsidian-900/95 p-3.5 sm:p-4">
              <div className="flex items-center gap-3.5">
                <button
                  type="button"
                  onClick={() => navigate(`/playlist/${encodeURIComponent(doorwayRoom)}`)}
                  aria-label={`Open ${doorwayRoom}`}
                  className="relative h-14 w-14 sm:h-16 sm:w-16 flex-shrink-0 overflow-hidden rounded-2xl border border-white/15 bg-obsidian-800 shadow-lg cursor-pointer"
                >
                  <img
                    src={getPlaylistCoverThumbUrl(catalog.playlist_config[doorwayRoom]?.cover)}
                    alt=""
                    width={64}
                    height={64}
                    decoding="async"
                    onError={(e) => {
                      const img = e.currentTarget;
                      if (!img.dataset.fallback) {
                        img.dataset.fallback = '1';
                        img.src = getPlaylistCoverUrl(catalog.playlist_config[doorwayRoom]?.cover);
                      }
                    }}
                    className="h-full w-full object-cover"
                  />
                </button>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-1.5 text-[10px] font-mono font-bold uppercase tracking-[0.16em] text-amber-gold">
                    <span className="h-1.5 w-1.5 rounded-full bg-amber-gold" />
                    <span className="truncate">{doorwaySpec.eyebrow} · Doorway</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => navigate(`/playlist/${encodeURIComponent(doorwayRoom)}`)}
                    className="block text-left text-sm sm:text-base font-extrabold text-ivory-bright hover:text-amber-gold transition-colors truncate cursor-pointer mt-0.5"
                  >
                    {doorwayRoom}
                  </button>
                  <p className="text-[11px] text-slate-400 truncate">
                    {catalog.playlist_config[doorwayRoom]?.desc ||
                      `${catalog.playlists[doorwayRoom] ?? 0} curated tracks`}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => handlePlayRoom(doorwayRoom)}
                  aria-label={doorwaySpinning ? `Pause ${doorwayRoom}` : `Play ${doorwayRoom}`}
                  className={`inline-flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full shadow-lg active:scale-95 transition-all cursor-pointer ${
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
                className="w-full min-h-[42px] rounded-2xl border border-white/10 bg-white/[0.04] pl-10 pr-10 py-2.5 text-base sm:text-sm text-ivory-bright placeholder:text-slate-400 focus:border-amber-gold/50 focus:outline-none"
              />
              {roomQuery && (
                <button
                  type="button"
                  onClick={() => setRoomQuery('')}
                  aria-label="Clear room search"
                  className="absolute right-1 top-1/2 -translate-y-1/2 inline-flex h-9 w-9 items-center justify-center rounded-full text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>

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
                    setRoomColFilter('All');
                    updateUrlParams({ col: null });
                  }}
                  className={`min-h-[40px] rounded-full px-3.5 py-1.5 text-[11px] leading-none font-bold whitespace-nowrap flex-shrink-0 border transition-all cursor-pointer ${
                    roomColFilter === 'All'
                      ? 'bg-matte-ivory text-obsidian-950 border-matte-ivory shadow-[0_4px_14px_rgba(246,184,86,0.16)]'
                      : 'border-white/[0.09] bg-white/[0.045] text-slate-300 hover:text-white hover:bg-white/[0.09] hover:border-white/[0.18]'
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
                      onClick={() => {
                        triggerHaptic('selection');
                        setRoomColFilter(colName);
                        updateUrlParams({ col: colName });
                      }}
                      className={`min-h-[40px] rounded-full px-3.5 py-1.5 text-[11px] leading-none font-bold whitespace-nowrap flex-shrink-0 border transition-all cursor-pointer ${
                        active
                          ? 'bg-amber-gold/15 text-amber-gold border-amber-gold/40 shadow-[0_0_14px_rgba(246,184,86,0.14)]'
                          : 'border-white/[0.09] bg-white/[0.045] text-slate-300 hover:text-white hover:bg-white/[0.09] hover:border-white/[0.18]'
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
                      setRoomsView('chapters');
                      updateUrlParams({ view: null });
                    }}
                    className={`inline-flex h-10 w-10 items-center justify-center rounded-full transition-colors cursor-pointer ${
                      roomsView === 'chapters'
                        ? 'bg-matte-ivory text-obsidian-950'
                        : 'text-slate-400 hover:text-white'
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
                      setRoomsView('grid');
                      updateUrlParams({ view: 'grid' });
                    }}
                    className={`inline-flex h-10 w-10 items-center justify-center rounded-full transition-colors cursor-pointer ${
                      roomsView === 'grid'
                        ? 'bg-matte-ivory text-obsidian-950'
                        : 'text-slate-400 hover:text-white'
                    }`}
                  >
                    <LayoutGrid className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>
          </div>

          {/* Focused Collection Editorial Banner when a single Collection is selected */}
          {activeCollectionMeta && roomColFilter !== 'All' && (
            <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-4 sm:p-5 space-y-2.5">
              <div className="flex items-center justify-between gap-3">
                <div className="min-w-0 space-y-0.5">
                  <div className="text-[10px] font-mono font-bold uppercase tracking-[0.18em] text-amber-gold">
                    COLLECTION · {filteredRooms.length} ROOMS
                  </div>
                  <h2 className="text-base sm:text-lg font-black text-ivory-bright tracking-tight truncate">
                    {roomColFilter}
                  </h2>
                </div>
                <button
                  type="button"
                  onClick={() => handleShuffleCollection(roomColFilter, filteredRooms)}
                  className="inline-flex min-h-[38px] flex-shrink-0 items-center gap-1.5 rounded-full bg-matte-ivory px-3.5 py-2 text-xs font-extrabold text-obsidian-950 hover:bg-amber-gold active:scale-95 transition-all cursor-pointer"
                >
                  <Shuffle className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Shuffle</span>
                </button>
              </div>
              {(activeCollectionTagline || activeCollectionMeta.desc) && (
                <p className="text-xs text-slate-300/85 leading-relaxed max-w-2xl">
                  {activeCollectionTagline || activeCollectionMeta.desc}
                </p>
              )}
            </div>
          )}

          {/* Chapters View (7 Curated Editorial Shelves) OR Unified Flat Grid */}
          {!showFlatRoomsGrid ? (
            <div className="space-y-7">
              {collectionEntries.map(([colName, col]) => {
                const colRooms = col.playlists.filter((p) => (catalog.playlists[p] ?? 0) > 0);
                if (!colRooms.length) return null;
                return (
                  <CollectionShelf
                    key={colName}
                    colName={colName}
                    tagline={col.tagline || col.subtitle}
                    rooms={colRooms}
                    playlists={catalog.playlists}
                    playlistConfig={catalog.playlist_config}
                    isPlaying={isPlaying}
                    sourcePlaylist={sourcePlaylist}
                    onOpenRoom={(room) => navigate(`/playlist/${encodeURIComponent(room)}`)}
                    onPlayRoom={handlePlayRoom}
                    onShuffleCollection={handleShuffleCollection}
                    onFocusCollection={(name) => {
                      triggerHaptic('selection');
                      setRoomColFilter(name);
                      updateUrlParams({ col: name });
                    }}
                  />
                );
              })}

              {/* Footer CTA to jump straight to All 45 Rooms in Grid */}
              <div className="pt-2 text-center">
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('selection');
                    setRoomsView('grid');
                    updateUrlParams({ view: 'grid' });
                    window.scrollTo({ top: 0, behavior: 'smooth' });
                  }}
                  className="inline-flex min-h-[42px] items-center gap-2 rounded-full border border-white/12 bg-white/[0.05] px-5 py-2.5 text-xs font-bold text-ivory-bright hover:border-amber-gold/45 hover:bg-amber-gold/10 hover:text-amber-gold transition-all cursor-pointer"
                >
                  <LayoutGrid className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Browse all {allRooms.length} rooms in Grid</span>
                </button>
              </div>
            </div>
          ) : filteredRooms.length === 0 ? (
            <div className="rounded-3xl border border-white/10 bg-white/[0.03] p-8 text-center space-y-3">
              <p className="text-sm font-bold text-ivory-bright">No rooms match "{roomQuery}".</p>
              <button
                type="button"
                onClick={() => {
                  setRoomQuery('');
                  setRoomColFilter('All');
                  updateUrlParams({ col: null });
                }}
                className="inline-flex min-h-[40px] items-center rounded-full bg-matte-ivory px-4 py-2 text-xs font-extrabold text-obsidian-950 hover:bg-amber-gold transition-colors cursor-pointer"
              >
                Reset filters
              </button>
            </div>
          ) : (
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5 sm:gap-4">
              {filteredRooms.map((pl) => (
                <RoomCard
                  key={pl}
                  fluid
                  name={pl}
                  count={catalog.playlists[pl] ?? 0}
                  cover={catalog.playlist_config[pl]?.cover}
                  isSpinning={isPlaying && sourcePlaylist === pl}
                  onOpen={() => navigate(`/playlist/${encodeURIComponent(pl)}`)}
                  onPlay={() => handlePlayRoom(pl)}
                />
              ))}
            </div>
          )}
        </Tabs.Content>

        {/* TAB 2: SONIC ERAS (Grouped into 3 Archival Chapters) */}
        <Tabs.Content value="eras" className="space-y-7 focus:outline-none">
          {eraChapters.map((chapter) => (
            <section key={chapter.id} aria-label={chapter.title} className="space-y-3">
              <div className="space-y-0.5">
                <div className="flex items-center gap-2">
                  <h2 className="text-sm sm:text-base font-extrabold text-ivory-bright tracking-tight">
                    {chapter.title}
                  </h2>
                </div>
                <p className="text-[11px] sm:text-xs text-slate-400">{chapter.sub}</p>
              </div>

              <div
                className={`grid gap-3.5 sm:gap-4 ${
                  chapter.id === 'legacy'
                    ? 'grid-cols-2 sm:grid-cols-3'
                    : 'grid-cols-2 sm:grid-cols-3 lg:grid-cols-4'
                }`}
              >
                {chapter.items.map((pl) => (
                  <RoomCard
                    key={pl}
                    fluid
                    name={pl}
                    count={catalog.playlists[pl] ?? 0}
                    cover={catalog.playlist_config[pl]?.cover}
                    isSpinning={isPlaying && sourcePlaylist === pl}
                    onOpen={() => navigate(`/playlist/${encodeURIComponent(pl)}`)}
                    onPlay={() => handlePlayRoom(pl)}
                  />
                ))}
              </div>
            </section>
          ))}
        </Tabs.Content>

        {/* TAB 3: VISUALS (Screening Room — 656 Curated Live & Music Videos) */}
        <Tabs.Content value="visuals" className="space-y-4 focus:outline-none">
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
                className="w-full min-h-[42px] rounded-2xl border border-white/10 bg-white/[0.04] pl-10 pr-10 py-2.5 text-base sm:text-sm text-ivory-bright placeholder:text-slate-400 focus:border-amber-gold/50 focus:outline-none"
              />
              {visualQuery && (
                <button
                  type="button"
                  onClick={() => setVisualQuery('')}
                  aria-label="Clear search"
                  className="absolute right-1 top-1/2 -translate-y-1/2 inline-flex h-9 w-9 items-center justify-center rounded-full text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>

            {/* Category Switcher + 1-Tap Screening Reel Shuffle */}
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
                          setVisualType(nextCat);
                          setVisualLimit(24);
                          updateUrlParams({ tab: 'visuals', cat: nextCat });
                          e.currentTarget.parentElement
                            ?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
                            [nextIdx]?.focus();
                        }
                      }}
                      onClick={() => {
                        triggerHaptic('selection');
                        setVisualType(cat);
                        setVisualLimit(24);
                        updateUrlParams({ tab: 'visuals', cat });
                      }}
                      className={`min-h-[36px] rounded-full px-3.5 py-1.5 leading-none transition-colors cursor-pointer ${
                        active
                          ? 'bg-matte-ivory text-obsidian-950'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {cat === 'live' ? 'Live' : 'Music Videos'}
                    </button>
                  );
                })}
              </div>

              {filteredVisuals.length > 0 && (
                <button
                  type="button"
                  onClick={handleStartScreeningReel}
                  className="inline-flex min-h-[38px] items-center gap-1.5 rounded-full border border-amber-gold/35 bg-amber-gold/12 px-3.5 py-2 text-[11px] leading-none font-bold text-amber-gold hover:bg-amber-gold/20 active:scale-95 transition-all cursor-pointer"
                >
                  <Shuffle className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Screening Reel</span>
                </button>
              )}
            </div>

            {/* Genre Filter Pills */}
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
                      setVisualGenre(g);
                      setVisualLimit(24);
                      updateUrlParams({
                        tab: 'visuals',
                        cat: visualType,
                        genre: g === 'All' ? null : g,
                      });
                    }}
                    className={`min-h-[36px] rounded-full px-3 py-1.5 text-[11px] leading-none font-bold whitespace-nowrap flex-shrink-0 border transition-colors cursor-pointer ${
                      active
                        ? 'bg-amber-gold/18 text-amber-gold border-amber-gold/50'
                        : 'bg-white/[0.04] text-slate-300 border-white/10 hover:text-white hover:bg-white/[0.08]'
                    }`}
                  >
                    {g}
                  </button>
                );
              })}
            </div>
          </div>

          {/* Loading Skeleton / Error Retry / Empty State / Native 16:9 Visuals Grid */}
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
                className="inline-flex min-h-[40px] items-center gap-2 rounded-full bg-matte-ivory px-4 py-2 text-xs font-extrabold text-obsidian-950 hover:bg-amber-gold transition-colors cursor-pointer"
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
                  setVisualGenre('All');
                  updateUrlParams({ tab: 'visuals', cat: visualType, genre: null });
                }}
                className="inline-flex min-h-[40px] items-center rounded-full bg-matte-ivory px-4 py-2 text-xs font-extrabold text-obsidian-950 hover:bg-amber-gold transition-colors cursor-pointer"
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
                    className="group text-left space-y-2 cursor-pointer"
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
                            img.src = '/assets/logo.png?v=6';
                          }
                        }}
                        className="h-full w-full object-cover group-hover:scale-105 transition-transform duration-500"
                      />
                      <div className="pointer-events-none absolute inset-0 bg-gradient-to-t from-black/75 via-transparent to-transparent" />
                      <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                        <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-obsidian-950/70 border border-white/20 text-ivory-bright backdrop-blur-sm group-hover:scale-110 group-hover:bg-matte-ivory group-hover:text-obsidian-950 transition-all">
                          <Play className="h-4 w-4 fill-current ml-0.5" aria-hidden="true" />
                        </span>
                      </div>
                      {v.d && (
                        <span className="absolute bottom-2 right-2 rounded-md bg-black/80 px-1.5 py-0.5 text-[10px] font-mono font-bold text-white tabular-nums">
                          {v.d}
                        </span>
                      )}
                      {v.g && (
                        <span className="absolute bottom-2 left-2 rounded-full bg-black/70 border border-white/10 px-2 py-0.5 text-[10px] font-semibold text-amber-soft/95">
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
                <div className="text-center pt-2">
                  <button
                    type="button"
                    onClick={() => setVisualLimit((n) => n + 24)}
                    className="inline-flex min-h-[42px] items-center rounded-full border border-white/12 bg-white/[0.06] px-5 py-2.5 text-xs font-bold text-ivory-bright hover:bg-white/12 transition-colors cursor-pointer"
                  >
                    Load more ({filteredVisuals.length - visualLimit} remaining)
                  </button>
                </div>
              )}
            </>
          )}
        </Tabs.Content>
      </Tabs.Root>
    </div>
  );
}
