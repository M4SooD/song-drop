import type { Track } from '@shared/types';
import { ChevronRight, Heart, Pause, Play, RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { BlindListenCard } from '@/components/cards/BlindListenCard';
import { DailyPressingCard } from '@/components/cards/DailyPressingCard';
import { RoomCard } from '@/components/cards/RoomCard';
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
import { audioEngine } from '@/services/audioEngine';
import type { buildHeroSession as BuildHeroSessionFn } from '@/services/heroSessionEngine';
import { triggerHaptic } from '@/services/telegram';
import { useLibraryStore } from '@/stores/libraryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';
import {
  formatArtistList,
  getPrimaryArtistKey,
  isEraPlaylist,
  isGlobalTrack,
} from '@/workers/catalogEngine';

const CINEMA_GENRES = [
  'All',
  'Indie & Alt',
  'Pop & Electronic',
  'Hip-Hop & R&B',
  'Rock & Metal',
  'Jazz, Soul & Folk',
] as const;

function getVisualArtistKey(title: string): string {
  const raw = title.split(/\s[-–:|]\s/)[0] ?? title;
  return raw.trim().toLowerCase().slice(0, 22);
}

const STAGE_PILLS: Array<{
  key: HomeContextKey;
  label: string;
}> = [
  { key: 'auto', label: 'This Hour' },
  { key: 'focus', label: 'Deep Focus' },
  { key: 'coffee', label: 'Coffee & Calm' },
  { key: 'drive', label: 'Night Drive' },
  { key: 'groove', label: 'Groove & Dance' },
  { key: 'jazz', label: 'Jazz & Soul' },
  { key: 'guitar', label: 'Guitar & Riff' },
];

const HERO_MOOD_THEMES: Record<HomeContextKey, { aura1: string; aura2: string; accent: string }> = {
  auto: { aura1: 'rgba(246,184,86,0.22)', aura2: 'rgba(99,102,241,0.14)', accent: '#f6b856' },
  focus: { aura1: 'rgba(148,163,184,0.20)', aura2: 'rgba(246,184,86,0.14)', accent: '#e4c08a' },
  coffee: { aura1: 'rgba(228,192,138,0.26)', aura2: 'rgba(180,120,60,0.15)', accent: '#e4c08a' },
  drive: { aura1: 'rgba(96,165,250,0.22)', aura2: 'rgba(246,184,86,0.15)', accent: '#93c5fd' },
  groove: { aura1: 'rgba(246,184,86,0.25)', aura2: 'rgba(236,72,153,0.14)', accent: '#f6b856' },
  jazz: { aura1: 'rgba(217,119,6,0.24)', aura2: 'rgba(228,192,138,0.14)', accent: '#f59e0b' },
  guitar: { aura1: 'rgba(248,113,113,0.22)', aura2: 'rgba(246,184,86,0.16)', accent: '#fca5a5' },
};

function parseFastMsgId(t: Track): number {
  const raw = t.message_id;
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  const n = Number(raw);
  if (Number.isFinite(n)) return n;
  const digits = String(raw ?? '').replace(/\D/g, '');
  return digits ? Number.parseInt(digits, 10) : 0;
}

/** O(N) single-pass top-K newest global tracks (zero 8,942-element regex sort on main thread) */
function pickTopFreshTracks(tracks: Track[], limit = 32): Track[] {
  const top: Array<{ track: Track; idNum: number }> = [];
  let minIdx = 0;
  for (let i = 0; i < tracks.length; i++) {
    const t = tracks[i];
    if (!t || !isGlobalTrack(t)) continue;
    const idNum = parseFastMsgId(t);
    if (top.length < limit) {
      top.push({ track: t, idNum });
      if (top.length === limit) {
        minIdx = 0;
        for (let j = 1; j < top.length; j++) {
          if ((top[j]?.idNum ?? 0) < (top[minIdx]?.idNum ?? 0)) minIdx = j;
        }
      }
    } else if (idNum > (top[minIdx]?.idNum ?? 0)) {
      top[minIdx] = { track: t, idNum };
      minIdx = 0;
      for (let j = 1; j < top.length; j++) {
        if ((top[j]?.idNum ?? 0) < (top[minIdx]?.idNum ?? 0)) minIdx = j;
      }
    }
  }
  top.sort((a, b) => b.idNum - a.idNum);
  return top.map((x) => x.track);
}

let cachedBuildHeroSession: typeof BuildHeroSessionFn | null = null;

export function HomePage() {
  const navigate = useNavigate();
  const { catalog, isLoading } = useCatalog();
  const showToast = useUiStore((s) => s.showToast);
  const openCinema = useUiStore((s) => s.openCinema);

  // Preload heroSessionEngine immediately on mount so Spin Session executes 100% synchronously on tap
  useEffect(() => {
    if (cachedBuildHeroSession) return;
    void import('@/services/heroSessionEngine')
      .then((m) => {
        cachedBuildHeroSession = m.buildHeroSession;
      })
      .catch(() => {});
  }, []);

  // Idle-warm the 1st focal cover thumb (~12KB WebP) of all 7 mood tabs for instant 0ms mood switches
  useEffect(() => {
    if (!catalog) return;
    const t = setTimeout(() => {
      for (const pill of STAGE_PILLS) {
        const firstRoom = getActiveContextSpec(pill.key).rooms.find(
          (r) => (catalog.playlists[r] ?? 0) > 0,
        );
        const cover = firstRoom ? catalog.playlist_config[firstRoom]?.cover : undefined;
        if (cover) {
          const img = new Image();
          img.decoding = 'async';
          img.src = getPlaylistCoverThumbUrl(cover);
        }
      }
    }, 1200);
    return () => clearTimeout(t);
  }, [catalog]);

  const pillsDrag = useDragScroll<HTMLDivElement>();
  const roomsDrag = useDragScroll<HTMLDivElement>();
  const cinemaDrag = useDragScroll<HTMLDivElement>();
  const erasDrag = useDragScroll<HTMLDivElement>();

  const activeContext = useUiStore((s) => s.homeContext);
  const setActiveContext = useUiStore((s) => s.setHomeContext);

  // Smoothly scroll Curated Rooms carousel back to the start whenever the user switches Mood Tabs
  useEffect(() => {
    if (!activeContext) return;
    const el = roomsDrag.ref.current;
    if (el && el.scrollLeft > 0) {
      el.scrollTo({ left: 0, behavior: 'smooth' });
    }
  }, [activeContext, roomsDrag.ref]);
  const [cinemaTab, setCinemaTab] = useState<'live' | 'videos'>('live');
  const [cinemaGenre, setCinemaGenre] = useState<string>('All');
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
  const sourcePlaylist = usePlayerStore((s) => s.sourcePlaylist);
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
    return pickTopFreshTracks(catalog.tracks, 32);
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

  const cinemaFullPool = useMemo(() => {
    const data = visualsQuery.data;
    if (!data) return [];
    const base = cinemaTab === 'videos' ? data.videos : data.live;
    if (cinemaGenre === 'All') return base;
    return base.filter((v) => v.g === cinemaGenre);
  }, [visualsQuery.data, cinemaTab, cinemaGenre]);

  const cinemaItems = useMemo(() => {
    const pool = cinemaFullPool;
    if (!pool.length) return [];
    const len = pool.length;
    const step = len > 7 ? 7 : 1;
    const start = (cinemaSeed * 11) % len;
    const picked: typeof pool = [];
    const seenArtists = new Set<string>();
    const seenIds = new Set<string>();
    for (let i = 0; i < len && picked.length < 6; i++) {
      const item = pool[(start + i * step) % len];
      if (!item || seenIds.has(item.id)) continue;
      const aKey = getVisualArtistKey(item.t);
      if (aKey && seenArtists.has(aKey)) continue;
      if (aKey) seenArtists.add(aKey);
      seenIds.add(item.id);
      picked.push(item);
    }
    if (picked.length < 6) {
      for (let i = 0; i < len && picked.length < 6; i++) {
        const item = pool[(start + i) % len];
        if (!item || seenIds.has(item.id)) continue;
        seenIds.add(item.id);
        picked.push(item);
      }
    }
    return picked;
  }, [cinemaFullPool, cinemaSeed]);

  // Smoothly scroll Screening Room rail back to start when tab, genre, or seed changes
  useEffect(() => {
    if (!cinemaTab && !cinemaGenre && cinemaSeed < 0) return;
    const el = cinemaDrag.ref.current;
    if (el && el.scrollLeft > 0) {
      el.scrollTo({ left: 0, behavior: 'smooth' });
    }
  }, [cinemaTab, cinemaGenre, cinemaSeed, cinemaDrag.ref]);

  const totalVisuals =
    (visualsQuery.data?.live.length ?? 0) + (visualsQuery.data?.videos.length ?? 0);

  const isHeroSessionLoaded = sourceLabel === spec.title;
  const isHeroPlaying = isPlaying && isHeroSessionLoaded;

  const spinFreshHeroSession = () => {
    if (!catalog) return;
    triggerHaptic('medium');
    const lib = useLibraryStore.getState();
    const snap = {
      favorites: lib.favorites,
      recentPlaylists: lib.recentPlaylists,
      trackStats: lib.tasteProfile.trackStats,
    };
    // Synchronous fast-path when preloaded (preserves mobile Safari/Chrome autoplay gesture token!)
    if (cachedBuildHeroSession) {
      const queue = cachedBuildHeroSession(catalog, activeContext, snap);
      if (!queue.length) return;
      playTracks(queue, 0, { sourceLabel: spec.title });
      showToast(`Spinning ${spec.title}`);
      return;
    }
    // Prime <audio> synchronously inside user gesture before async import fallback
    audioEngine.unlockGesture();
    void import('@/services/heroSessionEngine').then(({ buildHeroSession }) => {
      cachedBuildHeroSession = buildHeroSession;
      const queue = buildHeroSession(catalog, activeContext, snap);
      if (!queue.length) return;
      playTracks(queue, 0, { sourceLabel: spec.title });
      showToast(`Spinning ${spec.title}`);
    });
  };

  const handlePlayHero = () => {
    if (!catalog) return;
    if (isHeroSessionLoaded && usePlayerStore.getState().queue.length > 0) {
      void togglePlay();
      return;
    }
    spinFreshHeroSession();
  };

  const handlePlayRoomDirectly = (roomName: string) => {
    if (!catalog) return;
    if (sourcePlaylist === roomName && usePlayerStore.getState().queue.length > 0) {
      triggerHaptic('light');
      void togglePlay();
      return;
    }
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

  const heroTheme = HERO_MOOD_THEMES[activeContext] ?? HERO_MOOD_THEMES.auto;
  const heroPreviewRooms = stageRooms.slice(0, 3);

  const handleContextKeyDown = (e: React.KeyboardEvent<HTMLButtonElement>, idx: number) => {
    if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
    e.preventDefault();
    const delta = e.key === 'ArrowRight' ? 1 : -1;
    const nextIdx = (idx + delta + STAGE_PILLS.length) % STAGE_PILLS.length;
    const nextKey = STAGE_PILLS[nextIdx]?.key;
    if (nextKey) {
      triggerHaptic('selection');
      setActiveContext(nextKey);
      const nextBtn =
        e.currentTarget.parentElement?.querySelectorAll<HTMLButtonElement>('[role="tab"]')[nextIdx];
      nextBtn?.focus();
    }
  };

  return (
    <div className="space-y-7 sm:space-y-9">
      {/* 1. Mobile-First Editorial Mood Tabs + The Vinyl Stage Hero (Frame-1 Instant LCP) */}
      <section aria-label="Listening Studio" className="space-y-4">
        {/* Borderless Edge-to-Edge Editorial Mood Tabs */}
        <div className="-mx-4 px-4 sm:mx-0 sm:px-0 border-b border-white/[0.06]">
          <div
            ref={pillsDrag.ref}
            {...pillsDrag.dragHandlers}
            role="tablist"
            aria-label="Listening Context"
            className="flex items-center gap-5 sm:gap-6 overflow-x-auto hide-scrollbar fade-edges-x pr-8 cursor-grab active:cursor-grabbing overscroll-x-contain"
          >
            {STAGE_PILLS.map(({ key, label }, idx) => {
              const active = activeContext === key;
              return (
                <button
                  key={key}
                  type="button"
                  role="tab"
                  tabIndex={active ? 0 : -1}
                  aria-selected={active}
                  onKeyDown={(e) => handleContextKeyDown(e, idx)}
                  onClick={() => {
                    triggerHaptic('selection');
                    setActiveContext(key);
                  }}
                  className={`relative pb-2.5 pt-1 text-[13px] tracking-[-0.01em] whitespace-nowrap flex-shrink-0 transition-colors cursor-pointer ${
                    active
                      ? 'font-extrabold text-ivory-bright'
                      : 'font-medium text-slate-400/85 hover:text-ivory-bright'
                  }`}
                >
                  <span>{label}</span>
                  <span
                    aria-hidden="true"
                    className={`pointer-events-none absolute inset-x-0 bottom-0 h-[2px] rounded-full transition-all duration-300 ${
                      active
                        ? 'opacity-100 scale-x-100 bg-amber-gold shadow-[0_0_10px_rgba(246,184,86,0.75)]'
                        : 'opacity-0 scale-x-50 bg-transparent'
                    }`}
                  />
                </button>
              );
            })}
          </div>
        </div>

        {/* The Vinyl Stage Hero — Mobile-First Intact Vinyl Sleeve + Zero Orphaned Buttons */}
        <div
          className="relative overflow-hidden rounded-[24px] border border-white/[0.08] shadow-[0_24px_56px_-22px_rgba(0,0,0,0.85)] transition-[background,border-color] duration-700"
          style={{
            background: `radial-gradient(ellipse 85% 85% at 88% 22%, ${heroTheme.aura1}, transparent 62%), radial-gradient(ellipse 65% 75% at 10% 95%, ${heroTheme.aura2}, transparent 65%), #0b0d15`,
          }}
        >
          <div className="relative z-10 p-5 sm:p-7">
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start sm:items-center gap-x-4 gap-y-3.5 sm:gap-x-6 sm:gap-y-3">
              {/* Left Editorial Copy */}
              <div className="min-w-0 space-y-2">
                <div className="flex items-center gap-2.5 h-4 overflow-hidden whitespace-nowrap">
                  <span
                    className="inline-flex items-center gap-2 text-[10px] sm:text-[11px] font-mono font-bold uppercase tracking-[0.22em] transition-colors duration-300"
                    style={{ color: heroTheme.accent }}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full transition-colors duration-300 ${isHeroPlaying ? 'animate-pulse' : ''}`}
                      style={{ background: heroTheme.accent }}
                    />
                    <span>{isHeroPlaying ? `${spec.eyebrow} · Spinning` : spec.eyebrow}</span>
                  </span>
                  {isHeroPlaying && (
                    <span aria-hidden="true" className="inline-flex items-end gap-[2.5px] h-3">
                      {[0, 140, 280].map((delay) => (
                        <span
                          key={delay}
                          className="mini-eq-bar w-[2px] h-full rounded-full"
                          style={{ background: heroTheme.accent, animationDelay: `${delay}ms` }}
                        />
                      ))}
                    </span>
                  )}
                </div>

                <h1 className="text-[25px] sm:text-[34px] font-black tracking-[-0.03em] text-ivory-bright leading-[1.08]">
                  {spec.title}
                </h1>

                <p className="text-[13px] sm:text-sm text-slate-300/80 max-w-[34ch] sm:max-w-md min-h-[40px] sm:min-h-[44px] font-medium leading-relaxed line-clamp-2">
                  {spec.sub}
                </p>
              </div>

              {/* Mobile Compact Intact Vinyl Sleeve + Clearly Visible Peeking Disc */}
              <div
                aria-hidden="true"
                className="relative sm:hidden flex-shrink-0 w-[104px] h-[84px] mt-0.5 select-none pointer-events-none"
              >
                {catalog && heroPreviewRooms[0] ? (
                  <>
                    <div
                      className="absolute right-0 top-1.5 h-[72px] w-[72px] transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
                      style={{
                        transform: isHeroPlaying
                          ? 'translate3d(2px, 0, 0)'
                          : 'translate3d(-4px, 0, 0)',
                      }}
                    >
                      <div
                        className="h-full w-full rounded-full border border-white/25 shadow-xl animate-vinyl-spin"
                        style={{
                          animationPlayState: isHeroPlaying ? 'running' : 'paused',
                          background:
                            'radial-gradient(circle,#f6b856 0%,#f6b856 18%,#1b1e29 19%,#0d0f16 36%,#232736 37%,#0d0f16 64%,#232736 65%,#0a0c12 100%)',
                        }}
                      />
                    </div>
                    <div className="relative z-10 h-[82px] w-[82px] overflow-hidden rounded-xl border border-white/22 bg-obsidian-800 shadow-[0_14px_32px_rgba(0,0,0,0.85)]">
                      <img
                        key={heroPreviewRooms[0]}
                        src={getPlaylistCoverThumbUrl(
                          catalog.playlist_config[heroPreviewRooms[0]]?.cover,
                        )}
                        alt=""
                        width={82}
                        height={82}
                        loading="eager"
                        fetchPriority="high"
                        decoding="async"
                        onError={(e) => {
                          const img = e.currentTarget;
                          if (!img.dataset.fallback) {
                            img.dataset.fallback = '1';
                            img.src = getPlaylistCoverUrl(
                              catalog.playlist_config[heroPreviewRooms[0] ?? '']?.cover,
                            );
                          }
                        }}
                        className="h-full w-full object-cover"
                      />
                    </div>
                  </>
                ) : (
                  <div className="h-[82px] w-[82px] rounded-xl border border-white/10 bg-white/[0.04] animate-pulse" />
                )}
              </div>

              {/* Desktop / Tablet 3-Sleeve Floating Stack + Peeking Spinning Vinyl Disc */}
              <div
                aria-hidden="true"
                className="hidden sm:flex sm:row-span-2 items-center justify-end relative w-48 h-36 flex-shrink-0 select-none pointer-events-none"
              >
                {catalog && heroPreviewRooms.length > 0 ? (
                  <>
                    {heroPreviewRooms[2] && (
                      <div
                        className="absolute right-16 top-3 h-24 w-24 overflow-hidden rounded-xl border border-white/15 bg-obsidian-800 shadow-xl transition-transform duration-700 ease-[cubic-bezier(0.22,1,0.36,1)]"
                        style={{
                          transform: isHeroPlaying
                            ? 'rotate(-12deg) translate3d(-6px, -3px, 0)'
                            : 'rotate(-9deg)',
                          opacity: 0.55,
                        }}
                      >
                        <img
                          src={getPlaylistCoverThumbUrl(
                            catalog.playlist_config[heroPreviewRooms[2]]?.cover,
                          )}
                          alt=""
                          width={96}
                          height={96}
                          decoding="async"
                          onError={(e) => {
                            const img = e.currentTarget;
                            if (!img.dataset.fallback) {
                              img.dataset.fallback = '1';
                              img.src = getPlaylistCoverUrl(
                                catalog.playlist_config[heroPreviewRooms[2] ?? '']?.cover,
                              );
                            }
                          }}
                          className="h-full w-full object-cover"
                        />
                      </div>
                    )}

                    {heroPreviewRooms[1] && (
                      <div
                        className="absolute right-9 top-2 h-[106px] w-[106px] overflow-hidden rounded-xl border border-white/18 bg-obsidian-800 shadow-2xl transition-transform duration-700 ease-[cubic-bezier(0.22,1,0.36,1)]"
                        style={{
                          transform: isHeroPlaying
                            ? 'rotate(-5deg) translate3d(-3px, -1px, 0)'
                            : 'rotate(-4deg)',
                          opacity: 0.78,
                        }}
                      >
                        <img
                          src={getPlaylistCoverThumbUrl(
                            catalog.playlist_config[heroPreviewRooms[1]]?.cover,
                          )}
                          alt=""
                          width={106}
                          height={106}
                          decoding="async"
                          onError={(e) => {
                            const img = e.currentTarget;
                            if (!img.dataset.fallback) {
                              img.dataset.fallback = '1';
                              img.src = getPlaylistCoverUrl(
                                catalog.playlist_config[heroPreviewRooms[1] ?? '']?.cover,
                              );
                            }
                          }}
                          className="h-full w-full object-cover"
                        />
                      </div>
                    )}

                    <div
                      className="absolute right-0 top-5 h-24 w-24 transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)]"
                      style={{
                        transform: isHeroPlaying
                          ? 'translate3d(18px, 0, 0)'
                          : 'translate3d(4px, 0, 0)',
                      }}
                    >
                      <div
                        className="h-full w-full rounded-full border border-white/15 shadow-2xl animate-vinyl-spin"
                        style={{
                          animationPlayState: isHeroPlaying ? 'running' : 'paused',
                          background:
                            'radial-gradient(circle,#f6b856 0%,#f6b856 17%,#12141c 18%,#090a0e 36%,#171923 37%,#090a0e 66%,#171923 67%,#07080c 100%)',
                        }}
                      />
                    </div>

                    {heroPreviewRooms[0] && (
                      <div className="relative z-10 h-28 w-28 overflow-hidden rounded-2xl border border-white/22 bg-obsidian-800 shadow-[0_18px_42px_rgba(0,0,0,0.85)]">
                        <img
                          src={getPlaylistCoverThumbUrl(
                            catalog.playlist_config[heroPreviewRooms[0]]?.cover,
                          )}
                          alt=""
                          width={112}
                          height={112}
                          loading="eager"
                          fetchPriority="high"
                          decoding="async"
                          onError={(e) => {
                            const img = e.currentTarget;
                            if (!img.dataset.fallback) {
                              img.dataset.fallback = '1';
                              img.src = getPlaylistCoverUrl(
                                catalog.playlist_config[heroPreviewRooms[0] ?? '']?.cover,
                              );
                            }
                          }}
                          className="h-full w-full object-cover"
                        />
                      </div>
                    )}
                  </>
                ) : (
                  <div className="h-28 w-28 rounded-2xl border border-white/10 bg-white/[0.04] animate-pulse" />
                )}
              </div>
              {/* Full-Width Single-Line CTA Row on Mobile, Left-Column Aligned on Desktop */}
              <div className="col-span-2 sm:col-span-1 flex items-center gap-2">
                <button
                  type="button"
                  disabled={!catalog}
                  onClick={handlePlayHero}
                  aria-label={isHeroPlaying ? 'Pause current session' : 'Play current session'}
                  className={`inline-flex min-w-[146px] justify-center items-center gap-2 whitespace-nowrap flex-shrink-0 rounded-full bg-matte-ivory px-4 py-2 sm:px-5 sm:py-2.5 text-[12.5px] sm:text-[13px] font-extrabold text-obsidian-950 shadow-[0_10px_28px_rgba(0,0,0,0.55)] hover:bg-white active:scale-95 transition-all cursor-pointer disabled:opacity-60 ${
                    isHeroPlaying ? 'ring-2 ring-amber-gold/55' : ''
                  }`}
                >
                  {isHeroPlaying ? (
                    <Pause className="h-3.5 w-3.5 fill-current flex-shrink-0" aria-hidden="true" />
                  ) : (
                    <Play
                      className="h-3.5 w-3.5 fill-current ml-0.5 flex-shrink-0"
                      aria-hidden="true"
                    />
                  )}
                  <span>{isHeroPlaying ? 'Pause Session' : 'Spin Session'}</span>
                </button>

                {isHeroSessionLoaded && catalog && (
                  <button
                    type="button"
                    onClick={spinFreshHeroSession}
                    aria-label="Spin a fresh mix for this session"
                    title="Fresh Mix"
                    className="inline-flex items-center gap-1.5 whitespace-nowrap flex-shrink-0 rounded-full border border-white/12 bg-white/[0.06] px-3.5 py-2 text-[11.5px] font-bold text-slate-200 hover:bg-white/[0.12] hover:text-white active:scale-95 transition-all cursor-pointer"
                  >
                    <RefreshCw className="h-3 w-3 flex-shrink-0" aria-hidden="true" />
                    <span>Fresh Mix</span>
                  </button>
                )}
              </div>
            </div>

            {/* Quiet Borderless Editorial Room Credit Strip (zero orphaned pills) */}
            {heroPreviewRooms.length > 0 && (
              <div className="mt-4 pt-3 border-t border-white/[0.07] flex items-center gap-2 text-[11px] sm:text-xs min-w-0 overflow-hidden">
                <span className="font-mono text-[10px] uppercase tracking-[0.16em] text-slate-500 flex-shrink-0">
                  Featuring
                </span>
                <div className="flex items-center gap-1.5 min-w-0 overflow-hidden">
                  {heroPreviewRooms.slice(0, 2).map((roomName, i) => (
                    <span key={roomName} className="inline-flex items-center gap-1.5 min-w-0">
                      {i > 0 && (
                        <span aria-hidden="true" className="text-slate-600 flex-shrink-0">
                          ·
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => {
                          triggerHaptic('light');
                          navigate(`/playlist/${encodeURIComponent(roomName)}`);
                        }}
                        className="inline-flex items-center gap-0.5 font-semibold text-amber-soft/90 hover:text-amber-gold transition-colors truncate cursor-pointer"
                      >
                        <span className="truncate">{roomName}</span>
                        <span aria-hidden="true" className="opacity-65 flex-shrink-0">
                          ›
                        </span>
                      </button>
                    </span>
                  ))}
                  {stageRooms.length > 2 && (
                    <span className="font-mono text-[10px] text-slate-500 flex-shrink-0 pl-0.5">
                      +{stageRooms.length - 2} rooms
                    </span>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Loading skeleton for below-hero catalog rails on cold boot (Hero is already painted!) */}
        {(isLoading || !catalog) && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 animate-pulse" aria-busy="true">
            {['sk-1', 'sk-2', 'sk-3', 'sk-4'].map((k) => (
              <div key={k} className="aspect-square rounded-2xl bg-white/5" />
            ))}
          </div>
        )}

        {/* Curated Rooms Horizontal Rail (directly connected beneath Hero so Mood Tabs drive both!) */}
        {catalog && (
          <div className="space-y-2.5 pt-1">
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
              className="flex gap-3 overflow-x-auto hide-scrollbar fade-edges-x pr-8 cursor-grab active:cursor-grabbing overscroll-x-contain"
            >
              {stageRooms.map((pl, idx) => (
                <RoomCard
                  key={pl}
                  name={pl}
                  count={catalog.playlists[pl] ?? 0}
                  cover={catalog.playlist_config[pl]?.cover}
                  isSpinning={isPlaying && sourcePlaylist === pl}
                  eager={idx < 3}
                  onOpen={() => navigate(`/playlist/${encodeURIComponent(pl)}`)}
                  onPlay={() => handlePlayRoomDirectly(pl)}
                />
              ))}
            </div>
          </div>
        )}

        {/* Jump Back In (Returning Listeners — cleanly below Curated Rooms so Hero & Rooms stay paired) */}
        {catalog && jumpBackRooms.length > 0 && (
          <div className="space-y-2.5 pt-1">
            <h2 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Jump Back In
            </h2>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-2.5">
              {jumpBackRooms.map((pl) => {
                const cfg = catalog.playlist_config[pl];
                const count = catalog.playlists[pl] ?? 0;
                const spinning = isPlaying && sourcePlaylist === pl;
                return (
                  <article
                    key={pl}
                    className={`group relative flex items-center justify-between gap-2 rounded-2xl border p-1.5 sm:p-2 transition-all ${
                      spinning
                        ? 'border-amber-gold/45 bg-amber-gold/[0.08]'
                        : 'border-white/10 bg-white/[0.04] hover:bg-white/[0.08] hover:border-white/20'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => navigate(`/playlist/${encodeURIComponent(pl)}`)}
                      aria-label={`Open ${pl} (${count} tracks)`}
                      className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer after:content-[''] after:absolute after:inset-0 after:z-10 rounded-xl focus-visible:outline-none"
                    >
                      <img
                        loading="eager"
                        decoding="async"
                        width={48}
                        height={48}
                        src={getPlaylistCoverThumbUrl(cfg?.cover)}
                        alt={pl}
                        onError={(e) => {
                          const img = e.currentTarget;
                          if (!img.dataset.fallback) {
                            img.dataset.fallback = '1';
                            img.src = getPlaylistCoverUrl(cfg?.cover);
                          }
                        }}
                        className="h-11 w-11 sm:h-12 sm:w-12 rounded-xl object-cover flex-shrink-0 bg-obsidian-800"
                      />
                      <div className="min-w-0 flex-1">
                        <h3
                          dir="auto"
                          className={`text-[11px] sm:text-xs font-bold leading-tight line-clamp-2 transition-colors ${
                            spinning ? 'text-amber-gold' : 'text-white group-hover:text-amber-gold'
                          }`}
                        >
                          {pl}
                        </h3>
                        <p className="text-[10px] text-slate-400 truncate mt-0.5 tabular-nums">
                          {count} tracks
                        </p>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => handlePlayRoomDirectly(pl)}
                      aria-label={spinning ? `Pause ${pl}` : `Play ${pl}`}
                      className={`relative z-20 inline-flex h-8 w-8 items-center justify-center rounded-full border transition-all flex-shrink-0 cursor-pointer before:content-[''] before:absolute before:-inset-1 ${
                        spinning
                          ? 'bg-amber-gold text-obsidian-950 border-amber-gold'
                          : 'bg-white/[0.08] text-ivory-bright border-white/12 hover:bg-amber-gold hover:text-obsidian-950 hover:border-amber-gold'
                      }`}
                    >
                      {spinning ? (
                        <Pause className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                      ) : (
                        <Play className="h-3.5 w-3.5 fill-current ml-0.5" aria-hidden="true" />
                      )}
                    </button>
                  </article>
                );
              })}
            </div>
          </div>
        )}
      </section>

      {catalog && (
        <>
          {/* 2.5. The Daily Pressing (Editorial Vinyl Liner-Note Card) */}
          <DailyPressingCard catalog={catalog} />

          {/* 3. Fresh Drops (Diverse 4 Cards + Full 32-Track Queue, Zero Nested Buttons) */}
          <section aria-label="Fresh Drops" className="space-y-2.5">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <h2 className="text-sm sm:text-base font-extrabold text-white tracking-tight">
                  Fresh Drops
                </h2>
                <span className="hidden sm:inline-flex rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[9.5px] font-mono font-bold uppercase tracking-widest text-slate-400">
                  New Pressings
                </span>
              </div>
              <button
                type="button"
                onClick={() => {
                  if (!freshPool32.length) return;
                  if (sourceLabel === 'Fresh Drops' && usePlayerStore.getState().queue.length > 0) {
                    triggerHaptic('light');
                    void togglePlay();
                    return;
                  }
                  triggerHaptic('medium');
                  playTracks(freshPool32, 0, { sourceLabel: 'Fresh Drops' });
                  showToast(`Spinning ${freshPool32.length} Fresh Drops`);
                }}
                className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-[11px] font-bold transition-colors cursor-pointer ${
                  isPlaying && sourceLabel === 'Fresh Drops'
                    ? 'border-amber-gold/45 bg-amber-gold/15 text-amber-gold'
                    : 'border-white/10 bg-white/[0.04] text-slate-300 hover:bg-white/[0.09] hover:text-white'
                }`}
              >
                {isPlaying && sourceLabel === 'Fresh Drops' ? (
                  <Pause className="h-3 w-3 fill-current" aria-hidden="true" />
                ) : (
                  <Play className="h-3 w-3 fill-current" aria-hidden="true" />
                )}
                <span>
                  {isPlaying && sourceLabel === 'Fresh Drops'
                    ? 'Spinning'
                    : `Spin ${freshPool32.length} Drops`}
                </span>
              </button>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {freshDisplay4.map((t, idx) => {
                const active = currentTrackId === t.id;
                const activeSpinning = active && isPlaying;
                const fav = favorites.includes(t.id);
                const room = getPrimaryRoom(t) || String(t.year || '');
                const formattedArtist = formatArtistList(t.artist);
                return (
                  <article
                    key={t.id}
                    className={`group relative flex items-center gap-3 rounded-2xl border p-2.5 transition-colors ${
                      active
                        ? 'border-amber-gold/40 bg-amber-gold/[0.07]'
                        : 'border-white/8 bg-white/[0.03] hover:bg-white/[0.07] hover:border-white/15'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        const qIdx = freshPool32.findIndex((x) => x.id === t.id);
                        playTracks(freshPool32, Math.max(qIdx, 0), { sourceLabel: 'Fresh Drops' });
                      }}
                      aria-label={`Play ${t.title} by ${formattedArtist}`}
                      className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer after:content-[''] after:absolute after:inset-0 after:z-10 rounded-xl focus-visible:outline-none"
                    >
                      <span className="hidden sm:inline-block w-4 text-[10px] font-mono font-bold text-slate-500 tabular-nums flex-shrink-0">
                        {String(idx + 1).padStart(2, '0')}
                      </span>
                      <div className="relative h-11 w-11 rounded-xl overflow-hidden flex-shrink-0 border border-white/10 bg-obsidian-800">
                        <img
                          loading="lazy"
                          decoding="async"
                          width={44}
                          height={44}
                          src={getTrackCoverUrl(t)}
                          alt={t.title}
                          onError={(e) => {
                            const img = e.currentTarget;
                            if (!img.dataset.fallback) {
                              img.dataset.fallback = '1';
                              img.src = '/assets/logo.png?v=6';
                            }
                          }}
                          className="h-full w-full object-cover"
                        />
                        {activeSpinning && (
                          <span
                            aria-hidden="true"
                            className="absolute inset-x-0 bottom-0 flex items-end justify-center gap-[2px] bg-gradient-to-t from-black/80 to-transparent pb-1 pt-2"
                          >
                            <span
                              className="mini-eq-bar h-2.5 w-[2.5px] rounded-full bg-amber-gold"
                              style={{ animationDelay: '0ms' }}
                            />
                            <span
                              className="mini-eq-bar h-3.5 w-[2.5px] rounded-full bg-amber-gold"
                              style={{ animationDelay: '200ms' }}
                            />
                            <span
                              className="mini-eq-bar h-2 w-[2.5px] rounded-full bg-amber-gold"
                              style={{ animationDelay: '380ms' }}
                            />
                          </span>
                        )}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div
                          dir="auto"
                          className={`text-xs sm:text-[13px] font-bold truncate transition-colors ${
                            active ? 'text-amber-gold' : 'text-white group-hover:text-amber-gold'
                          }`}
                        >
                          {t.title}
                        </div>
                        <div dir="auto" className="text-[11px] text-slate-400 truncate mt-0.5">
                          {formattedArtist}
                          {room ? ` · ${room}` : ''}
                        </div>
                      </div>
                    </button>
                    <span className="hidden sm:inline text-[11px] font-mono text-slate-500 tabular-nums">
                      {t.duration_formatted}
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic('light');
                        toggleFavorite(t.id);
                      }}
                      aria-label={`Like ${t.title}`}
                      aria-pressed={fav}
                      className="relative z-20 inline-flex h-8 w-8 items-center justify-center rounded-full text-slate-400 hover:text-rose-400 transition-colors flex-shrink-0 cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
                    >
                      <Heart
                        className={`h-3.5 w-3.5 ${fav ? 'fill-current text-rose-400' : ''}`}
                        aria-hidden="true"
                      />
                    </button>
                  </article>
                );
              })}
            </div>
          </section>

          {/* 4. Screening Room (Lazy IntersectionObserver, Native 16:9 Thumbs, Zero Channel Names) */}
          <section
            ref={cinemaRef}
            aria-label="Screening Room"
            className="space-y-3 home-defer-section"
          >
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
                  className="relative inline-flex h-7 w-7 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-400 hover:bg-white/10 hover:text-white transition-all cursor-pointer before:content-[''] before:absolute before:-inset-1.5"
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
                  {(['live', 'videos'] as const).map((tabKey) => {
                    const active = cinemaTab === tabKey;
                    return (
                      <button
                        key={tabKey}
                        type="button"
                        role="tab"
                        tabIndex={active ? 0 : -1}
                        aria-selected={active}
                        onKeyDown={(e) => {
                          if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
                            e.preventDefault();
                            triggerHaptic('selection');
                            setCinemaTab(tabKey === 'live' ? 'videos' : 'live');
                          }
                        }}
                        onClick={() => {
                          triggerHaptic('selection');
                          setCinemaTab(tabKey);
                        }}
                        className={`rounded-full px-3 py-1 transition-colors cursor-pointer ${
                          active
                            ? 'bg-matte-ivory text-obsidian-950'
                            : 'text-slate-400 hover:text-white'
                        }`}
                      >
                        {tabKey === 'live' ? 'Live' : 'Music Videos'}
                      </button>
                    );
                  })}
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

            {/* Compact Single-Row Genre Filter Strip */}
            <div className="flex items-center gap-1.5 overflow-x-auto hide-scrollbar fade-edges-x pr-6">
              {CINEMA_GENRES.map((genre) => {
                const active = cinemaGenre === genre;
                return (
                  <button
                    key={genre}
                    type="button"
                    aria-pressed={active}
                    onClick={() => {
                      triggerHaptic('selection');
                      setCinemaGenre(genre);
                    }}
                    className={`rounded-full border px-2.5 py-1 text-[11px] font-semibold whitespace-nowrap flex-shrink-0 transition-colors cursor-pointer ${
                      active
                        ? 'border-amber-gold/45 bg-amber-gold/15 text-amber-soft'
                        : 'border-white/8 bg-white/[0.03] text-slate-400 hover:text-white hover:border-white/15'
                    }`}
                  >
                    {genre}
                  </button>
                );
              })}
            </div>

            <div
              ref={cinemaDrag.ref}
              {...cinemaDrag.dragHandlers}
              className="flex gap-3 overflow-x-auto hide-scrollbar fade-edges-x pr-5 min-h-[176px] cursor-grab active:cursor-grabbing overscroll-x-contain"
            >
              {visualsQuery.isError ? (
                <div className="flex w-full items-center justify-between rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-5 text-xs text-slate-400">
                  <span>Could not load Screening Room archive.</span>
                  <button
                    type="button"
                    onClick={() => void visualsQuery.refetch()}
                    className="rounded-full border border-amber-gold/40 bg-amber-gold/10 px-3 py-1.5 font-bold text-amber-soft hover:bg-amber-gold/20 cursor-pointer"
                  >
                    Retry
                  </button>
                </div>
              ) : cinemaItems.length === 0 ? (
                ['sk-a', 'sk-b', 'sk-c', 'sk-d'].map((skKey) => (
                  <div key={skKey} className="w-60 sm:w-64 flex-shrink-0 space-y-2 animate-pulse">
                    <div className="aspect-video rounded-2xl border border-white/8 bg-white/[0.04]" />
                    <div className="h-3 w-3/4 rounded bg-white/[0.06]" />
                  </div>
                ))
              ) : (
                cinemaItems.map((v) => (
                  <button
                    type="button"
                    key={v.id}
                    onClick={() => {
                      triggerHaptic('light');
                      const fullIdx = cinemaFullPool.findIndex((x) => x.id === v.id);
                      openCinema(cinemaFullPool, Math.max(fullIdx, 0), cinemaTab);
                    }}
                    className="group w-60 sm:w-64 flex-shrink-0 space-y-1.5 text-left cursor-pointer"
                  >
                    <div className="relative aspect-video overflow-hidden rounded-2xl border border-white/10 bg-obsidian-800 shadow-lg">
                      <img
                        loading="lazy"
                        decoding="async"
                        width={320}
                        height={180}
                        src={`https://i.ytimg.com/vi/${encodeURIComponent(v.id)}/mqdefault.jpg`}
                        alt={v.t}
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
                        className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                      />
                      <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-black/25" />
                      <div className="absolute top-2 inset-x-2 flex items-center justify-between text-[9px] font-mono font-bold text-white">
                        <span className="rounded-full bg-black/70 backdrop-blur-sm px-2 py-0.5 tracking-widest">
                          {cinemaTab === 'videos' ? 'FILM' : 'LIVE'}
                        </span>
                        {v.d && (
                          <span className="rounded-full bg-black/70 backdrop-blur-sm px-2 py-0.5 tabular-nums">
                            {v.d}
                          </span>
                        )}
                      </div>
                      <div className="absolute inset-0 flex items-center justify-center">
                        <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-black/60 backdrop-blur-sm border border-white/20 text-white shadow-lg group-hover:bg-amber-gold group-hover:text-obsidian-950 group-hover:scale-105 transition-all">
                          <Play className="h-4 w-4 fill-current ml-0.5" aria-hidden="true" />
                        </span>
                      </div>
                    </div>
                    <div
                      dir="auto"
                      className="text-xs font-bold text-white group-hover:text-amber-gold line-clamp-1 px-0.5 transition-colors"
                    >
                      {v.t}
                    </div>
                  </button>
                ))
              )}
            </div>
          </section>

          {/* 5. By Era Strip */}
          <section aria-label="By Era" className="space-y-2.5 home-defer-section">
            <div className="flex items-center justify-between">
              <h2 className="text-sm sm:text-base font-extrabold text-white tracking-tight">
                By Era
              </h2>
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
              className="flex gap-3 overflow-x-auto hide-scrollbar fade-edges-x pr-8 py-1 cursor-grab active:cursor-grabbing overscroll-x-contain"
            >
              {eraPlaylists.map((pl) => (
                <RoomCard
                  key={pl}
                  name={pl}
                  count={catalog.playlists[pl] ?? 0}
                  cover={catalog.playlist_config[pl]?.cover}
                  isSpinning={isPlaying && sourcePlaylist === pl}
                  compact
                  onOpen={() => navigate(`/playlist/${encodeURIComponent(pl)}`)}
                  onPlay={() => handlePlayRoomDirectly(pl)}
                />
              ))}
            </div>
          </section>

          {/* 6. Closing Ritual: Blind Listen */}
          <BlindListenCard catalog={catalog} />
        </>
      )}
    </div>
  );
}
