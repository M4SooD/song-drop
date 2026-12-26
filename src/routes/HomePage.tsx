import type { Track } from '@shared/types';
import { ChevronRight, Heart, Pause, Play, RefreshCw } from 'lucide-react';
import {
  type CSSProperties,
  lazy,
  Suspense,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useNavigate } from 'react-router';
import { RoomCard } from '@/components/cards/RoomCard';
import {
  FALLBACK_COVER,
  getActiveContextSpec,
  getEraSortKey,
  getPlaylistCoverThumbUrl,
  getPlaylistCoverUrl,
  getPrimaryRoom,
  getTrackCoverUrl,
  type HomeContextKey,
  handleCoverImageError,
  rotateRoomsForDay,
} from '@/data/homeContexts';
import { useCatalog } from '@/hooks/useCatalog';
import { useDragScroll } from '@/hooks/useDragScroll';
import { audioEngine } from '@/services/audioEngine';
import { fetchFullCatalog } from '@/services/catalogClient';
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

const ScreeningRoomSection = lazy(() =>
  import('@/components/home/ScreeningRoomSection').then((m) => ({
    default: m.ScreeningRoomSection,
  })),
);
const BlindListenCard = lazy(() =>
  import('@/components/cards/BlindListenCard').then((m) => ({
    default: m.BlindListenCard,
  })),
);
const DailyPressingCard = lazy(() =>
  import('@/components/cards/DailyPressingCard').then((m) => ({
    default: m.DailyPressingCard,
  })),
);

/** Isolated leaf button so toggling a favorite never re-renders the full HomePage tree. */
function FreshDropLikeButton({ trackId, title }: { trackId: string; title: string }) {
  const fav = useLibraryStore((s) => s.favorites.includes(trackId));
  const toggleFavorite = useLibraryStore((s) => s.toggleFavorite);
  return (
    <button
      type="button"
      onClick={() => {
        triggerHaptic('light');
        toggleFavorite(trackId);
      }}
      aria-label={`Like ${title}`}
      aria-pressed={fav}
      className="relative z-20 inline-flex h-9 w-9 items-center justify-center rounded-full text-slate-400 hover:text-rose-400 transition-colors flex-shrink-0 cursor-pointer before:content-[''] before:absolute before:-inset-1"
    >
      <Heart
        className={`h-3.5 w-3.5 ${fav ? 'fill-current text-rose-400' : ''}`}
        aria-hidden="true"
      />
    </button>
  );
}

/** Shared responsive skeleton matching ScreeningRoomSection header + filter bar + 3x2 desktop wall (zero CLS). */
function ScreeningRoomSkeleton() {
  return (
    <div className="space-y-3 animate-pulse">
      <div className="flex items-center justify-between gap-2">
        <div className="h-5 w-36 rounded bg-white/[0.06]" />
        <div className="h-7 w-28 rounded-full bg-white/[0.05]" />
      </div>
      <div className="flex gap-3 overflow-hidden md:grid md:grid-cols-3 md:gap-4">
        {['sk-a', 'sk-b', 'sk-c', 'sk-d', 'sk-e', 'sk-f'].map((skKey) => (
          <div key={skKey} className="w-60 sm:w-64 md:w-auto flex-shrink-0 space-y-2">
            <div className="aspect-video rounded-2xl border border-white/8 bg-white/[0.04]" />
            <div className="h-3 w-3/4 rounded bg-white/[0.06]" />
          </div>
        ))}
      </div>
    </div>
  );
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

const HERO_MOOD_THEMES: Record<
  HomeContextKey,
  { a1: [number, number, number]; a2: [number, number, number]; accent: string }
> = {
  auto: { a1: [246, 184, 86], a2: [99, 102, 241], accent: '#f6b856' },
  focus: { a1: [148, 163, 184], a2: [246, 184, 86], accent: '#e4c08a' },
  coffee: { a1: [228, 192, 138], a2: [180, 120, 60], accent: '#e4c08a' },
  drive: { a1: [96, 165, 250], a2: [246, 184, 86], accent: '#93c5fd' },
  groove: { a1: [246, 184, 86], a2: [236, 72, 153], accent: '#f6b856' },
  jazz: { a1: [217, 119, 6], a2: [228, 192, 138], accent: '#f59e0b' },
  guitar: { a1: [248, 113, 113], a2: [246, 184, 86], accent: '#fca5a5' },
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

/** Isolated Fresh Drops section so currentTrackId changes never re-render the HomePage root. */
function FreshDropsSection({ freshPool32 }: { freshPool32: Track[] }) {
  const [expanded, setExpanded] = useState(false);
  const currentTrackId = usePlayerStore((s) => s.queue[s.currentIndex]?.id ?? null);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const sourceLabel = usePlayerStore((s) => s.sourceLabel);
  const playTracks = usePlayerStore((s) => s.playTracks);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const showToast = useUiStore((s) => s.showToast);

  const freshDiverse8 = useMemo(() => {
    const diverse: Track[] = [];
    const seenArtists = new Set<string>();
    for (const t of freshPool32) {
      const key = getPrimaryArtistKey(t.artist);
      if (key && seenArtists.has(key)) continue;
      if (key) seenArtists.add(key);
      diverse.push(t);
      if (diverse.length >= 8) break;
    }
    return diverse.length ? diverse : freshPool32.slice(0, 8);
  }, [freshPool32]);

  const visibleTracks = expanded ? freshDiverse8 : freshDiverse8.slice(0, 4);

  return (
    <section aria-label="Fresh Drops" className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <h2 className="text-sm sm:text-base font-extrabold text-ivory-bright tracking-tight">
            Fresh Drops
          </h2>
          <span className="hidden sm:inline-flex rounded-full border border-white/10 bg-white/[0.04] px-2 py-0.5 text-[10px] leading-none font-mono font-bold uppercase tracking-widest text-slate-400">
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
          className={`relative inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[11px] leading-none font-bold transition-colors active:scale-[0.97] cursor-pointer before:content-[''] before:absolute before:-inset-y-2 before:-inset-x-1 ${
            isPlaying && sourceLabel === 'Fresh Drops'
              ? 'border-amber-gold/45 bg-amber-gold/15 text-amber-gold'
              : 'border-white/10 bg-white/[0.04] text-slate-300 hover:bg-white/[0.09] hover:text-ivory-bright'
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
        {visibleTracks.map((t, idx) => {
          const active = currentTrackId === t.id;
          const activeSpinning = active && isPlaying;
          const room = getPrimaryRoom(t) || String(t.year || '');
          const formattedArtist = formatArtistList(t.artist);
          return (
            <article
              key={t.id}
              className={`group relative flex items-center gap-3 rounded-2xl border p-2.5 transition-[colors,transform] active:scale-[0.985] ${
                active
                  ? 'border-amber-gold/40 bg-amber-gold/[0.07]'
                  : 'border-white/10 bg-white/[0.03] hover:bg-white/[0.07] hover:border-white/20'
              }`}
            >
              <button
                type="button"
                onClick={() => {
                  if (active) {
                    triggerHaptic('light');
                    void togglePlay();
                    return;
                  }
                  const qIdx = freshPool32.findIndex((x) => x.id === t.id);
                  playTracks(freshPool32, Math.max(qIdx, 0), { sourceLabel: 'Fresh Drops' });
                }}
                aria-label={
                  activeSpinning
                    ? `Pause ${t.title} by ${formattedArtist}`
                    : `Play ${t.title} by ${formattedArtist}`
                }
                className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer after:content-[''] after:absolute after:inset-0 after:z-10 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/75"
              >
                <span className="hidden sm:inline-block w-4 text-[10px] font-mono font-bold text-slate-400 tabular-nums flex-shrink-0">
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
                        img.src = FALLBACK_COVER;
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
                      active ? 'text-amber-gold' : 'text-ivory-bright group-hover:text-amber-gold'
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
              <span className="hidden sm:inline text-[11px] font-mono text-slate-400 tabular-nums">
                {t.duration_formatted}
              </span>
              <FreshDropLikeButton trackId={t.id} title={t.title} />
            </article>
          );
        })}
      </div>

      {freshDiverse8.length > 4 && (
        <div className="flex justify-center pt-0.5">
          <button
            type="button"
            onClick={() => {
              triggerHaptic('light');
              setExpanded((prev) => !prev);
            }}
            className="inline-flex min-h-[36px] items-center gap-1 rounded-full border border-white/10 bg-white/[0.03] px-3.5 py-1.5 text-[11px] font-semibold text-slate-300 hover:bg-white/[0.08] hover:text-ivory-bright active:scale-[0.97] transition-colors cursor-pointer"
          >
            <span>{expanded ? 'Show less' : `Show ${freshDiverse8.length - 4} more`}</span>
          </button>
        </div>
      )}
    </section>
  );
}

export function HomePage() {
  const navigate = useNavigate();
  const { catalog, isLoading, isFullReady, isError } = useCatalog();
  const showToast = useUiStore((s) => s.showToast);

  // Idle-warm heroSessionEngine after first paint so cold-boot LCP is never contended
  useEffect(() => {
    if (cachedBuildHeroSession) return;
    const warm = () => {
      void import('@/services/heroSessionEngine')
        .then((m) => {
          cachedBuildHeroSession = m.buildHeroSession;
        })
        .catch(() => {});
    };
    const ric = typeof window !== 'undefined' ? window.requestIdleCallback : undefined;
    const idleId = ric ? ric(warm, { timeout: 1800 }) : undefined;
    const timerId = ric ? undefined : setTimeout(warm, 1200);
    return () => {
      if (idleId !== undefined) window.cancelIdleCallback?.(idleId);
      if (timerId !== undefined) clearTimeout(timerId);
    };
  }, []);

  // Idle-warm the 1st focal cover thumb (~12KB WebP) of all 7 mood tabs when not on Save-Data
  const warmedMoodsRef = useRef(false);
  useEffect(() => {
    if (!catalog || warmedMoodsRef.current) return;
    const navConn = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
    if (navConn?.saveData) return;
    warmedMoodsRef.current = true;
    const warmCovers = () => {
      for (const pill of STAGE_PILLS) {
        const s = getActiveContextSpec(pill.key);
        const valid = s.rooms.filter((r) => (catalog.playlists[r] ?? 0) > 0);
        const firstRoom = rotateRoomsForDay(valid, `${s.key}:${pill.key}`)[0];
        const cover = firstRoom ? catalog.playlist_config[firstRoom]?.cover : undefined;
        if (cover) {
          const img = new Image();
          img.decoding = 'async';
          img.src = getPlaylistCoverThumbUrl(cover);
        }
      }
    };
    const ric = typeof window !== 'undefined' ? window.requestIdleCallback : undefined;
    const idleId = ric ? ric(warmCovers, { timeout: 2400 }) : undefined;
    const timerId = ric ? undefined : setTimeout(warmCovers, 1500);
    return () => {
      if (idleId !== undefined) window.cancelIdleCallback?.(idleId);
      if (timerId !== undefined) clearTimeout(timerId);
    };
  }, [catalog]);

  const pillsDrag = useDragScroll<HTMLDivElement>();
  const roomsDrag = useDragScroll<HTMLDivElement>();
  const erasDrag = useDragScroll<HTMLDivElement>();
  const indicatorRef = useRef<HTMLSpanElement | null>(null);
  const [freshMixSpin, setFreshMixSpin] = useState(false);

  const activeContext = useUiStore((s) => s.homeContext);
  const setActiveContext = useUiStore((s) => s.setHomeContext);

  // Glide shared 2px Amber Gold needle indicator under active Mood Tab
  useLayoutEffect(() => {
    if (!activeContext) return;
    const list = pillsDrag.ref.current;
    const bar = indicatorRef.current;
    if (!list || !bar) return;
    const activeBtn = list.querySelector<HTMLButtonElement>('[role="tab"][aria-selected="true"]');
    if (!activeBtn) return;
    bar.style.transform = `translate3d(${activeBtn.offsetLeft}px, 0, 0) scaleX(${activeBtn.offsetWidth})`;
    bar.style.opacity = '1';
  }, [activeContext, pillsDrag.ref]);

  // Smoothly scroll Curated Rooms carousel back to the start whenever the user switches Mood Tabs
  useEffect(() => {
    if (!activeContext) return;
    const raf = requestAnimationFrame(() => {
      const el = roomsDrag.ref.current;
      if (el && el.scrollLeft > 0) {
        const reduced =
          typeof window !== 'undefined' &&
          window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        el.scrollTo({ left: 0, behavior: reduced ? 'auto' : 'smooth' });
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [activeContext, roomsDrag.ref]);
  const [cinemaVisible, setCinemaVisible] = useState(false);
  const cinemaRef = useRef<HTMLDivElement | null>(null);

  const pinnedRooms = useLibraryStore((s) => s.pinnedRooms);
  const recentPlaylists = useLibraryStore((s) => s.recentPlaylists);
  const recordRecentPlaylist = useLibraryStore((s) => s.recordRecentPlaylist);

  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const sourceLabel = usePlayerStore((s) => s.sourceLabel);
  const sourcePlaylist = usePlayerStore((s) => s.sourcePlaylist);
  const playTracks = usePlayerStore((s) => s.playTracks);
  const togglePlay = usePlayerStore((s) => s.togglePlay);

  // Lazy IntersectionObserver for Screening Room chunk & visuals.json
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

  const spec = useMemo(() => getActiveContextSpec(activeContext), [activeContext]);

  const stageRooms = useMemo(() => {
    if (!catalog) return [];
    const valid = spec.rooms.filter((r) => (catalog.playlists[r] ?? 0) > 0);
    return rotateRoomsForDay(valid, `${spec.key}:${activeContext}`);
  }, [catalog, spec, activeContext]);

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
    // Pinned rooms first (deduped), filled up to 4 slots with recently played rooms
    const merged: string[] = [];
    const seen = new Set<string>();
    for (const p of [...pinnedRooms, ...recentPlaylists]) {
      if (seen.has(p) || (catalog.playlists[p] ?? 0) <= 0) continue;
      seen.add(p);
      merged.push(p);
      if (merged.length >= 4) break;
    }
    return merged;
  }, [catalog, pinnedRooms, recentPlaylists]);

  const freshPool32 = useMemo(() => {
    if (!catalog) return [];
    return pickTopFreshTracks(catalog.tracks, 32);
  }, [catalog]);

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
    void import('@/services/heroSessionEngine')
      .then(({ buildHeroSession }) => {
        cachedBuildHeroSession = buildHeroSession;
        const queue = buildHeroSession(catalog, activeContext, snap);
        if (!queue.length) return;
        playTracks(queue, 0, { sourceLabel: spec.title });
        showToast(`Spinning ${spec.title}`);
      })
      .catch(() => {});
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
    if (!isFullReady && roomTracks.length < (catalog.playlists[roomName] ?? 0)) {
      void fetchFullCatalog()
        .then((full) => {
          const fullRoomTracks = full.tracks.filter(
            (t) => !t.hidden && t.playlists.includes(roomName),
          );
          usePlayerStore.getState().hydrateQueueTracks(roomName, fullRoomTracks);
        })
        .catch(() => {});
    }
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
            className="relative flex items-center gap-5 sm:gap-6 overflow-x-auto hide-scrollbar fade-edges-x pr-8 cursor-grab active:cursor-grabbing overscroll-x-contain"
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
                  className={`relative min-h-[40px] pb-2.5 pt-2 text-[13px] leading-snug tracking-[-0.01em] whitespace-nowrap flex-shrink-0 transition-colors active:scale-[0.97] focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-amber-gold/70 rounded-md cursor-pointer ${
                    active
                      ? 'font-extrabold text-ivory-bright'
                      : 'font-medium text-slate-400 hover:text-ivory-bright'
                  }`}
                >
                  <span>{label}</span>
                </button>
              );
            })}
            <span
              ref={indicatorRef}
              aria-hidden="true"
              className="pointer-events-none absolute left-0 bottom-0 h-[2px] w-px origin-left rounded-full bg-amber-gold shadow-[0_0_10px_rgba(246,184,86,0.75)] opacity-0 transition-transform duration-300 ease-[cubic-bezier(0.22,1,0.36,1)]"
            />
          </div>
        </div>

        {/* The Vinyl Stage Hero — Mobile-First Intact Vinyl Sleeve + Houdini Morphing Aura */}
        <div
          className="hero-stage-aura relative overflow-hidden rounded-3xl border border-white/[0.08] shadow-[0_24px_56px_-22px_rgba(0,0,0,0.85)]"
          style={
            {
              '--hero-a1-r': heroTheme.a1[0],
              '--hero-a1-g': heroTheme.a1[1],
              '--hero-a1-b': heroTheme.a1[2],
              '--hero-a2-r': heroTheme.a2[0],
              '--hero-a2-g': heroTheme.a2[1],
              '--hero-a2-b': heroTheme.a2[2],
            } as CSSProperties
          }
        >
          {/* Mood-tinted 1px top specular hairline matching EditorialDetailHero */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-x-0 top-0 h-px"
            style={{
              background: `linear-gradient(to right, transparent, ${heroTheme.accent}66, transparent)`,
            }}
          />
          <div className="relative z-10 p-5 sm:p-7">
            <div className="grid grid-cols-[minmax(0,1fr)_auto] items-start sm:items-center gap-x-4 gap-y-3.5 sm:gap-x-6 sm:gap-y-3">
              {/* Left Editorial Copy */}
              <div key={activeContext} className="hero-swap-in min-w-0 space-y-2">
                <div className="flex items-center gap-2.5 h-4 overflow-hidden whitespace-nowrap">
                  <span
                    className="inline-flex min-w-0 items-center gap-1.5 text-[10px] sm:text-[11px] leading-none font-mono font-bold uppercase tracking-[0.14em] sm:tracking-[0.22em] transition-colors duration-300"
                    style={{ color: heroTheme.accent }}
                  >
                    <span
                      className={`h-1.5 w-1.5 rounded-full flex-shrink-0 transition-colors duration-300 ${isHeroPlaying ? 'animate-pulse' : ''}`}
                      style={{ background: heroTheme.accent }}
                    />
                    <span className="truncate">
                      {spec.eyebrow}
                      {isHeroPlaying && <span className="hidden sm:inline"> · Spinning</span>}
                    </span>
                  </span>
                  {isHeroPlaying ? (
                    <span aria-hidden="true" className="inline-flex items-end gap-[2.5px] h-3">
                      {[0, 140, 280].map((delay) => (
                        <span
                          key={delay}
                          className="mini-eq-bar w-[2px] h-full rounded-full"
                          style={{ background: heroTheme.accent, animationDelay: `${delay}ms` }}
                        />
                      ))}
                    </span>
                  ) : (
                    <span
                      aria-hidden="true"
                      className="hidden sm:inline font-mono text-[9.5px] tracking-[0.16em] text-slate-400/75"
                    >
                      33⅓ RPM
                    </span>
                  )}
                </div>

                <h1 className="text-[25px] sm:text-[34px] font-extrabold tracking-[-0.03em] text-ivory-bright leading-[1.08]">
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
                        onError={(e) =>
                          handleCoverImageError(
                            e.currentTarget,
                            getPlaylistCoverUrl(
                              catalog.playlist_config[heroPreviewRooms[0] ?? '']?.cover,
                            ),
                          )
                        }
                        className="hero-swap-in h-full w-full object-cover"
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
                          key={heroPreviewRooms[2]}
                          src={getPlaylistCoverThumbUrl(
                            catalog.playlist_config[heroPreviewRooms[2]]?.cover,
                          )}
                          alt=""
                          width={96}
                          height={96}
                          loading="lazy"
                          decoding="async"
                          onError={(e) =>
                            handleCoverImageError(
                              e.currentTarget,
                              getPlaylistCoverUrl(
                                catalog.playlist_config[heroPreviewRooms[2] ?? '']?.cover,
                              ),
                            )
                          }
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
                          key={heroPreviewRooms[1]}
                          src={getPlaylistCoverThumbUrl(
                            catalog.playlist_config[heroPreviewRooms[1]]?.cover,
                          )}
                          alt=""
                          width={106}
                          height={106}
                          loading="lazy"
                          decoding="async"
                          onError={(e) =>
                            handleCoverImageError(
                              e.currentTarget,
                              getPlaylistCoverUrl(
                                catalog.playlist_config[heroPreviewRooms[1] ?? '']?.cover,
                              ),
                            )
                          }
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
                          key={heroPreviewRooms[0]}
                          src={getPlaylistCoverThumbUrl(
                            catalog.playlist_config[heroPreviewRooms[0]]?.cover,
                          )}
                          alt=""
                          width={112}
                          height={112}
                          loading="eager"
                          fetchPriority="high"
                          decoding="async"
                          onError={(e) =>
                            handleCoverImageError(
                              e.currentTarget,
                              getPlaylistCoverUrl(
                                catalog.playlist_config[heroPreviewRooms[0] ?? '']?.cover,
                              ),
                            )
                          }
                          className="hero-swap-in h-full w-full object-cover"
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
                  className={`inline-flex min-h-[42px] min-w-[148px] justify-center items-center gap-2 whitespace-nowrap flex-shrink-0 rounded-full px-4 py-2.5 sm:px-5 text-[12.5px] sm:text-[13px] leading-none font-extrabold active:scale-[0.97] transition-all cursor-pointer disabled:opacity-60 ${
                    isHeroPlaying
                      ? 'bg-amber-gold text-obsidian-950 shadow-[0_8px_24px_-4px_rgba(246,184,86,0.45)]'
                      : 'bg-matte-ivory text-obsidian-950 shadow-[0_8px_24px_-4px_rgba(246,184,86,0.28)] hover:bg-white hover:shadow-[0_10px_28px_-4px_rgba(246,184,86,0.42)]'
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
                    onClick={() => {
                      setFreshMixSpin(true);
                      spinFreshHeroSession();
                    }}
                    aria-label="Spin a fresh mix for this session"
                    title="Fresh Mix"
                    className="hero-swap-in inline-flex min-h-[42px] items-center gap-1.5 whitespace-nowrap flex-shrink-0 rounded-full border border-white/[0.11] bg-white/[0.06] px-3.5 py-2.5 text-xs leading-none font-bold text-ivory-bright/90 hover:bg-white/[0.11] hover:border-amber-gold/35 hover:text-amber-gold active:scale-[0.97] transition-colors cursor-pointer"
                  >
                    <RefreshCw
                      onAnimationEnd={() => setFreshMixSpin(false)}
                      className={`h-3 w-3 flex-shrink-0 ${freshMixSpin ? 'spin-once' : ''}`}
                      aria-hidden="true"
                    />
                    <span>Fresh Mix</span>
                  </button>
                )}
              </div>
            </div>

            {/* Cinematic Mood Sonic Palette (wraps cleanly inside Hero with zero right-edge clipping) */}
            {spec.genres.length > 0 && (
              <div className="mt-4 pt-3 border-t border-white/[0.08] flex flex-wrap items-center gap-2 min-w-0">
                <span className="hidden sm:inline-flex items-center gap-1.5 font-mono text-[10px] font-semibold uppercase tracking-[0.16em] leading-none text-slate-400 flex-shrink-0">
                  <span
                    aria-hidden="true"
                    className="h-1 w-1 rounded-full"
                    style={{ background: heroTheme.accent }}
                  />
                  Sonic Palette
                </span>
                <div className="flex flex-wrap items-center gap-1.5 min-w-0 flex-1">
                  {spec.genres.map((g) => {
                    const label = typeof g === 'string' ? g : g[0];
                    const slug = typeof g === 'string' ? g : g[1];
                    return (
                      <button
                        key={slug}
                        type="button"
                        aria-label={`Explore ${label} genre`}
                        onClick={() => {
                          triggerHaptic('light');
                          navigate(`/genre/${encodeURIComponent(slug)}`);
                        }}
                        className="relative group inline-flex items-center gap-1.5 rounded-full border border-white/[0.09] bg-white/[0.05] px-2.5 sm:px-3 py-1.5 text-[11px] leading-none font-semibold text-ivory-bright/90 hover:bg-amber-gold/12 hover:border-amber-gold/40 hover:text-amber-gold active:scale-[0.97] transition-colors whitespace-nowrap flex-shrink-0 cursor-pointer before:content-[''] before:absolute before:-inset-y-2 before:-inset-x-0.5"
                      >
                        <span
                          aria-hidden="true"
                          className="h-1.5 w-1.5 rounded-full flex-shrink-0"
                          style={{
                            background: heroTheme.accent,
                            boxShadow: `0 0 8px ${heroTheme.accent}`,
                          }}
                        />
                        <span>{label}</span>
                        <ChevronRight
                          className="h-2.5 w-2.5 text-slate-400/80 group-hover:text-amber-gold group-hover:translate-x-0.5 transition-transform flex-shrink-0"
                          aria-hidden="true"
                        />
                      </button>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>

        {isError && !catalog && (
          <button
            type="button"
            onClick={() => location.reload()}
            className="mx-auto block rounded-full bg-matte-ivory px-4 py-2 text-xs font-bold text-obsidian-950"
          >
            Retry
          </button>
        )}

        {/* Loading skeleton matching horizontal RoomCard rail shape (zero CLS on boot.json resolve) */}
        {!isError && (isLoading || !catalog) && (
          <div className="space-y-3 pt-1 animate-pulse" aria-busy="true">
            <div className="flex items-center justify-between gap-2">
              <div className="h-5 w-40 rounded bg-white/[0.06]" />
              <div className="h-4 w-24 rounded bg-white/[0.05]" />
            </div>
            <div className="flex gap-3 overflow-hidden">
              {['sk-1', 'sk-2', 'sk-3', 'sk-4', 'sk-5'].map((k) => (
                <div key={k} className="w-36 sm:w-44 flex-shrink-0 space-y-1.5">
                  <div className="aspect-square rounded-2xl bg-white/[0.05]" />
                  <div className="h-5 w-2/3 rounded bg-white/[0.04]" />
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Curated Rooms Horizontal Rail (directly connected beneath Hero so Mood Tabs drive both!) */}
        {catalog && (
          <div className="space-y-3 pt-1">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-sm sm:text-base font-extrabold text-ivory-bright tracking-tight truncate">
                {activeContext === 'auto' ? 'Curated for Right Now' : `${spec.eyebrow} Rooms`}
              </h2>
              <button
                type="button"
                onClick={() => navigate('/vault?tab=rooms')}
                className="relative inline-flex items-center gap-1 py-1 text-xs font-semibold leading-none text-slate-400 hover:text-ivory-bright transition-colors whitespace-nowrap flex-shrink-0 cursor-pointer before:content-[''] before:absolute before:-inset-y-2 before:-inset-x-2"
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

        {/* Jump Back In (Pinned-first + Recently Played, cleanly below Curated Rooms) */}
        {catalog && jumpBackRooms.length > 0 && (
          <div className="space-y-3 pt-2">
            <h2 className="text-sm sm:text-base font-extrabold text-ivory-bright tracking-tight">
              Jump Back In
            </h2>
            <div
              className={`grid gap-2 sm:gap-2.5 ${
                jumpBackRooms.length === 1
                  ? 'grid-cols-1 max-w-sm'
                  : jumpBackRooms.length === 2
                    ? 'grid-cols-2'
                    : jumpBackRooms.length === 3
                      ? 'grid-cols-2 sm:grid-cols-3'
                      : 'grid-cols-2 sm:grid-cols-4'
              }`}
            >
              {jumpBackRooms.map((pl) => {
                const cfg = catalog.playlist_config[pl];
                const count = catalog.playlists[pl] ?? 0;
                const spinning = isPlaying && sourcePlaylist === pl;
                return (
                  <article
                    key={pl}
                    className={`group relative flex items-center justify-between gap-2 rounded-2xl border p-1.5 sm:p-2 transition-[colors,transform] active:scale-[0.985] ${
                      spinning
                        ? 'border-amber-gold/45 bg-amber-gold/[0.08]'
                        : 'border-white/10 bg-white/[0.04] hover:bg-white/[0.08] hover:border-white/20'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => navigate(`/playlist/${encodeURIComponent(pl)}`)}
                      aria-label={`Open ${pl} (${count} tracks)`}
                      className="flex items-center gap-2.5 min-w-0 flex-1 text-left cursor-pointer after:content-[''] after:absolute after:inset-0 after:z-10 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/75"
                    >
                      <img
                        loading="lazy"
                        decoding="async"
                        width={48}
                        height={48}
                        src={getPlaylistCoverThumbUrl(cfg?.cover)}
                        alt={pl}
                        onError={(e) =>
                          handleCoverImageError(e.currentTarget, getPlaylistCoverUrl(cfg?.cover))
                        }
                        className="h-11 w-11 sm:h-12 sm:w-12 rounded-xl object-cover flex-shrink-0 bg-obsidian-800 ring-1 ring-inset ring-white/[0.12]"
                      />
                      <div className="min-w-0 flex-1">
                        <h3
                          dir="auto"
                          className={`text-[11px] sm:text-xs font-bold leading-tight line-clamp-2 transition-colors ${
                            spinning
                              ? 'text-amber-gold'
                              : 'text-ivory-bright group-hover:text-amber-gold'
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
                      className={`relative z-20 inline-flex h-8 w-8 items-center justify-center rounded-full border transition-colors active:scale-95 flex-shrink-0 cursor-pointer before:content-[''] before:absolute before:-inset-1 ${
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
          {/* 2.5. Collector's Table Diptych: The Daily Pressing + Blind Listen */}
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.3fr_1fr] lg:items-stretch">
            <Suspense
              fallback={<div className="h-[196px] rounded-3xl bg-white/[0.03] animate-pulse" />}
            >
              <DailyPressingCard catalog={catalog} />
            </Suspense>
            <Suspense
              fallback={
                <div className="h-[104px] rounded-3xl border border-white/10 bg-white/[0.03] animate-pulse" />
              }
            >
              <BlindListenCard catalog={catalog} />
            </Suspense>
          </div>

          {/* 3. Fresh Drops (Isolated currentTrackId subscription + 4->8 Peek) */}
          <FreshDropsSection freshPool32={freshPool32} />

          {/* 4. Screening Room (Lazy-Split Chunk + IntersectionObserver, Native 16:9 Thumbs) */}
          <section
            ref={cinemaRef}
            aria-label="Screening Room"
            className="min-h-[210px] md:min-h-[460px] home-defer-section"
          >
            {cinemaVisible ? (
              <Suspense fallback={<ScreeningRoomSkeleton />}>
                <ScreeningRoomSection />
              </Suspense>
            ) : (
              <ScreeningRoomSkeleton />
            )}
          </section>

          {/* 5. By Era Strip */}
          <section aria-label="By Era" className="space-y-3 home-defer-section">
            <div className="flex items-center justify-between">
              <h2 className="text-sm sm:text-base font-extrabold text-ivory-bright tracking-tight">
                By Era
              </h2>
              <button
                type="button"
                onClick={() => navigate('/vault?tab=eras')}
                className="relative inline-flex items-center gap-1 py-1 text-xs font-semibold leading-none text-slate-400 hover:text-ivory-bright transition-colors whitespace-nowrap cursor-pointer before:content-[''] before:absolute before:-inset-y-2 before:-inset-x-2"
              >
                <span>All Eras</span>
                <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>

            <div
              ref={erasDrag.ref}
              {...erasDrag.dragHandlers}
              className="flex gap-3 overflow-x-auto hide-scrollbar fade-edges-x pr-8 cursor-grab active:cursor-grabbing overscroll-x-contain"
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
        </>
      )}
    </div>
  );
}
