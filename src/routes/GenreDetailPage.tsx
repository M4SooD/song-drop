import type { HydratedCatalog, Track } from '@shared/types';
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import {
  DECADE_FILTERS,
  DetailLoadingSkeleton,
  EditorialDetailHero,
  type FilterPill,
  formatTotalRuntime,
  getTopArtists,
  getYearSpan,
  handleCoverFallback,
  isQueueMatchingContext,
  matchesDecade,
  RoomPillRail,
  StickyFilterRail,
  safeDecodeParam,
  useHeroOutOfView,
} from '@/components/detail/DetailShared';
import { VirtualTrackList } from '@/components/lists/VirtualTrackList';
import { FALLBACK_COVER, getTrackCoverUrl } from '@/data/homeContexts';
import { useCatalog } from '@/hooks/useCatalog';
import { useDragScroll } from '@/hooks/useDragScroll';
import { triggerHaptic } from '@/services/telegram';
import { usePlayerStore } from '@/stores/playerStore';
import { foldSearchText, isEraPlaylist, splitTrackArtists } from '@/workers/catalogEngine';

function pickMosaicCovers(tracks: Track[]): string[] {
  const covers: string[] = [];
  const seenArtists = new Set<string>();
  const seenUrls = new Set<string>();
  for (const t of tracks) {
    if (!t.cover_url) continue;
    const a = foldSearchText(splitTrackArtists(t.artist)[0] ?? '');
    if (a && seenArtists.has(a)) continue;
    const url = getTrackCoverUrl(t);
    if (seenUrls.has(url)) continue;
    if (a) seenArtists.add(a);
    seenUrls.add(url);
    covers.push(url);
    if (covers.length >= 4) break;
  }
  return covers;
}

export function GenreDetailPage() {
  const { name } = useParams();
  const navigate = useNavigate();
  const genreName = safeDecodeParam(name);
  const { catalog, isLoading, isFullReady, isError } = useCatalog();
  const currentTrackId = usePlayerStore((s) => s.queue[s.currentIndex]?.id ?? null);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const activeSourceLabel = usePlayerStore((s) => s.sourceLabel);
  const activeSourcePlaylist = usePlayerStore((s) => s.sourcePlaylist);
  const queueLen = usePlayerStore((s) => s.queue.length);
  const playTracks = usePlayerStore((s) => s.playTracks);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const artistsDrag = useDragScroll<HTMLDivElement>();

  const { heroRef, scrolledPast: showMiniHeader } = useHeroOutOfView();
  const scrollToIndexRef = useRef<((idx: number) => void) | null>(null);

  const [query, setQuery] = useState('');
  const [activeDecade, setActiveDecade] = useState<string>('All');
  const deferredQuery = useDeferredValue(query);

  useEffect(() => {
    if (!genreName) return;
    document.title = `${genreName} — The Song Drop`;
    setQuery('');
    setActiveDecade('All');
    return () => {
      document.title = 'The Song Drop';
    };
  }, [genreName]);

  const genreTracks = useMemo(() => {
    if (!catalog || !genreName) return [];
    const target = foldSearchText(genreName);
    return catalog.tracks.filter(
      (t) => !t.hidden && t.genres.some((g) => foldSearchText(g) === target),
    );
  }, [catalog, genreName]);

  const searchIndex = useMemo(
    () =>
      genreTracks.map((t) => ({
        track: t,
        hay: foldSearchText(`${t.title} ${t.artist} ${t.album} ${t.year}`),
      })),
    [genreTracks],
  );

  const topArtists = useMemo(() => {
    if (!catalog) return [];
    const names = getTopArtists(genreTracks, 10);
    const byFold = new Map<string, HydratedCatalog['all_artists'][number]>();
    for (const a of catalog.all_artists) byFold.set(foldSearchText(a.name), a);
    return names.map((n) => ({
      name: n,
      img: byFold.get(foldSearchText(n))?.img ?? '',
    }));
  }, [catalog, genreTracks]);

  const relatedRooms = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of genreTracks) {
      for (const pl of t.playlists) {
        if (!isEraPlaylist(pl)) counts.set(pl, (counts.get(pl) ?? 0) + 1);
      }
    }
    return [...counts.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 6)
      .map(([room]) => room);
  }, [genreTracks]);

  const filteredTracks = useMemo(() => {
    const q = foldSearchText(deferredQuery);
    const base: Track[] = [];
    for (const entry of searchIndex) {
      const { track: t, hay } = entry;
      if (!matchesDecade(t.year, activeDecade)) continue;
      if (q && !hay.includes(q)) continue;
      base.push(t);
    }
    return base;
  }, [searchIndex, activeDecade, deferredQuery]);

  const mosaicCovers = useMemo(() => pickMosaicCovers(genreTracks), [genreTracks]);
  const runtime = useMemo(() => formatTotalRuntime(genreTracks), [genreTracks]);
  const yearSpan = useMemo(() => getYearSpan(genreTracks), [genreTracks]);

  const decadePills = useMemo<FilterPill[]>(() => {
    const decCounts = new Map<string, number>();
    for (const t of genreTracks) {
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
        label: dec,
      }),
    );
  }, [genreTracks]);

  const activeTrackIndexInList = useMemo(
    () => (currentTrackId ? filteredTracks.findIndex((t) => t.id === currentTrackId) : -1),
    [currentTrackId, filteredTracks],
  );

  const isFiltered = activeDecade !== 'All' || deferredQuery.trim().length > 0;

  const handleMiniPlayToggle = useCallback(() => {
    if (!filteredTracks.length) return;
    if (isQueueMatchingContext(filteredTracks, isFiltered, genreName, undefined)) {
      triggerHaptic('light');
      void togglePlay();
      return;
    }
    triggerHaptic('medium');
    playTracks(filteredTracks, 0, { sourceLabel: genreName, shuffle: false });
  }, [filteredTracks, isFiltered, genreName, togglePlay, playTracks]);

  const handleJumpToActive = useCallback(() => {
    scrollToIndexRef.current?.(activeTrackIndexInList);
  }, [activeTrackIndexInList]);

  const handleEmptyReset = useCallback(() => {
    setQuery('');
    setActiveDecade('All');
  }, []);

  if (isError && !catalog) {
    return (
      <div className="rounded-3xl border border-white/10 bg-obsidian-900/90 p-6 text-center space-y-3">
        <p className="text-xs font-semibold text-slate-300">Could not load catalog.</p>
        <button
          type="button"
          onClick={() => location.reload()}
          className="inline-flex min-h-10 items-center rounded-full bg-matte-ivory px-4 py-2 text-xs font-extrabold text-obsidian-950 hover:bg-ivory-bright active:scale-[0.97] transition-[transform,background-color] cursor-pointer"
        >
          Retry
        </button>
      </div>
    );
  }

  if (isLoading || !catalog || (!isFullReady && genreTracks.length === 0)) {
    return <DetailLoadingSkeleton />;
  }

  const miniIsPlaying =
    isPlaying &&
    queueLen > 0 &&
    !activeSourcePlaylist &&
    activeSourceLabel === genreName &&
    isQueueMatchingContext(filteredTracks, isFiltered, genreName, undefined);

  const primaryCover = mosaicCovers[0] ?? getTrackCoverUrl(genreTracks[0]);

  return (
    <div className="space-y-5">
      <EditorialDetailHero
        ambientCover={primaryCover}
        accentColor="#f6b856"
        title={genreName}
        linerNote={catalog.genres[genreName]?.desc || `Curated ${genreName} archive.`}
        tracks={filteredTracks}
        isFiltered={isFiltered}
        sourceLabel={genreName}
        artwork={
          mosaicCovers.length >= 4 ? (
            <div className="grid grid-cols-2 gap-[2px] h-24 w-24 sm:h-48 sm:w-48 overflow-hidden rounded-2xl border border-white/15 bg-obsidian-950 shadow-[0_24px_56px_rgba(0,0,0,0.8)]">
              {mosaicCovers.map((src) => (
                <img
                  key={src}
                  src={src}
                  alt=""
                  width={96}
                  height={96}
                  fetchPriority="high"
                  decoding="async"
                  onError={(e) => handleCoverFallback(e.currentTarget)}
                  className="h-full w-full object-cover bg-obsidian-800"
                />
              ))}
            </div>
          ) : (
            <div className="h-24 w-24 sm:h-48 sm:w-48 overflow-hidden rounded-2xl border border-white/15 bg-obsidian-800 shadow-[0_24px_56px_rgba(0,0,0,0.8)]">
              <img
                src={getTrackCoverUrl(genreTracks[0])}
                alt={genreName}
                width={192}
                height={192}
                fetchPriority="high"
                decoding="async"
                onError={(e) => handleCoverFallback(e.currentTarget)}
                className="h-full w-full object-cover"
              />
            </div>
          )
        }
        eyebrow={
          <span className="inline-flex items-center rounded-full border border-amber-gold/35 bg-amber-gold/12 px-2.5 py-1 text-[10px] font-mono font-bold uppercase tracking-[0.16em] text-amber-gold">
            Sonic Genre
          </span>
        }
        metaLine={
          <>
            <span>{genreTracks.length} curated drops</span>
            {runtime && <span>· {runtime}</span>}
            {yearSpan && <span>· {yearSpan}</span>}
          </>
        }
      />

      {/* Signature Artists in this Genre */}
      {topArtists.length > 0 && (
        <section aria-label="Signature artists" className="space-y-2.5">
          <h2 className="text-xs sm:text-sm font-extrabold uppercase tracking-[0.12em] text-slate-300">
            Signature Voices
          </h2>
          <div
            ref={artistsDrag.ref}
            {...artistsDrag.dragHandlers}
            className="flex items-center gap-2 overflow-x-auto hide-scrollbar fade-edges-x pr-6 cursor-grab active:cursor-grabbing overscroll-x-contain"
          >
            {topArtists.map((a) => (
              <button
                key={a.name}
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  navigate(`/artist/${encodeURIComponent(a.name)}`);
                }}
                className="group inline-flex min-h-[40px] max-w-[220px] items-center gap-2 rounded-full border border-white/10 bg-white/[0.04] pl-1.5 pr-3.5 py-1 hover:border-amber-gold/40 hover:bg-amber-gold/10 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 transition-[transform,background-color,border-color,color] flex-shrink-0 cursor-pointer"
              >
                <img
                  loading="lazy"
                  decoding="async"
                  width={28}
                  height={28}
                  src={a.img ? `/api/cover?url=${encodeURIComponent(a.img)}` : FALLBACK_COVER}
                  alt=""
                  onError={(e) => handleCoverFallback(e.currentTarget)}
                  className="h-7 w-7 rounded-full object-cover bg-obsidian-800 flex-shrink-0"
                />
                <span className="min-w-0 truncate text-xs font-bold text-ivory-bright group-hover:text-amber-gold transition-colors">
                  {a.name}
                </span>
              </button>
            ))}
          </div>
        </section>
      )}

      <RoomPillRail title="Related Rooms" rooms={relatedRooms} catalog={catalog} />

      <div ref={heroRef} aria-hidden="true" className="h-px -mb-px pointer-events-none" />
      <StickyFilterRail
        key={genreName}
        pills={decadePills}
        activePill={activeDecade}
        onSelectPill={setActiveDecade}
        searchQuery={query}
        onSearchChange={setQuery}
        totalCount={genreTracks.length}
        filteredCount={filteredTracks.length}
        placeholder={`Filter ${genreTracks.length} ${genreName} drops…`}
        showMiniHeader={showMiniHeader}
        miniTitle={genreName}
        miniCover={primaryCover}
        miniIsPlaying={miniIsPlaying}
        onMiniPlayToggle={handleMiniPlayToggle}
        activeTrackIndexInList={activeTrackIndexInList}
        onJumpToActive={handleJumpToActive}
      />

      <div key={activeDecade} className="hero-swap-in">
        <VirtualTrackList
          tracks={filteredTracks}
          sourceLabel={genreName}
          scrollToIndexRef={scrollToIndexRef}
          emptyMessage={query ? `No drops match "${query}".` : 'No drops in this era.'}
          onEmptyReset={query || activeDecade !== 'All' ? handleEmptyReset : undefined}
        />
      </div>
    </div>
  );
}
