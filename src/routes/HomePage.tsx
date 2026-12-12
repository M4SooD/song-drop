import type { Track } from '@shared/types';
import {
  ChevronRight,
  Clock,
  Coffee,
  Disc3,
  Flame,
  Headphones,
  Heart,
  Moon,
  Pause,
  Play,
  Radio,
  RefreshCw,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { BlindListenCard } from '@/components/cards/BlindListenCard';
import { DailyPressingCard } from '@/components/cards/DailyPressingCard';
import {
  getActiveContextSpec,
  getEraSortKey,
  getPlaylistCoverThumbUrl,
  getPlaylistCoverUrl,
  getPrimaryRoom,
  getTrackCoverUrl,
  type HomeContextKey,
} from '@/data/homeContexts';
import { useCatalog, useVisuals } from '@/hooks/useCatalog';
import { useDragScroll } from '@/hooks/useDragScroll';
import { triggerHaptic } from '@/services/telegram';
import { useLibraryStore } from '@/stores/libraryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';
import {
  artistSpacedShuffle,
  getPrimaryArtistKey,
  isEraPlaylist,
  isGlobalTrack,
  sampleRandomTracks,
} from '@/workers/catalogEngine';

const STAGE_PILLS: Array<{
  key: HomeContextKey;
  label: string;
  icon: typeof Clock;
}> = [
  { key: 'auto', label: 'For This Hour', icon: Clock },
  { key: 'focus', label: 'Deep Focus', icon: Headphones },
  { key: 'coffee', label: 'Coffee & Calm', icon: Coffee },
  { key: 'drive', label: 'Night Drive', icon: Moon },
  { key: 'groove', label: 'Groove & Dance', icon: Disc3 },
  { key: 'jazz', label: 'Jazz & Soul', icon: Radio },
  { key: 'guitar', label: 'Guitar & Riff', icon: Flame },
];

function extractNumericMsgId(t: Track): number {
  const digits = String(t.message_id ?? '').replace(/\D/g, '');
  return digits ? Number.parseInt(digits, 10) : 0;
}

export function HomePage() {
  const navigate = useNavigate();
  const { catalog, isLoading } = useCatalog();
  const showToast = useUiStore((s) => s.showToast);
  const openCinema = useUiStore((s) => s.openCinema);

  const roomsDrag = useDragScroll<HTMLDivElement>();
  const cinemaDrag = useDragScroll<HTMLDivElement>();
  const erasDrag = useDragScroll<HTMLDivElement>();

  const [activeContext, setActiveContext] = useState<HomeContextKey>('auto');
  const [cinemaTab, setCinemaTab] = useState<'live' | 'videos'>('live');
  const [cinemaSeed, setCinemaSeed] = useState(() => Math.floor(Date.now() / 86_400_000));
  const [cinemaVisible, setCinemaVisible] = useState(false);
  const cinemaRef = useRef<HTMLDivElement | null>(null);

  const recentPlaylists = useLibraryStore((s) => s.recentPlaylists);
  const recordRecentPlaylist = useLibraryStore((s) => s.recordRecentPlaylist);
  const favorites = useLibraryStore((s) => s.favorites);
  const toggleFavorite = useLibraryStore((s) => s.toggleFavorite);

  const currentTrackId = usePlayerStore((s) => s.queue[s.currentIndex]?.id ?? null);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const sourceLabel = usePlayerStore((s) => s.sourceLabel);
  const playTracks = usePlayerStore((s) => s.playTracks);
  const togglePlay = usePlayerStore((s) => s.togglePlay);

  // Lazy IntersectionObserver for Screening Room visuals.json
  useEffect(() => {
    if (isLoading || cinemaVisible) return;
    const el = cinemaRef.current;
    if (!el) return;
    if (typeof IntersectionObserver === 'undefined') {
      setCinemaVisible(true);
      return;
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setCinemaVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '260px 0px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [cinemaVisible, isLoading]);

  const visualsQuery = useVisuals(cinemaVisible);

  const spec = useMemo(() => getActiveContextSpec(activeContext), [activeContext]);

  const stageRooms = useMemo(() => {
    if (!catalog) return [];
    return spec.rooms.filter((r) => (catalog.playlists[r] ?? 0) > 0);
  }, [catalog, spec]);

  const allRoomCount = useMemo(() => {
    if (!catalog) return 0;
    return Object.keys(catalog.playlists).filter(
      (p) => !isEraPlaylist(p) && (catalog.playlists[p] ?? 0) > 0,
    ).length;
  }, [catalog]);

  const eraPlaylists = useMemo(() => {
    if (!catalog) return [];
    return Object.keys(catalog.playlists)
      .filter((p) => isEraPlaylist(p) && (catalog.playlists[p] ?? 0) > 0)
      .sort((a, b) => getEraSortKey(b) - getEraSortKey(a));
  }, [catalog]);

  const jumpBackRooms = useMemo(() => {
    if (!catalog) return [];
    // Include user's own recently played rooms (including Persian rooms they chose)
    return recentPlaylists.filter((p) => (catalog.playlists[p] ?? 0) > 0).slice(0, 4);
  }, [catalog, recentPlaylists]);

  const freshPool32 = useMemo(() => {
    if (!catalog) return [];
    return catalog.tracks
      .filter(isGlobalTrack)
      .sort((a, b) => extractNumericMsgId(b) - extractNumericMsgId(a))
      .slice(0, 32);
  }, [catalog]);

  const freshDisplay4 = useMemo(() => {
    const diverse: Track[] = [];
    const seenArtists = new Set<string>();
    for (const t of freshPool32) {
      const key = getPrimaryArtistKey(t.artist);
      if (key && seenArtists.has(key)) continue;
      if (key) seenArtists.add(key);
      diverse.push(t);
      if (diverse.length >= 4) break;
    }
    return diverse.length ? diverse : freshPool32.slice(0, 4);
  }, [freshPool32]);

  const cinemaItems = useMemo(() => {
    const data = visualsQuery.data;
    if (!data) return [];
    const pool = cinemaTab === 'videos' ? data.videos : data.live;
    if (!pool.length) return [];
    const offset = (cinemaSeed * 6) % pool.length;
    const rotated = [...pool.slice(offset), ...pool.slice(0, offset)];
    return rotated.slice(0, 6);
  }, [visualsQuery.data, cinemaTab, cinemaSeed]);

  const totalVisuals =
    (visualsQuery.data?.live.length ?? 0) + (visualsQuery.data?.videos.length ?? 0);

  const isHeroPlaying = isPlaying && sourceLabel === spec.title;

  const handlePlayHero = () => {
    if (!catalog) return;
    if (sourceLabel === spec.title && usePlayerStore.getState().queue.length > 0) {
      void togglePlay();
      return;
    }
    triggerHaptic('medium');
    const roomSet = new Set(spec.rooms);
    const roomPool = catalog.tracks.filter(
      (t) => isGlobalTrack(t) && t.playlists.some((p) => roomSet.has(p)),
    );
    const globalPool = catalog.tracks.filter(isGlobalTrack);
    let queue: Track[];
    if (activeContext === 'auto' && roomPool.length >= 10) {
      const primary = sampleRandomTracks(roomPool, 42);
      const primaryIds = new Set(primary.map((t) => t.id));
      const wild = sampleRandomTracks(
        globalPool.filter((t) => !primaryIds.has(t.id)),
        18,
      );
      queue = artistSpacedShuffle([...primary, ...wild]);
    } else {
      queue = sampleRandomTracks(roomPool.length ? roomPool : globalPool, 60);
    }
    if (!queue.length) return;
    playTracks(queue, 0, { sourceLabel: spec.title });
    showToast(`Playing ${spec.title}`);
  };

  const handlePlayRoomDirectly = (roomName: string) => {
    if (!catalog) return;
    const roomTracks = catalog.tracks.filter((t) => !t.hidden && t.playlists.includes(roomName));
    if (!roomTracks.length) {
      showToast(`Loading ${roomName}…`);
      navigate(`/playlist/${encodeURIComponent(roomName)}`);
      return;
    }
    triggerHaptic('medium');
    recordRecentPlaylist(roomName);
    playTracks(roomTracks, 0, { sourceLabel: roomName, sourcePlaylist: roomName });
  };

  if (isLoading || !catalog) {
    return (
      <div className="space-y-6 animate-pulse" aria-busy="true">
        <div className="h-40 rounded-3xl bg-white/5" />
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {['sk-1', 'sk-2', 'sk-3', 'sk-4'].map((k) => (
            <div key={k} className="aspect-square rounded-2xl bg-white/5" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-7 sm:space-y-9">
      {/* 1. Jump Back In (Returning Listeners Only) */}
      {jumpBackRooms.length > 0 && (
        <section aria-label="Jump Back In" className="space-y-2.5">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
            Jump Back In
          </span>
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-2.5">
            {jumpBackRooms.map((pl) => {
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
                  className="group flex items-center justify-between gap-2 rounded-2xl border border-white/10 bg-white/[0.04] hover:bg-white/[0.08] hover:border-white/20 p-1.5 sm:p-2 cursor-pointer transition-all"
                >
                  <div className="flex items-center gap-2.5 min-w-0 flex-1">
                    <img
                      loading="lazy"
                      decoding="async"
                      width={48}
                      height={48}
                      src={getPlaylistCoverThumbUrl(cfg?.cover)}
                      alt={pl}
                      className="h-11 w-11 sm:h-12 sm:w-12 rounded-xl object-cover flex-shrink-0 bg-obsidian-800"
                    />
                    <div className="min-w-0 flex-1">
                      <h4 className="text-[11px] sm:text-xs font-bold text-white group-hover:text-amber-gold leading-tight line-clamp-2">
                        {pl}
                      </h4>
                      <p className="text-[10px] text-slate-400 truncate mt-0.5">{count} tracks</p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      handlePlayRoomDirectly(pl);
                    }}
                    aria-label={`Play ${pl}`}
                    className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-matte-ivory/90 text-obsidian-950 opacity-90 sm:opacity-0 sm:group-hover:opacity-100 transition-all flex-shrink-0 cursor-pointer"
                  >
                    <Play className="h-3.5 w-3.5 fill-current ml-0.5" aria-hidden="true" />
                  </button>
                </div>
              );
            })}
          </div>
        </section>
      )}

      {/* 2. Context Switcher + Editorial Hero Spotlight + Curated Rooms Rail */}
      <section aria-label="Listening Context" className="space-y-4">
        <div
          role="tablist"
          aria-label="Listening Context"
          className="flex items-center gap-2 overflow-x-auto hide-scrollbar fade-edges-x pr-5 pb-0.5"
        >
          {STAGE_PILLS.map(({ key, label, icon: Icon }) => {
            const active = activeContext === key;
            return (
              <button
                key={key}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => {
                  triggerHaptic('selection');
                  setActiveContext(key);
                }}
                className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-2 text-xs font-bold whitespace-nowrap flex-shrink-0 border transition-all cursor-pointer ${
                  active
                    ? 'bg-matte-ivory text-obsidian-950 border-matte-ivory shadow-sm'
                    : 'bg-white/[0.04] text-slate-300 border-white/10 hover:bg-white/[0.08] hover:text-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>

        {/* Living Hero Spotlight */}
        <div
          role="button"
          tabIndex={0}
          onClick={handlePlayHero}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              handlePlayHero();
            }
          }}
          className="group relative overflow-hidden rounded-3xl border border-white/10 p-6 sm:p-8 flex items-center justify-between gap-4 cursor-pointer transition-colors hover:border-amber-gold/30"
          style={{
            background:
              'radial-gradient(circle at 90% 10%, rgba(246, 184, 86, 0.16), transparent 52%), linear-gradient(135deg, #131622 0%, #0a0c12 100%)',
          }}
        >
          <svg
            className="pointer-events-none select-none absolute -right-8 -top-10 h-64 w-64 text-matte-ivory opacity-[0.06]"
            viewBox="0 0 240 240"
            fill="none"
            aria-hidden="true"
          >
            <circle cx="120" cy="120" r="108" stroke="currentColor" strokeWidth="1.5" />
            <circle cx="120" cy="120" r="84" stroke="currentColor" strokeWidth="1.5" />
            <circle cx="120" cy="120" r="60" stroke="currentColor" strokeWidth="1.5" />
            <circle cx="120" cy="120" r="36" stroke="currentColor" strokeWidth="1.5" />
          </svg>

          <div className="space-y-2 relative z-10 min-w-0">
            <div className="inline-flex items-center gap-2 rounded-full border border-white/12 bg-white/[0.06] px-3 py-1 text-[10px] font-bold uppercase tracking-widest text-amber-soft">
              <span
                className={`h-1.5 w-1.5 rounded-full bg-amber-gold ${isHeroPlaying ? 'animate-pulse' : ''}`}
              />
              <span>{isHeroPlaying ? `${spec.eyebrow} · Live` : spec.eyebrow}</span>
            </div>
            <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-white">
              {spec.title}
            </h1>
            <p className="text-xs sm:text-sm text-slate-300 max-w-md font-medium leading-relaxed">
              {spec.sub}
            </p>
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              handlePlayHero();
            }}
            aria-label={isHeroPlaying ? 'Pause current session' : 'Play current session'}
            className={`relative z-10 inline-flex h-14 w-14 flex-shrink-0 items-center justify-center rounded-full bg-amber-gold text-obsidian-950 shadow-xl hover:brightness-105 active:scale-95 transition-all cursor-pointer ${
              isHeroPlaying ? 'ring-4 ring-amber-gold/25' : ''
            }`}
          >
            {isHeroPlaying ? (
              <Pause className="h-6 w-6 fill-current" aria-hidden="true" />
            ) : (
              <Play className="h-6 w-6 fill-current ml-0.5" aria-hidden="true" />
            )}
          </button>
        </div>

        {/* Curated Rooms Horizontal Rail */}
        <div className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm sm:text-base font-extrabold text-white tracking-tight truncate">
              {activeContext === 'auto' ? 'Curated for Right Now' : `${spec.eyebrow} Rooms`}
            </h2>
            <button
              type="button"
              onClick={() => navigate('/vault?tab=rooms')}
              className="inline-flex items-center gap-1 py-1 text-xs font-semibold text-slate-400 hover:text-white transition-colors whitespace-nowrap cursor-pointer"
            >
              <span>All {allRoomCount} Rooms</span>
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>

          <div
            ref={roomsDrag.ref}
            {...roomsDrag.dragHandlers}
            className="flex gap-3 overflow-x-auto hide-scrollbar fade-edges-x pr-5 min-h-[206px]"
          >
            {stageRooms.map((pl, idx) => {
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
                  className="group w-36 sm:w-44 flex-shrink-0 cursor-pointer space-y-2"
                >
                  <div className="relative aspect-square overflow-hidden rounded-2xl border border-white/10 bg-obsidian-800 shadow-lg">
                    <img
                      src={getPlaylistCoverThumbUrl(cfg?.cover)}
                      width={400}
                      height={400}
                      decoding="async"
                      loading={idx < 3 ? 'eager' : 'lazy'}
                      fetchPriority={idx < 3 ? 'high' : 'auto'}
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
                        handlePlayRoomDirectly(pl);
                      }}
                      aria-label={`Play ${pl}`}
                      className="absolute bottom-2.5 right-2.5 inline-flex h-10 w-10 items-center justify-center rounded-full bg-matte-ivory text-obsidian-950 shadow-xl opacity-90 sm:opacity-0 sm:translate-y-1 sm:group-hover:opacity-100 sm:group-hover:translate-y-0 transition-all cursor-pointer"
                    >
                      <Play className="h-4 w-4 fill-current ml-0.5" aria-hidden="true" />
                    </button>
                  </div>
                  <div className="px-0.5">
                    <div className="text-xs font-bold text-white group-hover:text-amber-gold truncate transition-colors">
                      {pl}
                    </div>
                    <div className="text-[10px] text-slate-400 mt-0.5">{count} tracks</div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* 2.5. The Daily Pressing (Editorial Vinyl Liner-Note Card) */}
      <DailyPressingCard catalog={catalog} />

      {/* 3. Fresh Drops (Diverse 4 Cards + Full 32-Track Queue) */}
      <section aria-label="Fresh Drops" className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="text-sm sm:text-base font-extrabold text-white tracking-tight">
            Fresh Drops
          </h2>
          <button
            type="button"
            onClick={() => {
              if (!freshPool32.length) return;
              triggerHaptic('medium');
              playTracks(freshPool32, 0, { sourceLabel: 'Fresh Drops' });
              showToast(`Playing ${freshPool32.length} Fresh Drops`);
            }}
            className="inline-flex items-center gap-1 py-1 text-xs font-semibold text-slate-400 hover:text-white transition-colors cursor-pointer"
          >
            <span>Play queue</span>
            <Play className="h-3 w-3 fill-current" aria-hidden="true" />
          </button>
        </div>

        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
          {freshDisplay4.map((t) => {
            const active = currentTrackId === t.id;
            const fav = favorites.includes(t.id);
            const room = getPrimaryRoom(t) || String(t.year || '');
            return (
              <div
                key={t.id}
                role="button"
                tabIndex={0}
                onClick={() => {
                  const idx = freshPool32.findIndex((x) => x.id === t.id);
                  playTracks(freshPool32, Math.max(idx, 0), { sourceLabel: 'Fresh Drops' });
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' || e.key === ' ') {
                    e.preventDefault();
                    const idx = freshPool32.findIndex((x) => x.id === t.id);
                    playTracks(freshPool32, Math.max(idx, 0), { sourceLabel: 'Fresh Drops' });
                  }
                }}
                className={`group flex items-center gap-3 rounded-2xl border p-2.5 cursor-pointer transition-colors ${
                  active
                    ? 'border-amber-gold/35 bg-amber-gold/[0.06]'
                    : 'border-white/8 bg-white/[0.03] hover:bg-white/[0.07] hover:border-white/15'
                }`}
              >
                <img
                  loading="lazy"
                  decoding="async"
                  width={44}
                  height={44}
                  src={getTrackCoverUrl(t)}
                  alt={t.title}
                  className="h-11 w-11 rounded-xl object-cover flex-shrink-0 border border-white/10 bg-obsidian-800"
                />
                <div className="min-w-0 flex-1">
                  <div
                    className={`text-xs sm:text-[13px] font-bold truncate transition-colors ${
                      active ? 'text-amber-gold' : 'text-white group-hover:text-amber-gold'
                    }`}
                  >
                    {t.title}
                  </div>
                  <div className="text-[11px] text-slate-400 truncate mt-0.5">
                    {t.artist}
                    {room ? ` · ${room}` : ''}
                  </div>
                </div>
                <span className="hidden sm:inline text-[11px] font-mono text-slate-500">
                  {t.duration_formatted}
                </span>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    triggerHaptic('light');
                    toggleFavorite(t.id);
                  }}
                  aria-label={`Like ${t.title}`}
                  className="inline-flex h-8 w-8 items-center justify-center rounded-full text-slate-400 hover:text-rose-400 transition-colors flex-shrink-0 cursor-pointer"
                >
                  <Heart
                    className={`h-3.5 w-3.5 ${fav ? 'fill-current text-rose-400' : ''}`}
                    aria-hidden="true"
                  />
                </button>
              </div>
            );
          })}
        </div>
      </section>

      {/* 4. Screening Room (Lazy IntersectionObserver, Zero Channel Names) */}
      <section ref={cinemaRef} aria-label="Screening Room" className="space-y-3 home-defer-section">
        <div className="flex items-center justify-between gap-2 flex-wrap">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="text-sm sm:text-base font-extrabold text-white tracking-tight">
              Screening Room
            </h2>
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                setCinemaSeed((s) => s + 1);
              }}
              aria-label="Show different videos"
              className="inline-flex h-7 w-7 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-400 hover:bg-white/10 hover:text-white transition-all cursor-pointer"
            >
              <RefreshCw className="h-3 w-3" aria-hidden="true" />
            </button>
          </div>
          <div className="flex items-center gap-2.5">
            <div
              role="tablist"
              aria-label="Screening Room Category"
              className="inline-flex rounded-full border border-white/10 bg-white/[0.04] p-0.5 text-[11px] font-bold"
            >
              <button
                type="button"
                role="tab"
                aria-selected={cinemaTab === 'live'}
                onClick={() => setCinemaTab('live')}
                className={`rounded-full px-3 py-1 transition-colors cursor-pointer ${
                  cinemaTab === 'live'
                    ? 'bg-matte-ivory text-obsidian-950'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Live
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={cinemaTab === 'videos'}
                onClick={() => setCinemaTab('videos')}
                className={`rounded-full px-3 py-1 transition-colors cursor-pointer ${
                  cinemaTab === 'videos'
                    ? 'bg-matte-ivory text-obsidian-950'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                Music Videos
              </button>
            </div>
            <button
              type="button"
              onClick={() => navigate('/vault?tab=visuals')}
              className="inline-flex items-center gap-1 py-1 text-xs font-semibold text-slate-400 hover:text-white transition-colors whitespace-nowrap cursor-pointer"
            >
              <span>{totalVisuals > 0 ? `All ${totalVisuals}` : 'All Visuals'}</span>
              <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
            </button>
          </div>
        </div>

        <div
          ref={cinemaDrag.ref}
          {...cinemaDrag.dragHandlers}
          className="flex gap-3 overflow-x-auto hide-scrollbar fade-edges-x pr-5 min-h-[176px]"
        >
          {cinemaItems.length === 0
            ? ['sk-a', 'sk-b', 'sk-c', 'sk-d'].map((skKey) => (
                <div key={skKey} className="w-60 sm:w-64 flex-shrink-0 space-y-2 animate-pulse">
                  <div className="aspect-video rounded-2xl border border-white/8 bg-white/[0.04]" />
                  <div className="h-3 w-3/4 rounded bg-white/[0.06]" />
                </div>
              ))
            : cinemaItems.map((v, idx) => (
                <button
                  type="button"
                  key={v.id}
                  onClick={() => {
                    triggerHaptic('light');
                    openCinema(cinemaItems, idx, cinemaTab);
                  }}
                  className="group w-60 sm:w-64 flex-shrink-0 space-y-1.5 text-left cursor-pointer"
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
                        {cinemaTab === 'videos' ? 'FILM' : 'LIVE'}
                      </span>
                      {v.d && <span className="rounded-full bg-black/65 px-2 py-0.5">{v.d}</span>}
                    </div>
                    <div className="absolute inset-0 flex items-center justify-center">
                      <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-black/60 border border-white/20 text-white group-hover:bg-amber-gold group-hover:text-obsidian-950 transition-colors">
                        <Play className="h-4 w-4 fill-current ml-0.5" aria-hidden="true" />
                      </span>
                    </div>
                  </div>
                  <div className="text-xs font-bold text-white group-hover:text-amber-gold line-clamp-1 px-0.5 transition-colors">
                    {v.t}
                  </div>
                </button>
              ))}
        </div>
      </section>

      {/* 5. By Era Strip */}
      <section aria-label="By Era" className="space-y-2.5 home-defer-section">
        <div className="flex items-center justify-between">
          <h2 className="text-sm sm:text-base font-extrabold text-white tracking-tight">By Era</h2>
          <button
            type="button"
            onClick={() => navigate('/vault?tab=eras')}
            className="inline-flex items-center gap-1 py-1 text-xs font-semibold text-slate-400 hover:text-white transition-colors cursor-pointer"
          >
            <span>All Eras</span>
            <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        <div
          ref={erasDrag.ref}
          {...erasDrag.dragHandlers}
          className="flex gap-3 overflow-x-auto hide-scrollbar fade-edges-x pr-5 py-1"
        >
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
                className="group w-28 sm:w-32 flex-shrink-0 cursor-pointer space-y-1.5 text-left"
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
                      handlePlayRoomDirectly(pl);
                    }}
                    aria-label={`Play ${pl}`}
                    className="absolute bottom-2 right-2 inline-flex h-8 w-8 items-center justify-center rounded-full bg-matte-ivory text-obsidian-950 shadow-lg opacity-90 sm:opacity-0 sm:translate-y-1 sm:group-hover:opacity-100 sm:group-hover:translate-y-0 transition-all cursor-pointer"
                  >
                    <Play className="h-3.5 w-3.5 fill-current ml-0.5" aria-hidden="true" />
                  </button>
                </div>
                <div className="px-0.5">
                  <div className="text-xs font-bold text-white group-hover:text-amber-gold truncate transition-colors">
                    {pl}
                  </div>
                  <div className="text-[10px] text-slate-400">{count} tracks</div>
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* 6. Closing Ritual: Blind Listen */}
      <BlindListenCard catalog={catalog} />
    </div>
  );
}
