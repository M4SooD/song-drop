import type { HydratedCatalog, Track, VisualItem } from '@shared/types';
import { Play } from 'lucide-react';
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import {
  DECADE_FILTERS,
  DetailLoadingSkeleton,
  EditorialDetailHero,
  type FilterPill,
  formatTotalRuntime,
  getTopGenres,
  getYearSpan,
  handleCoverFallback,
  isQueueMatchingContext,
  matchesArtistWordBoundary,
  matchesDecade,
  matchesExactArtist,
  RoomPillRail,
  StickyFilterRail,
  safeDecodeParam,
  useHeroOutOfView,
} from '@/components/detail/DetailShared';
import { VirtualTrackList } from '@/components/lists/VirtualTrackList';
import { FALLBACK_COVER, getTrackCoverUrl } from '@/data/homeContexts';
import { useCatalog } from '@/hooks/useCatalog';
import { useDragScroll } from '@/hooks/useDragScroll';
import { useVisuals } from '@/hooks/useVisuals';
import { triggerHaptic } from '@/services/telegram';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';
import { foldSearchText, isEraPlaylist, splitTrackArtists } from '@/workers/catalogEngine';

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

  const handleJumpToActive = useCallback(() => {
    scrollToIndexRef.current?.(activeTrackIndexInList);
  }, [activeTrackIndexInList]);

  const handleResetFilters = useCallback(() => {
    setQuery('');
    setActiveYear('All');
  }, []);

  if (isError && !catalog) {
    return (
      <div className="rounded-3xl border border-white/10 bg-obsidian-900/90 p-6 text-center space-y-3">
        <p className="text-xs font-semibold text-slate-300">Could not load catalog.</p>
        <button
          type="button"
          onClick={() => location.reload()}
          className="inline-flex min-h-10 items-center rounded-full bg-matte-ivory px-4 py-2 text-xs font-extrabold text-obsidian-950 hover:bg-amber-gold active:scale-[0.97] transition-[transform,background-color] cursor-pointer"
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
            <div className="flex flex-nowrap items-center justify-start gap-1.5 overflow-x-auto no-scrollbar max-w-full py-1">
              {topGenres.map((g) => (
                <button
                  key={g}
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    navigate(`/genre/${encodeURIComponent(g)}`);
                  }}
                  className="relative inline-flex shrink-0 items-center rounded-full border border-white/12 bg-white/[0.05] px-2.5 py-1 text-[10.5px] leading-tight font-semibold text-slate-200 before:absolute before:-inset-y-2 before:inset-x-0 hover:border-amber-gold/45 hover:text-amber-gold active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 transition-[transform,background-color,border-color,color] cursor-pointer"
                >
                  <span className="truncate">{g}</span>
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
            <h2 className="text-xs sm:text-sm font-extrabold uppercase tracking-[0.12em] text-ivory-bright/90">
              Screening Room
            </h2>
            <span className="text-[11px] font-mono text-slate-400 tabular-nums">
              {matchingVisuals.length} {matchingVisuals.length === 1 ? 'video' : 'videos'}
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
                className="group w-56 sm:w-60 flex-shrink-0 text-left space-y-1.5 rounded-2xl active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 transition-transform cursor-pointer"
              >
                <div className="relative aspect-video overflow-hidden rounded-2xl border border-white/10 ring-1 ring-inset ring-white/[0.12] bg-obsidian-800 group-hover:border-amber-gold/35 transition-colors">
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
                  <span className="absolute top-2 left-2 rounded-full bg-obsidian-950/80 border border-white/10 px-2 py-0.5 text-[9px] font-mono font-bold uppercase tracking-wider text-amber-soft">
                    {v.kind === 'videos' ? 'MV' : 'LIVE'}
                  </span>
                  <div className="pointer-events-none absolute inset-0 flex items-center justify-center">
                    <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-obsidian-950/80 border border-white/20 text-ivory-bright shadow-lg group-hover:scale-105 group-hover:bg-amber-gold group-hover:text-obsidian-950 group-hover:border-amber-gold transition-[transform,background-color,border-color,color]">
                      <Play className="h-4 w-4 fill-current ml-0.5" aria-hidden="true" />
                    </span>
                  </div>
                  {v.d && (
                    <span className="absolute bottom-1.5 right-1.5 rounded bg-obsidian-950/85 px-1.5 py-0.5 text-[10px] font-mono font-bold text-ivory-bright tabular-nums">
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
        onJumpToActive={handleJumpToActive}
      />

      <div key={activeYear} className="hero-swap-in">
        <VirtualTrackList
          tracks={filteredTracks}
          sourceLabel={artistName}
          scrollToIndexRef={scrollToIndexRef}
          emptyMessage={query ? `No drops match "${query}".` : 'No drops found.'}
          onEmptyReset={query || activeYear !== 'All' ? handleResetFilters : undefined}
        />
      </div>

      {/* Sonic Neighbors — Related artists sharing the most curated rooms */}
      {sonicNeighbors.length > 0 && (
        <section
          aria-label="Sonic neighbors"
          className="pt-4 border-t border-white/[0.08] space-y-2.5"
        >
          <div className="flex items-center justify-between">
            <h2 className="text-xs sm:text-sm font-extrabold uppercase tracking-[0.12em] text-ivory-bright/90">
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
                className="group inline-flex min-h-[40px] max-w-[220px] min-w-0 items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] pl-1.5 pr-3.5 py-1 hover:border-amber-gold/40 hover:bg-amber-gold/10 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 transition-[transform,background-color,border-color,color] flex-shrink-0 cursor-pointer"
              >
                <img
                  loading="lazy"
                  decoding="async"
                  width={28}
                  height={28}
                  src={n.img ? `/api/cover?url=${encodeURIComponent(n.img)}` : FALLBACK_COVER}
                  alt=""
                  onError={(e) => handleCoverFallback(e.currentTarget)}
                  className="h-7 w-7 flex-shrink-0 rounded-full object-cover bg-obsidian-800 ring-1 ring-inset ring-white/[0.12]"
                />
                <span className="truncate text-xs font-bold text-ivory-bright group-hover:text-amber-gold transition-colors">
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
