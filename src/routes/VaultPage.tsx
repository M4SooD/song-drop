import * as Tabs from '@radix-ui/react-tabs';
import { Play, Search, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { getEraSortKey, getPlaylistCoverThumbUrl, getPlaylistCoverUrl } from '@/data/homeContexts';
import { useCatalog, useVisuals } from '@/hooks/useCatalog';
import { triggerHaptic } from '@/services/telegram';
import { useLibraryStore } from '@/stores/libraryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';
import { foldSearchText, isEraPlaylist } from '@/workers/catalogEngine';

type VaultTab = 'collections' | 'rooms' | 'eras' | 'visuals';

const VISUAL_GENRES = [
  'All',
  'Indie & Alt',
  'Hip-Hop & R&B',
  'Pop & Electronic',
  'Rock & Metal',
  'Jazz, Soul & Folk',
] as const;

export function VaultPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const initialTab = (searchParams.get('tab') as VaultTab | null) ?? 'collections';
  const initialCat = searchParams.get('cat') === 'videos' ? 'videos' : 'live';
  const initialGenre = searchParams.get('genre') ?? 'All';
  const [activeTab, setActiveTab] = useState<VaultTab>(
    ['collections', 'rooms', 'eras', 'visuals'].includes(initialTab) ? initialTab : 'collections',
  );
  const [roomColFilter, setRoomColFilter] = useState('All');
  const [visualType, setVisualType] = useState<'live' | 'videos'>(initialCat);
  const [visualGenre, setVisualGenre] = useState<string>(
    (VISUAL_GENRES as readonly string[]).includes(initialGenre) ? initialGenre : 'All',
  );
  const [visualQuery, setVisualQuery] = useState('');
  const [visualLimit, setVisualLimit] = useState(24);

  // Sync URL query params (e.g. clicking a Genre pill inside CinemaModal while already on /vault)
  useEffect(() => {
    const tabParam = searchParams.get('tab') as VaultTab | null;
    if (tabParam && ['collections', 'rooms', 'eras', 'visuals'].includes(tabParam)) {
      setActiveTab(tabParam);
    }
    const catParam = searchParams.get('cat');
    if (catParam === 'live' || catParam === 'videos') {
      setVisualType(catParam);
    }
    const genreParam = searchParams.get('genre');
    if (genreParam && (VISUAL_GENRES as readonly string[]).includes(genreParam)) {
      setVisualGenre(genreParam);
      setVisualLimit(24);
    }
  }, [searchParams]);

  const { catalog, isLoading } = useCatalog();
  const visualsQuery = useVisuals(activeTab === 'visuals');
  const playTracks = usePlayerStore((s) => s.playTracks);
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
    if (roomColFilter === 'All' || !catalog) return allRooms;
    const colRooms = new Set(catalog.collections[roomColFilter]?.playlists ?? []);
    return allRooms.filter((r) => colRooms.has(r));
  }, [allRooms, roomColFilter, catalog]);

  const eraPlaylists = useMemo(() => {
    if (!catalog) return [];
    return Object.keys(catalog.playlists)
      .filter((p) => isEraPlaylist(p) && (catalog.playlists[p] ?? 0) > 0)
      .sort((a, b) => getEraSortKey(b) - getEraSortKey(a));
  }, [catalog]);

  const filteredVisuals = useMemo(() => {
    const data = visualsQuery.data;
    if (!data) return [];
    const pool = visualType === 'videos' ? data.videos : data.live;
    const q = foldSearchText(visualQuery);
    return pool.filter((v) => {
      if (visualGenre !== 'All' && (v.g || '') !== visualGenre) return false;
      if (q && !foldSearchText(v.t).includes(q)) return false;
      return true;
    });
  }, [visualsQuery.data, visualType, visualGenre, visualQuery]);

  const handlePlayRoom = (roomName: string) => {
    if (!catalog) return;
    const tracks = catalog.tracks.filter((t) => !t.hidden && t.playlists.includes(roomName));
    if (!tracks.length) {
      navigate(`/playlist/${encodeURIComponent(roomName)}`);
      return;
    }
    triggerHaptic('medium');
    recordRecentPlaylist(roomName);
    playTracks(tracks, 0, { sourceLabel: roomName, sourcePlaylist: roomName });
    showToast(`Playing ${roomName}`);
  };

  if (isLoading || !catalog) {
    return <div className="h-64 rounded-3xl bg-white/5 animate-pulse" />;
  }

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-xl sm:text-2xl font-black tracking-tight text-white">Sound Vault</h1>
        <p className="text-xs text-slate-400">
          {collectionEntries.length} collections · {allRooms.length} listening rooms ·{' '}
          {eraPlaylists.length} sonic eras
        </p>
      </div>

      <Tabs.Root
        value={activeTab}
        onValueChange={(v) => {
          const next = v as VaultTab;
          setActiveTab(next);
          setSearchParams(next === 'collections' ? {} : { tab: next }, { replace: true });
          triggerHaptic('selection');
        }}
        className="space-y-5"
      >
        <Tabs.List className="grid grid-cols-4 rounded-full border border-white/10 bg-white/[0.04] p-1 gap-1">
          {(
            [
              ['collections', 'Collections'],
              ['rooms', 'Rooms'],
              ['eras', 'Eras'],
              ['visuals', 'Visuals'],
            ] as const
          ).map(([val, label]) => (
            <Tabs.Trigger
              key={val}
              value={val}
              className="rounded-full py-2 text-xs font-bold text-slate-400 data-[state=active]:bg-matte-ivory data-[state=active]:text-obsidian-950 transition-all cursor-pointer"
            >
              {label}
            </Tabs.Trigger>
          ))}
        </Tabs.List>

        {/* Subtab 1: Collections */}
        <Tabs.Content value="collections" className="space-y-5">
          {collectionEntries.map(([colName, col]) => {
            const colRooms = col.playlists.filter((p) => (catalog.playlists[p] ?? 0) > 0);
            if (!colRooms.length) return null;
            return (
              <section key={colName} className="space-y-2.5">
                <div className="flex items-baseline justify-between gap-2">
                  <div>
                    <h2 className="text-sm sm:text-base font-extrabold text-white">{colName}</h2>
                    {col.subtitle && <p className="text-[11px] text-slate-400">{col.subtitle}</p>}
                  </div>
                  <span className="text-[11px] font-mono text-slate-500">
                    {colRooms.length} rooms
                  </span>
                </div>
                <div className="flex gap-3 overflow-x-auto hide-scrollbar fade-edges-x pr-5">
                  {colRooms.map((pl) => {
                    const cfg = catalog.playlist_config[pl];
                    const count = catalog.playlists[pl] ?? 0;
                    return (
                      <div
                        key={pl}
                        role="button"
                        tabIndex={0}
                        onClick={() => navigate(`/playlist/${encodeURIComponent(pl)}`)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            navigate(`/playlist/${encodeURIComponent(pl)}`);
                          }
                        }}
                        className="group w-36 sm:w-40 flex-shrink-0 cursor-pointer space-y-1.5"
                      >
                        <div className="relative aspect-square overflow-hidden rounded-2xl border border-white/10 bg-obsidian-800">
                          <img
                            loading="lazy"
                            decoding="async"
                            width={400}
                            height={400}
                            src={getPlaylistCoverThumbUrl(cfg?.cover)}
                            alt={pl}
                            onError={(e) => {
                              const img = e.currentTarget;
                              if (!img.dataset.triedFull) {
                                img.dataset.triedFull = '1';
                                img.src = getPlaylistCoverUrl(cfg?.cover);
                              }
                            }}
                            className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                          />
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handlePlayRoom(pl);
                            }}
                            aria-label={`Play ${pl}`}
                            className="absolute bottom-2 right-2 inline-flex h-9 w-9 items-center justify-center rounded-full bg-matte-ivory text-obsidian-950 shadow-xl opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 transition-all cursor-pointer"
                          >
                            <Play className="h-4 w-4 fill-current ml-0.5" aria-hidden="true" />
                          </button>
                        </div>
                        <div className="px-0.5">
                          <div className="text-xs font-bold text-white group-hover:text-amber-gold truncate">
                            {pl}
                          </div>
                          <div className="text-[10px] text-slate-400">{count} tracks</div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </Tabs.Content>

        {/* Subtab 2: All 45 Rooms */}
        <Tabs.Content value="rooms" className="space-y-4">
          <div className="flex gap-2 overflow-x-auto hide-scrollbar fade-edges-x pr-4">
            {['All', ...collectionEntries.map(([name]) => name)].map((cName) => (
              <button
                key={cName}
                type="button"
                onClick={() => setRoomColFilter(cName)}
                className={`rounded-full px-3 py-1.5 text-xs font-bold whitespace-nowrap border transition-colors cursor-pointer ${
                  roomColFilter === cName
                    ? 'bg-amber-gold text-obsidian-950 border-amber-gold'
                    : 'bg-white/[0.04] text-slate-300 border-white/10 hover:text-white'
                }`}
              >
                {cName}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3.5">
            {filteredRooms.map((pl) => {
              const cfg = catalog.playlist_config[pl];
              const count = catalog.playlists[pl] ?? 0;
              return (
                <div
                  key={pl}
                  role="button"
                  tabIndex={0}
                  onClick={() => navigate(`/playlist/${encodeURIComponent(pl)}`)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      navigate(`/playlist/${encodeURIComponent(pl)}`);
                    }
                  }}
                  className="group cursor-pointer space-y-2"
                >
                  <div className="relative aspect-square overflow-hidden rounded-2xl border border-white/10 bg-obsidian-800">
                    <img
                      loading="lazy"
                      decoding="async"
                      width={400}
                      height={400}
                      src={getPlaylistCoverThumbUrl(cfg?.cover)}
                      alt={pl}
                      className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                    />
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handlePlayRoom(pl);
                      }}
                      aria-label={`Play ${pl}`}
                      className="absolute bottom-2.5 right-2.5 inline-flex h-10 w-10 items-center justify-center rounded-full bg-matte-ivory text-obsidian-950 shadow-xl opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 transition-all cursor-pointer"
                    >
                      <Play className="h-4 w-4 fill-current ml-0.5" aria-hidden="true" />
                    </button>
                  </div>
                  <div className="px-0.5">
                    <div className="text-xs sm:text-sm font-bold text-white group-hover:text-amber-gold truncate">
                      {pl}
                    </div>
                    <div className="text-[11px] text-slate-400">{count} tracks</div>
                  </div>
                </div>
              );
            })}
          </div>
        </Tabs.Content>

        {/* Subtab 3: 20 Sonic Eras */}
        <Tabs.Content value="eras">
          <div className="grid grid-cols-2 sm:grid-cols-4 lg:grid-cols-5 gap-3.5">
            {eraPlaylists.map((pl) => {
              const cfg = catalog.playlist_config[pl];
              const count = catalog.playlists[pl] ?? 0;
              return (
                <div
                  key={pl}
                  role="button"
                  tabIndex={0}
                  onClick={() => navigate(`/playlist/${encodeURIComponent(pl)}`)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' || e.key === ' ') {
                      e.preventDefault();
                      navigate(`/playlist/${encodeURIComponent(pl)}`);
                    }
                  }}
                  className="group cursor-pointer space-y-2"
                >
                  <div className="relative aspect-square overflow-hidden rounded-2xl border border-white/10 bg-obsidian-800">
                    <img
                      loading="lazy"
                      decoding="async"
                      width={400}
                      height={400}
                      src={getPlaylistCoverThumbUrl(cfg?.cover)}
                      alt={pl}
                      className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                    />
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handlePlayRoom(pl);
                      }}
                      aria-label={`Play ${pl}`}
                      className="absolute bottom-2 right-2 inline-flex h-9 w-9 items-center justify-center rounded-full bg-matte-ivory text-obsidian-950 shadow-xl opacity-0 translate-y-1 group-hover:opacity-100 group-hover:translate-y-0 transition-all cursor-pointer"
                    >
                      <Play className="h-4 w-4 fill-current ml-0.5" aria-hidden="true" />
                    </button>
                  </div>
                  <div className="px-0.5">
                    <div className="text-xs sm:text-sm font-bold text-white group-hover:text-amber-gold truncate">
                      {pl}
                    </div>
                    <div className="text-[11px] text-slate-400">{count} tracks</div>
                  </div>
                </div>
              );
            })}
          </div>
        </Tabs.Content>

        {/* Subtab 4: Screening Room Visuals Archive (656 items, zero channel names) */}
        <Tabs.Content value="visuals" className="space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="relative flex-1">
              <Search
                className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                aria-hidden="true"
              />
              <input
                type="text"
                value={visualQuery}
                onChange={(e) => {
                  setVisualQuery(e.target.value);
                  setVisualLimit(24);
                }}
                placeholder="Search artist or live performance…"
                className="w-full rounded-2xl border border-white/10 bg-white/[0.04] py-2.5 pl-10 pr-9 text-xs text-white placeholder:text-slate-500 focus:border-amber-gold/50 focus:outline-none"
              />
              {visualQuery && (
                <button
                  type="button"
                  onClick={() => setVisualQuery('')}
                  aria-label="Clear visuals search"
                  className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              )}
            </div>

            <div className="inline-flex rounded-full border border-white/10 bg-white/[0.04] p-0.5 text-xs font-bold self-start sm:self-auto">
              <button
                type="button"
                onClick={() => {
                  setVisualType('live');
                  setVisualLimit(24);
                }}
                className={`rounded-full px-3.5 py-1.5 transition-colors cursor-pointer ${
                  visualType === 'live'
                    ? 'bg-matte-ivory text-obsidian-950'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Live ({visualsQuery.data?.live.length ?? 0})
              </button>
              <button
                type="button"
                onClick={() => {
                  setVisualType('videos');
                  setVisualLimit(24);
                }}
                className={`rounded-full px-3.5 py-1.5 transition-colors cursor-pointer ${
                  visualType === 'videos'
                    ? 'bg-matte-ivory text-obsidian-950'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Music Videos ({visualsQuery.data?.videos.length ?? 0})
              </button>
            </div>
          </div>

          <div className="flex gap-2 overflow-x-auto hide-scrollbar fade-edges-x pr-4">
            {VISUAL_GENRES.map((g) => (
              <button
                key={g}
                type="button"
                onClick={() => {
                  setVisualGenre(g);
                  setVisualLimit(24);
                }}
                className={`rounded-full px-3 py-1 text-xs font-bold whitespace-nowrap border transition-colors cursor-pointer ${
                  visualGenre === g
                    ? 'bg-amber-gold text-obsidian-950 border-amber-gold'
                    : 'bg-white/[0.04] text-slate-300 border-white/10 hover:text-white'
                }`}
              >
                {g}
              </button>
            ))}
          </div>

          <p className="text-[11px] text-slate-400">
            Showing {Math.min(visualLimit, filteredVisuals.length)} of {filteredVisuals.length}{' '}
            screenings
          </p>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-4">
            {filteredVisuals.slice(0, visualLimit).map((v, idx) => (
              <button
                key={v.id}
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  openCinema(filteredVisuals, idx, visualType);
                }}
                className="group text-left space-y-1.5 cursor-pointer"
              >
                <div className="relative aspect-video overflow-hidden rounded-2xl border border-white/10 bg-obsidian-800">
                  <img
                    loading="lazy"
                    decoding="async"
                    width={480}
                    height={270}
                    src={`https://i.ytimg.com/vi/${encodeURIComponent(v.id)}/hqdefault.jpg`}
                    alt={v.t}
                    className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                  />
                  <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-black/20" />
                  <div className="absolute top-2 inset-x-2 flex items-center justify-between text-[9px] font-mono font-bold text-white">
                    <span className="rounded-full bg-black/65 px-2 py-0.5 tracking-widest">
                      {visualType === 'videos' ? 'FILM' : 'LIVE'}
                    </span>
                    {v.d && <span className="rounded-full bg-black/65 px-2 py-0.5">{v.d}</span>}
                  </div>
                </div>
                <div className="text-xs font-bold text-white group-hover:text-amber-gold line-clamp-1 px-0.5">
                  {v.t}
                </div>
              </button>
            ))}
          </div>

          {visualLimit < filteredVisuals.length && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                onClick={() => setVisualLimit((n) => n + 24)}
                className="rounded-full border border-white/12 bg-white/10 hover:bg-white/20 px-5 py-2 text-xs font-bold text-white transition-colors cursor-pointer"
              >
                Load More Screenings
              </button>
            </div>
          )}
        </Tabs.Content>
      </Tabs.Root>
    </div>
  );
}
