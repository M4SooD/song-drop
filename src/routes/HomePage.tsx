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

const HERO_MOOD_THEMES: Record<HomeContextKey, { aura1: string; aura2: string; accent: string }> = {
  auto: { aura1: 'rgba(246,184,86,0.22)', aura2: 'rgba(99,102,241,0.14)', accent: '#f6b856' },
  focus: { aura1: 'rgba(148,163,184,0.20)', aura2: 'rgba(246,184,86,0.14)', accent: '#e4c08a' },
  coffee: { aura1: 'rgba(228,192,138,0.26)', aura2: 'rgba(180,120,60,0.15)', accent: '#e4c08a' },
  drive: { aura1: 'rgba(96,165,250,0.22)', aura2: 'rgba(246,184,86,0.15)', accent: '#93c5fd' },
  groove: { aura1: 'rgba(246,184,86,0.25)', aura2: 'rgba(236,72,153,0.14)', accent: '#f6b856' },
  jazz: { aura1: 'rgba(217,119,6,0.24)', aura2: 'rgba(228,192,138,0.14)', accent: '#f59e0b' },
  guitar: { aura1: 'rgba(248,113,113,0.22)', aura2: 'rgba(246,184,86,0.16)', accent: '#fca5a5' },
};

function extractNumericMsgId(t: Track): number {
  const digits = String(t.message_id ?? '').replace(/\D/g, '');
  return digits ? Number.parseInt(digits, 10) : 0;
}

export function HomePage() {
  const navigate = useNavigate();
  const { catalog, isLoading } = useCatalog();
  const showToast = useUiStore((s) => s.showToast);
  const openCinema = useUiStore((s) => s.openCinema);

  const pillsDrag = useDragScroll<HTMLDivElement>();
  const roomsDrag = useDragScroll<HTMLDivElement>();
  const cinemaDrag = useDragScroll<HTMLDivElement>();
  const erasDrag = useDragScroll<HTMLDivElement>();

  const activeContext = useUiStore((s) => s.homeContext);
  const setActiveContext = useUiStore((s) => s.setHomeContext);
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
      {/* 1. Unified Studio Hero C+ (Frame-1 Instant LCP + Docked Mood Console + 3-Sleeve Vinyl Stage) */}
      <section aria-label="Listening Studio" className="space-y-5">
        <div
          className="relative overflow-hidden rounded-[26px] border border-white/[0.11] shadow-[0_24px_60px_-20px_rgba(0,0,0,0.85)] transition-[background,border-color] duration-700"
          style={{
            background: `radial-gradient(ellipse 80% 85% at 88% 30%, ${heroTheme.aura1}, transparent 62%), radial-gradient(ellipse 65% 75% at 12% 95%, ${heroTheme.aura2}, transparent 65%), #0b0d15`,
          }}
        >
          {/* Docked Top Mood Console */}
          <div className="flex items-center justify-between gap-3 border-b border-white/[0.08] bg-obsidian-950/55 px-3.5 py-2.5 sm:px-5 backdrop-blur-md">
            <div
              ref={pillsDrag.ref}
              {...pillsDrag.dragHandlers}
              role="tablist"
              aria-label="Listening Context"
              className="flex items-center gap-1.5 overflow-x-auto hide-scrollbar fade-edges-x pr-6 cursor-grab active:cursor-grabbing overscroll-x-contain"
            >
              {STAGE_PILLS.map(({ key, label, icon: Icon }, idx) => {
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
                    style={
                      active
                        ? {
                            background: 'rgba(246, 184, 86, 0.16)',
                            borderColor: 'rgba(246, 184, 86, 0.45)',
                            color: '#f6b856',
                          }
                        : undefined
                    }
                    className={`inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[11px] sm:text-xs font-bold whitespace-nowrap flex-shrink-0 border transition-all cursor-pointer ${
                      active
                        ? 'shadow-[0_0_16px_rgba(246,184,86,0.16)]'
                        : 'bg-white/[0.04] text-slate-400 border-white/[0.07] hover:bg-white/[0.09] hover:text-ivory-bright'
                    }`}
                  >
                    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>{label}</span>
                  </button>
                );
              })}
            </div>

            {/* Subtle 5-bar Studio Equalizer (animates only while Hero session is spinning) */}
            <div
              aria-hidden="true"
              className="hidden sm:flex items-end gap-[3px] h-3.5 flex-shrink-0 pl-2"
            >
              {[0, 140, 280, 90, 210].map((delay) => (
                <span
                  key={delay}
                  className={`w-[2.5px] rounded-full transition-opacity duration-500 ${
                    isHeroPlaying ? 'mini-eq-bar h-full opacity-95' : 'h-1.5 opacity-25'
                  }`}
                  style={{
                    background: heroTheme.accent,
                    animationDelay: `${delay}ms`,
                  }}
                />
              ))}
            </div>
          </div>

          {/* Mobile subtle ambient cover peek on right edge */}
          {catalog && heroPreviewRooms[0] && (
            <div
              aria-hidden="true"
              className="pointer-events-none sm:hidden absolute right-0 top-12 bottom-0 w-32 overflow-hidden opacity-25"
              style={{
                maskImage: 'linear-gradient(to left, #000 0%, transparent 100%)',
                WebkitMaskImage: 'linear-gradient(to left, #000 0%, transparent 100%)',
              }}
            >
              <img
                src={getPlaylistCoverThumbUrl(catalog.playlist_config[heroPreviewRooms[0]]?.cover)}
                alt=""
                width={160}
                height={160}
                decoding="async"
                className="h-full w-full object-cover scale-110"
              />
            </div>
          )}

          {/* Hero Stage Body */}
          <div className="relative z-10 p-5 sm:p-7 flex items-center justify-between gap-6">
            <div key={activeContext} className="hero-swap-in min-w-0 flex-1 space-y-2.5">
              <div
                className="inline-flex items-center gap-2 text-[10px] sm:text-[11px] font-mono font-bold uppercase tracking-[0.22em]"
                style={{ color: heroTheme.accent }}
              >
                <span
                  className={`h-1.5 w-1.5 rounded-full ${isHeroPlaying ? 'animate-pulse' : ''}`}
                  style={{ background: heroTheme.accent }}
                />
                <span>{isHeroPlaying ? `${spec.eyebrow} · Spinning` : spec.eyebrow}</span>
              </div>

              <h1 className="text-2xl sm:text-[32px] font-black tracking-tight text-ivory-bright leading-[1.12]">
                {spec.title}
              </h1>

              <p className="text-xs sm:text-sm text-slate-300/85 max-w-md font-medium leading-relaxed">
                {spec.sub}
              </p>

              {/* Primary Spin CTA + Featured Room Micro-Chips (zero nested buttons) */}
              <div className="flex flex-wrap items-center gap-2 pt-1.5">
                <button
                  type="button"
                  disabled={!catalog}
                  onClick={handlePlayHero}
                  aria-label={isHeroPlaying ? 'Pause current session' : 'Play current session'}
                  className={`inline-flex items-center gap-2 rounded-full bg-matte-ivory px-4 py-2 text-xs font-extrabold text-obsidian-950 shadow-[0_10px_28px_rgba(0,0,0,0.55)] hover:bg-white active:scale-95 transition-all cursor-pointer disabled:opacity-60 ${
                    isHeroPlaying ? 'ring-2 ring-amber-gold/50' : ''
                  }`}
                >
                  {isHeroPlaying ? (
                    <Pause className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
                  ) : (
                    <Play className="h-3.5 w-3.5 fill-current ml-0.5" aria-hidden="true" />
                  )}
                  <span>{isHeroPlaying ? 'Pause Session' : 'Spin Session'}</span>
                </button>

                {heroPreviewRooms.slice(0, 2).map((roomName) => (
                  <button
                    key={roomName}
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      navigate(`/playlist/${encodeURIComponent(roomName)}`);
                    }}
                    className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.06] px-3 py-1.5 text-[11px] font-semibold text-slate-200 hover:bg-white/[0.12] hover:text-white transition-colors cursor-pointer"
                  >
                    <span className="truncate max-w-[140px]">{roomName}</span>
                    <span aria-hidden="true" className="opacity-55">
                      ↗
                    </span>
                  </button>
                ))}
              </div>
            </div>

            {/* Right Visual Stage: Floating 3-Sleeve Mosaic + Spinning Vinyl Disc (Desktop/Tablet) */}
            <div
              aria-hidden="true"
              className="hidden sm:flex items-center justify-end relative w-48 h-36 flex-shrink-0 select-none pointer-events-none"
            >
              {catalog && heroPreviewRooms.length > 0 ? (
                <>
                  {/* Back Sleeve 3 */}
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

                  {/* Mid Sleeve 2 */}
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

                  {/* Grooved Matte-Black Vinyl Disc peeking out & spinning while playing */}
                  <div
                    className={`absolute right-0 top-5 h-24 w-24 rounded-full border border-white/15 shadow-2xl transition-transform duration-700 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                      isHeroPlaying ? 'animate-vinyl-spin' : ''
                    }`}
                    style={{
                      transform: isHeroPlaying
                        ? 'translate3d(18px, 0, 0)'
                        : 'translate3d(4px, 0, 0)',
                      background:
                        'radial-gradient(circle,#f6b856 0%,#f6b856 17%,#12141c 18%,#090a0e 36%,#171923 37%,#090a0e 66%,#171923 67%,#07080c 100%)',
                    }}
                  />

                  {/* Front Focal Sleeve 1 (LCP eager priority) */}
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
          </div>
        </div>

        {/* 2. Jump Back In (Returning Listeners — gracefully placed below Hero so Hero owns Frame 1) */}
        {catalog && jumpBackRooms.length > 0 && (
          <div className="space-y-2.5 pt-1">
            <h2 className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Jump Back In
            </h2>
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
                        loading="eager"
                        decoding="async"
                        width={48}
                        height={48}
                        src={getPlaylistCoverThumbUrl(cfg?.cover)}
                        alt={pl}
                        className="h-11 w-11 sm:h-12 sm:w-12 rounded-xl object-cover flex-shrink-0 bg-obsidian-800"
                      />
                      <div className="min-w-0 flex-1">
                        <h3 className="text-[11px] sm:text-xs font-bold text-white group-hover:text-amber-gold leading-tight line-clamp-2">
                          {pl}
                        </h3>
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
          </div>
        )}

        {/* Loading skeleton for below-hero catalog rails on cold boot (Hero is already painted!) */}
        {(isLoading || !catalog) && (
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 animate-pulse" aria-busy="true">
            {['sk-1', 'sk-2', 'sk-3', 'sk-4'].map((k) => (
              <div key={k} className="aspect-square rounded-2xl bg-white/5" />
            ))}
          </div>
        )}

        {/* Curated Rooms Horizontal Rail */}
        {catalog && (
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
        )}
      </section>

      {catalog && (
        <>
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
                          {v.d && (
                            <span className="rounded-full bg-black/65 px-2 py-0.5">{v.d}</span>
                          )}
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
        </>
      )}
    </div>
  );
}
