import { ChevronRight, Play, RefreshCw } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { FALLBACK_COVER } from '@/data/homeContexts';
import { useDragScroll } from '@/hooks/useDragScroll';
import { useVisuals } from '@/hooks/useVisuals';
import { triggerHaptic } from '@/services/telegram';
import { useUiStore } from '@/stores/uiStore';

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

function readSeenCinema(tab: 'live' | 'videos'): Set<string> {
  try {
    const raw = localStorage.getItem(`sd_seen_cinema_${tab}`);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.map(String)) : new Set();
  } catch {
    return new Set();
  }
}

function writeSeenCinema(tab: 'live' | 'videos', ids: Set<string>): void {
  try {
    localStorage.setItem(`sd_seen_cinema_${tab}`, JSON.stringify([...ids].slice(-260)));
  } catch {
    // Ignore private browsing quota error
  }
}

export function ScreeningRoomSection() {
  const navigate = useNavigate();
  const openCinema = useUiStore((s) => s.openCinema);
  const cinemaDrag = useDragScroll<HTMLDivElement>();

  const [cinemaTab, setCinemaTab] = useState<'live' | 'videos'>('live');
  const [cinemaGenre, setCinemaGenre] = useState<string>('All');
  const [cinemaSeed, setCinemaSeed] = useState(() => Math.floor(Math.random() * 10_000));

  const visualsQuery = useVisuals(true);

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
    const seenHistory = readSeenCinema(cinemaTab);
    const unseen = pool.filter((v) => !seenHistory.has(v.id));
    const sourcePool = unseen.length >= 6 ? unseen : pool;
    const len = sourcePool.length;
    const step = len > 7 ? 7 : 1;
    const start = (cinemaSeed * 11) % len;
    const picked: typeof pool = [];
    const seenArtists = new Set<string>();
    const seenIds = new Set<string>();
    for (let i = 0; i < len && picked.length < 6; i++) {
      const item = sourcePool[(start + i * step) % len];
      if (!item || seenIds.has(item.id)) continue;
      const aKey = getVisualArtistKey(item.t);
      if (aKey && seenArtists.has(aKey)) continue;
      if (aKey) seenArtists.add(aKey);
      seenIds.add(item.id);
      picked.push(item);
    }
    if (picked.length < 6) {
      for (let i = 0; i < len && picked.length < 6; i++) {
        const item = sourcePool[(start + i) % len];
        if (!item || seenIds.has(item.id)) continue;
        seenIds.add(item.id);
        picked.push(item);
      }
    }
    return picked;
  }, [cinemaFullPool, cinemaSeed, cinemaTab]);

  // Persist shown screening IDs so every visit surfaces fresh, unseen videos
  useEffect(() => {
    if (!cinemaItems.length) return;
    const seen = readSeenCinema(cinemaTab);
    const nextSeen = seen.size >= Math.max(0, cinemaFullPool.length - 6) ? new Set<string>() : seen;
    for (const v of cinemaItems) nextSeen.add(v.id);
    writeSeenCinema(cinemaTab, nextSeen);
  }, [cinemaItems, cinemaTab, cinemaFullPool.length]);

  const totalVisuals =
    (visualsQuery.data?.live.length ?? 0) + (visualsQuery.data?.videos.length ?? 0);

  // Smoothly scroll Screening Room rail back to start when tab, genre, or seed changes
  const railResetKey = `${cinemaTab}:${cinemaGenre}:${cinemaSeed}`;
  useEffect(() => {
    if (!railResetKey) return;
    const raf = requestAnimationFrame(() => {
      const el = cinemaDrag.ref.current;
      if (el && el.scrollLeft > 0) {
        el.scrollTo({ left: 0, behavior: 'smooth' });
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [railResetKey, cinemaDrag.ref]);

  return (
    <div className="space-y-3">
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
        <div className="flex items-center gap-2 sm:gap-2.5">
          <div
            role="tablist"
            aria-label="Screening Room Category"
            className="inline-flex rounded-full border border-white/[0.09] bg-white/[0.05] backdrop-blur-md p-0.5 text-[11px] font-bold"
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
                      const nextTab = tabKey === 'live' ? 'videos' : 'live';
                      setCinemaTab(nextTab);
                      const nextIdx = nextTab === 'live' ? 0 : 1;
                      e.currentTarget.parentElement
                        ?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
                        [nextIdx]?.focus();
                    }
                  }}
                  onClick={() => {
                    triggerHaptic('selection');
                    setCinemaTab(tabKey);
                  }}
                  className={`relative rounded-full px-3 py-1.5 leading-none transition-all cursor-pointer before:content-[''] before:absolute before:-inset-y-2 before:-inset-x-0.5 ${
                    active
                      ? 'bg-matte-ivory text-obsidian-950 font-extrabold shadow-sm'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  {tabKey === 'live' ? (
                    'Live'
                  ) : (
                    <>
                      <span className="sm:hidden">Videos</span>
                      <span className="hidden sm:inline">Music Videos</span>
                    </>
                  )}
                </button>
              );
            })}
          </div>
          <button
            type="button"
            onClick={() => {
              const params = new URLSearchParams({ tab: 'visuals', cat: cinemaTab });
              if (cinemaGenre !== 'All') params.set('genre', cinemaGenre);
              navigate(`/vault?${params.toString()}`);
            }}
            className="relative inline-flex items-center gap-1 py-1 text-xs font-semibold leading-none text-slate-400 hover:text-white transition-colors whitespace-nowrap cursor-pointer before:content-[''] before:absolute before:-inset-y-2 before:-inset-x-2"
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
              className={`rounded-full border px-3.5 py-1.5 min-h-[36px] text-[11.5px] leading-none whitespace-nowrap flex-shrink-0 transition-all cursor-pointer ${
                active
                  ? 'border-amber-gold/40 bg-amber-gold/15 text-amber-gold font-bold shadow-[0_0_16px_rgba(246,184,86,0.14)]'
                  : 'border-white/[0.08] bg-white/[0.04] text-slate-300 font-semibold hover:bg-white/[0.09] hover:text-white hover:border-white/[0.16]'
              }`}
            >
              {genre}
            </button>
          );
        })}
      </div>

      {/* Mobile Horizontal Rail · Desktop 3x2 Boutique Cinema Wall */}
      <div
        ref={cinemaDrag.ref}
        {...cinemaDrag.dragHandlers}
        className="flex gap-3 overflow-x-auto hide-scrollbar fade-edges-x pr-5 min-h-[176px] cursor-grab active:cursor-grabbing overscroll-x-contain md:grid md:grid-cols-3 md:gap-4 md:overflow-visible md:pr-0 md:cursor-auto md:[mask-image:none] md:[-webkit-mask-image:none]"
      >
        {visualsQuery.isError ? (
          <div className="md:col-span-3 flex w-full items-center justify-between rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-5 text-xs text-slate-400">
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
          ['sk-a', 'sk-b', 'sk-c', 'sk-d', 'sk-e', 'sk-f'].map((skKey) => (
            <div
              key={skKey}
              className="w-60 sm:w-64 md:w-full flex-shrink-0 space-y-2 animate-pulse"
            >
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
              className="group w-60 sm:w-64 md:w-full flex-shrink-0 space-y-1.5 text-left cursor-pointer"
            >
              <div className="relative aspect-video overflow-hidden rounded-2xl border border-white/10 bg-obsidian-800 shadow-lg">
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
                  className="h-full w-full object-cover transition-transform duration-500 group-hover:scale-105"
                />
                <div className="absolute inset-0 bg-gradient-to-t from-black/70 via-transparent to-black/25" />
                <div className="absolute top-2 inset-x-2 flex items-center justify-between text-[10px] leading-none font-mono font-bold text-white">
                  <span className="rounded-full bg-black/70 backdrop-blur-sm px-2 py-0.5 tracking-widest">
                    {cinemaTab === 'videos' ? 'MV' : 'LIVE'}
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
    </div>
  );
}
