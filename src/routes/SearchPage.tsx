import type { ArtistSummary, SearchResultBundle, Track, VisualItem } from '@shared/types';
import {
  ArrowUpRight,
  Clock,
  Compass,
  Disc3,
  Film,
  Loader2,
  Play,
  Search,
  Shuffle,
  Sparkles,
  User,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { VirtualTrackList } from '@/components/lists/VirtualTrackList';
import {
  getPlaylistCoverThumbUrl,
  getPlaylistCoverUrl,
  getTrackCoverUrl,
} from '@/data/homeContexts';
import { useCatalog } from '@/hooks/useCatalog';
import { useVisuals } from '@/hooks/useVisuals';
import { searchInWorker } from '@/services/catalogClient';
import { triggerHaptic } from '@/services/telegram';
import { useLibraryStore } from '@/stores/libraryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';
import {
  foldSearchText,
  formatArtistList,
  isEraPlaylist,
  isGlobalTrack,
  sampleRandomTracks,
  splitTrackArtists,
} from '@/workers/catalogEngine';

type ScopeTab = 'all' | 'tracks' | 'artists' | 'rooms' | 'videos';

const SONIC_COMPASS_SPARKS: Array<{ label: string; query: string }> = [
  { label: '90s', query: '90s' },
  { label: '2000s', query: '2000s' },
  { label: '2026', query: '2026' },
  { label: 'Persian', query: 'Persian' },
  { label: 'Jazz', query: 'Jazz' },
  { label: 'Rain', query: 'Rain' },
  { label: 'Shoegaze', query: 'Shoegaze' },
];

const GENRE_ACCENT_WASHES = [
  'radial-gradient(circle at 85% 15%, rgba(246,184,86,0.18), transparent 62%)',
  'radial-gradient(circle at 85% 15%, rgba(224,116,96,0.16), transparent 62%)',
  'radial-gradient(circle at 85% 15%, rgba(120,162,214,0.16), transparent 62%)',
  'radial-gradient(circle at 85% 15%, rgba(110,186,154,0.15), transparent 62%)',
  'radial-gradient(circle at 85% 15%, rgba(186,138,214,0.16), transparent 62%)',
  'radial-gradient(circle at 85% 15%, rgba(218,158,92,0.17), transparent 62%)',
];

const EMPTY_RESULTS: SearchResultBundle = {
  tracks: [],
  artists: [],
  playlists: [],
  genres: [],
  didYouMean: null,
};

type TopResult =
  | { kind: 'artist'; artist: ArtistSummary }
  | { kind: 'room'; name: string; count: number; cover?: string }
  | { kind: 'track'; track: Track };

export function SearchPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { catalog, isFullReady } = useCatalog();

  const initialQ = searchParams.get('q') ?? '';
  const [query, setQuery] = useState(initialQ);
  const [debouncedQuery, setDebouncedQuery] = useState(initialQ.trim());
  const [results, setResults] = useState<SearchResultBundle>(EMPTY_RESULTS);
  const [isSearching, setIsSearching] = useState(false);
  const [scope, setScope] = useState<ScopeTab>('all');
  const inputRef = useRef<HTMLInputElement>(null);

  const recentSearches = useLibraryStore((s) => s.recentSearches);
  const recordRecentSearch = useLibraryStore((s) => s.recordRecentSearch);
  const removeRecentSearch = useLibraryStore((s) => s.removeRecentSearch);
  const clearRecentSearches = useLibraryStore((s) => s.clearRecentSearches);
  const playTracks = usePlayerStore((s) => s.playTracks);
  const openCinema = useUiStore((s) => s.openCinema);
  const showToast = useUiStore((s) => s.showToast);

  // Sync external URL ?q= changes (e.g. browser Back/Forward) into input
  useEffect(() => {
    const urlQ = searchParams.get('q') ?? '';
    setQuery((prev) => (prev === urlQ ? prev : urlQ));
  }, [searchParams]);

  const updateQuery = useCallback(
    (next: string) => {
      setQuery(next);
      const trimmed = next.trim();
      setSearchParams(
        (prev) => {
          const params = new URLSearchParams(prev);
          if (trimmed) params.set('q', next);
          else params.delete('q');
          return params;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  // Dismiss mobile keyboard smoothly when scrolling results
  useEffect(() => {
    const onScroll = () => {
      if (document.activeElement === inputRef.current && window.scrollY > 24) {
        inputRef.current?.blur();
      }
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const hasQuery = query.trim().length > 0;
  const visualsQuery = useVisuals(hasQuery);

  // Off-main-thread Web Worker search with crisp 95ms debounce
  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setDebouncedQuery('');
      setResults(EMPTY_RESULTS);
      setIsSearching(false);
      setScope('all');
      return;
    }
    setIsSearching(true);
    let cancelled = false;
    const timer = setTimeout(() => {
      setDebouncedQuery(trimmed);
      void searchInWorker(trimmed, catalog ?? null, 60).then((bundle) => {
        if (!cancelled) {
          setResults(bundle);
          setIsSearching(false);
        }
      });
    }, 95);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, catalog]);

  // Reset scope to 'all' whenever the committed query changes
  useEffect(() => {
    if (debouncedQuery) setScope('all');
  }, [debouncedQuery]);

  // Pre-folded Screening Room visuals index (computed once when visuals load)
  const indexedVisuals = useMemo(() => {
    const data = visualsQuery.data;
    if (!data) return null;
    const toIndexed = (items: VisualItem[], kind: 'live' | 'videos') =>
      items.map((item) => ({
        item: { ...item, kind },
        hay: `${foldSearchText(item.t)} ${foldSearchText(item.g ?? '')}`,
      }));
    return {
      live: toIndexed(data.live, 'live'),
      videos: toIndexed(data.videos, 'videos'),
    };
  }, [visualsQuery.data]);

  // Debounced multi-token Screening Room visuals search (matches pre-folded title OR genre)
  const matchingVisuals = useMemo<Array<VisualItem & { kind: 'live' | 'videos' }>>(() => {
    const q = foldSearchText(debouncedQuery);
    if (!q || !indexedVisuals) return [];
    const tokens = q.split(' ').filter(Boolean);
    const matches = (entry: { hay: string }) => tokens.every((tok) => entry.hay.includes(tok));
    const live = indexedVisuals.live
      .filter(matches)
      .slice(0, 8)
      .map((e) => e.item);
    const videos = indexedVisuals.videos
      .filter(matches)
      .slice(0, 8)
      .map((e) => e.item);
    return [...live, ...videos].slice(0, 12);
  }, [debouncedQuery, indexedVisuals]);

  // Editorial Top Result computation
  const topResult = useMemo<TopResult | null>(() => {
    const q = foldSearchText(debouncedQuery);
    if (!q) return null;

    const topArtist = results.artists[0];
    const topRoom = results.playlists[0];
    const topTrack = results.tracks[0];

    if (topArtist) {
      const af = foldSearchText(topArtist.name);
      const stripped = af.startsWith('the ') ? af.slice(4) : af;
      if (af === q || stripped === q || af.startsWith(q) || stripped.startsWith(q)) {
        return { kind: 'artist', artist: topArtist };
      }
    }
    if (topRoom) {
      const rf = foldSearchText(topRoom);
      if (rf === q || rf.startsWith(q)) {
        return {
          kind: 'room',
          name: topRoom,
          count: catalog?.playlists[topRoom] ?? 0,
          cover: catalog?.playlist_config[topRoom]?.cover,
        };
      }
    }
    if (topTrack) {
      return { kind: 'track', track: topTrack };
    }
    if (topArtist) return { kind: 'artist', artist: topArtist };
    if (topRoom) {
      return {
        kind: 'room',
        name: topRoom,
        count: catalog?.playlists[topRoom] ?? 0,
        cover: catalog?.playlist_config[topRoom]?.cover,
      };
    }
    return null;
  }, [debouncedQuery, results, catalog]);

  const handlePlayTopResult = useCallback(() => {
    if (!topResult || !catalog) return;
    recordRecentSearch(query);
    triggerHaptic('medium');

    if (topResult.kind === 'track') {
      const idx = results.tracks.findIndex((t) => t.id === topResult.track.id);
      playTracks(results.tracks, Math.max(0, idx), {
        sourceLabel: `Search · ${query.trim()}`,
      });
      return;
    }

    if (topResult.kind === 'artist') {
      const target = topResult.artist.name.toLowerCase();
      const artistTracks = catalog.tracks.filter(
        (t) => !t.hidden && splitTrackArtists(t.artist).some((a) => a.toLowerCase() === target),
      );
      if (artistTracks.length > 0) {
        playTracks(artistTracks, 0, { sourceLabel: topResult.artist.name });
      } else {
        navigate(`/artist/${encodeURIComponent(topResult.artist.name)}`);
      }
      return;
    }

    if (topResult.kind === 'room') {
      const roomTracks = catalog.tracks.filter(
        (t) => !t.hidden && t.playlists.includes(topResult.name),
      );
      if (roomTracks.length > 0) {
        playTracks(roomTracks, 0, {
          sourceLabel: topResult.name,
          sourcePlaylist: topResult.name,
          shuffle: true,
        });
      } else {
        navigate(`/playlist/${encodeURIComponent(topResult.name)}`);
      }
    }
  }, [topResult, catalog, query, results.tracks, recordRecentSearch, playTracks, navigate]);

  const handleCrateRoulette = useCallback(() => {
    if (!catalog) return;
    const pool = catalog.tracks.filter(isGlobalTrack);
    if (!pool.length) return;
    triggerHaptic('medium');
    const picked = sampleRandomTracks(pool, 30);
    playTracks(picked, 0, { sourceLabel: 'Crate Roulette' });
    showToast('Spinning Crate Roulette');
  }, [catalog, playTracks, showToast]);

  const genreEntries = useMemo(
    () => (catalog ? Object.entries(catalog.genres).sort((a, b) => b[1].count - a[1].count) : []),
    [catalog],
  );

  // Pick up to 2 distinct track covers per genre from already-loaded catalog.tracks (zero extra fetches)
  const genreCoversMap = useMemo(() => {
    const map = new Map<string, string[]>();
    if (!catalog) return map;
    const seenArtistsByGenre = new Map<string, Set<string>>();
    for (const t of catalog.tracks) {
      if (t.hidden || !t.cover_url) continue;
      const coverUrl = getTrackCoverUrl(t);
      if (!coverUrl || coverUrl.includes('/assets/logo.png')) continue;
      const leadArtist = foldSearchText(splitTrackArtists(t.artist)[0] ?? '');
      for (const g of t.genres) {
        if (!g) continue;
        let list = map.get(g);
        if (!list) {
          list = [];
          map.set(g, list);
        }
        if (list.length >= 2 || list.includes(coverUrl)) continue;
        let seenArtists = seenArtistsByGenre.get(g);
        if (!seenArtists) {
          seenArtists = new Set();
          seenArtistsByGenre.set(g, seenArtists);
        }
        if (leadArtist && seenArtists.has(leadArtist)) continue;
        if (leadArtist) seenArtists.add(leadArtist);
        list.push(coverUrl);
      }
    }
    return map;
  }, [catalog]);

  const scopeTabs = useMemo(() => {
    const roomsAndGenres = results.playlists.length + (results.genres?.length ?? 0);
    const tabs: Array<{ id: ScopeTab; label: string; count?: number }> = [
      { id: 'all', label: 'All' },
    ];
    if (results.tracks.length > 0) {
      tabs.push({ id: 'tracks', label: 'Tracks', count: results.tracks.length });
    }
    if (results.artists.length > 0) {
      tabs.push({ id: 'artists', label: 'Artists', count: results.artists.length });
    }
    if (roomsAndGenres > 0) {
      tabs.push({ id: 'rooms', label: 'Rooms', count: roomsAndGenres });
    }
    if (matchingVisuals.length > 0) {
      tabs.push({ id: 'videos', label: 'Videos', count: matchingVisuals.length });
    }
    return tabs;
  }, [results, matchingVisuals.length]);

  const hasAnyResults =
    results.tracks.length > 0 ||
    results.artists.length > 0 ||
    results.playlists.length > 0 ||
    (results.genres?.length ?? 0) > 0 ||
    matchingVisuals.length > 0;

  return (
    <div className="space-y-6 pb-8">
      {/* Sticky Search Header */}
      <div className="sticky top-14 z-20 -mx-4 px-4 py-2.5 bg-obsidian-950/92 backdrop-blur-xl border-b border-white/[0.04] space-y-2.5">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
          <input
            ref={inputRef}
            type="search"
            inputMode="search"
            enterKeyHint="search"
            dir="auto"
            autoComplete="off"
            autoCorrect="off"
            spellCheck={false}
            value={query}
            onChange={(e) => updateQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && query.trim()) {
                recordRecentSearch(query.trim());
                inputRef.current?.blur();
              } else if (e.key === 'Escape' && query) {
                e.preventDefault();
                updateQuery('');
              }
            }}
            placeholder="Search tracks, artists, rooms, years…"
            aria-label="Search tracks, artists, rooms, or years"
            className="w-full rounded-2xl border border-white/12 bg-obsidian-800/90 py-3 pl-11 pr-12 text-base sm:text-sm text-ivory-bright placeholder:text-slate-400 focus:border-amber-gold/55 focus:outline-none transition-colors [&::-webkit-search-cancel-button]:hidden"
          />
          <div className="absolute right-1.5 top-1/2 -translate-y-1/2 flex items-center gap-0.5">
            {!hasQuery && (
              <kbd className="pointer-events-none hidden sm:inline-flex h-6 items-center rounded-md border border-white/12 bg-white/[0.04] px-1.5 font-mono text-[10px] font-bold text-slate-500 mr-1.5">
                /
              </kbd>
            )}
            {isSearching && (
              <Loader2
                className="h-4 w-4 animate-spin text-amber-gold/80 mr-1"
                aria-hidden="true"
              />
            )}
            {hasQuery && (
              <button
                type="button"
                onClick={() => {
                  updateQuery('');
                  inputRef.current?.focus();
                }}
                aria-label="Clear search"
                className="inline-flex h-10 w-10 items-center justify-center rounded-xl text-slate-400 hover:text-ivory-bright active:scale-[0.95] transition-[transform,color] cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            )}
          </div>
        </div>

        {/* Cold-boot full-vault indexing indicator */}
        {hasQuery && !isFullReady && (
          <div className="flex items-center gap-2 px-1 text-[11px] text-amber-soft/90">
            <span className="h-1.5 w-1.5 rounded-full bg-amber-gold animate-pulse" />
            <span>Indexing full vault…</span>
          </div>
        )}

        {/* Scoped Result Filter Tabs */}
        {hasQuery && scopeTabs.length > 1 && (
          <div
            role="tablist"
            aria-label="Filter search results"
            className="flex items-center gap-1.5 overflow-x-auto hide-scrollbar pb-0.5"
          >
            {scopeTabs.map((tab, idx) => {
              const active = scope === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  tabIndex={active ? 0 : -1}
                  aria-selected={active}
                  onKeyDown={(e) => {
                    let nextIdx = -1;
                    if (e.key === 'ArrowRight') nextIdx = (idx + 1) % scopeTabs.length;
                    else if (e.key === 'ArrowLeft')
                      nextIdx = (idx - 1 + scopeTabs.length) % scopeTabs.length;
                    else if (e.key === 'Home') nextIdx = 0;
                    else if (e.key === 'End') nextIdx = scopeTabs.length - 1;
                    if (nextIdx < 0) return;
                    e.preventDefault();
                    const nextTab = scopeTabs[nextIdx];
                    if (!nextTab) return;
                    triggerHaptic('light');
                    setScope(nextTab.id);
                    e.currentTarget.parentElement
                      ?.querySelectorAll<HTMLButtonElement>('[role="tab"]')
                      [nextIdx]?.focus();
                  }}
                  onClick={() => {
                    triggerHaptic('light');
                    setScope(tab.id);
                  }}
                  className={`inline-flex items-center gap-1.5 rounded-full px-3.5 min-h-10 text-xs font-bold whitespace-nowrap active:scale-[0.97] transition-[transform,background-color,border-color,color] cursor-pointer ${
                    active
                      ? 'bg-matte-ivory text-obsidian-950 shadow-[0_4px_14px_rgba(246,184,86,0.16)]'
                      : 'border border-white/[0.09] bg-white/[0.045] text-slate-300 hover:text-ivory-bright hover:bg-white/[0.09] hover:border-white/[0.18]'
                  }`}
                >
                  <span>{tab.label}</span>
                </button>
              );
            })}
          </div>
        )}

        {/* Recent Searches Bar */}
        {!hasQuery && recentSearches.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto hide-scrollbar">
            <Clock className="h-3.5 w-3.5 text-slate-500 flex-shrink-0" aria-hidden="true" />
            {recentSearches.map((term) => (
              <div
                key={term}
                className="inline-flex items-center rounded-full border border-white/10 bg-white/[0.04] hover:border-amber-gold/40 transition-colors flex-shrink-0"
              >
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    updateQuery(term);
                  }}
                  className="inline-flex min-h-10 items-center pl-3.5 pr-1.5 py-2 text-xs font-semibold text-slate-200 hover:text-ivory-bright whitespace-nowrap cursor-pointer"
                >
                  {term}
                </button>
                <button
                  type="button"
                  onClick={() => removeRecentSearch(term)}
                  aria-label={`Remove ${term} from recent searches`}
                  className="inline-flex h-10 w-10 items-center justify-center rounded-full text-slate-500 hover:text-ivory-bright cursor-pointer"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </div>
            ))}
            <button
              type="button"
              onClick={clearRecentSearches}
              className="inline-flex min-h-10 items-center text-[11px] font-bold text-slate-400 hover:text-ivory-bright px-3 py-2 whitespace-nowrap cursor-pointer"
            >
              Clear all
            </button>
          </div>
        )}
      </div>

      {/* Active Search Results View */}
      {hasQuery ? (
        <div key={scope} className="hero-swap-in space-y-6">
          {/* Did You Mean Banner */}
          {results.didYouMean && !hasAnyResults && !isSearching && (
            <div className="rounded-2xl border border-amber-gold/25 bg-amber-gold/[0.07] px-4 py-3 text-xs text-slate-200">
              Did you mean{' '}
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  updateQuery(results.didYouMean ?? '');
                }}
                className="relative font-extrabold text-amber-gold underline underline-offset-2 cursor-pointer before:content-[''] before:absolute before:-inset-y-2 before:-inset-x-1"
              >
                {results.didYouMean}
              </button>
              ?
            </div>
          )}

          {/* Editorial Top Result Hero Card (All tab) */}
          {scope === 'all' && topResult && (
            <section aria-label="Top Result">
              <div className="relative overflow-hidden rounded-2xl border border-amber-gold/20 bg-gradient-to-br from-amber-gold/[0.09] via-obsidian-900 to-obsidian-900 p-3.5 sm:p-4">
                <div
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-amber-gold/50 to-transparent"
                />
                <div className="flex items-center gap-3.5">
                  <button
                    type="button"
                    onClick={() => {
                      recordRecentSearch(query);
                      triggerHaptic('light');
                      if (topResult.kind === 'artist') {
                        navigate(`/artist/${encodeURIComponent(topResult.artist.name)}`);
                      } else if (topResult.kind === 'room') {
                        navigate(`/playlist/${encodeURIComponent(topResult.name)}`);
                      } else {
                        handlePlayTopResult();
                      }
                    }}
                    className="flex min-w-0 flex-1 items-center gap-3.5 text-left cursor-pointer group"
                  >
                    {topResult.kind === 'artist' ? (
                      <div className="h-16 w-16 flex-shrink-0 overflow-hidden rounded-full border border-white/15 bg-obsidian-800 flex items-center justify-center">
                        {topResult.artist.img ? (
                          <img
                            src={getPlaylistCoverUrl(topResult.artist.img)}
                            alt={topResult.artist.name}
                            className="h-full w-full object-cover"
                          />
                        ) : (
                          <User className="h-6 w-6 text-amber-gold/70" aria-hidden="true" />
                        )}
                      </div>
                    ) : topResult.kind === 'room' ? (
                      <div className="h-16 w-16 flex-shrink-0 overflow-hidden rounded-xl border border-white/15 bg-obsidian-800 ring-1 ring-inset ring-white/[0.12]">
                        <img
                          src={getPlaylistCoverThumbUrl(topResult.cover)}
                          onError={(e) => {
                            const full = getPlaylistCoverUrl(topResult.cover);
                            if (e.currentTarget.src !== full) e.currentTarget.src = full;
                          }}
                          alt={topResult.name}
                          className="h-full w-full object-cover"
                        />
                      </div>
                    ) : (
                      <div className="h-16 w-16 flex-shrink-0 overflow-hidden rounded-xl border border-white/15 bg-obsidian-800">
                        <img
                          src={getTrackCoverUrl(topResult.track)}
                          alt={topResult.track.title}
                          className="h-full w-full object-cover"
                        />
                      </div>
                    )}

                    <div className="min-w-0 flex-1 space-y-0.5">
                      <div className="inline-flex items-center gap-1.5 text-[10px] font-mono font-bold uppercase tracking-widest text-amber-gold">
                        <Sparkles className="h-3 w-3" aria-hidden="true" />
                        <span>
                          {topResult.kind === 'artist'
                            ? 'Top Artist'
                            : topResult.kind === 'room'
                              ? 'Top Room'
                              : 'Top Track'}
                        </span>
                      </div>
                      <div
                        dir="auto"
                        className="text-base sm:text-lg font-extrabold text-ivory-bright truncate group-hover:text-amber-gold transition-colors"
                      >
                        {topResult.kind === 'artist'
                          ? topResult.artist.name
                          : topResult.kind === 'room'
                            ? topResult.name
                            : topResult.track.title}
                      </div>
                      <div dir="auto" className="text-xs text-slate-400 truncate">
                        {topResult.kind === 'artist'
                          ? `${topResult.artist.count} drops in vault`
                          : topResult.kind === 'room'
                            ? `${topResult.count} curated drops`
                            : `${formatArtistList(topResult.track.artist)}${topResult.track.year ? ` · ${topResult.track.year}` : ''}`}
                      </div>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={handlePlayTopResult}
                    aria-label={
                      topResult.kind === 'artist'
                        ? `Play ${topResult.artist.name}`
                        : topResult.kind === 'room'
                          ? `Shuffle ${topResult.name}`
                          : `Play ${topResult.track.title}`
                    }
                    className="inline-flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full bg-amber-gold text-obsidian-950 shadow-lg shadow-amber-gold/20 hover:bg-amber-soft active:scale-95 transition-[transform,background-color] cursor-pointer"
                  >
                    <Play className="h-4.5 w-4.5 fill-current ml-0.5" aria-hidden="true" />
                  </button>
                </div>
              </div>
            </section>
          )}

          {/* Matching Artists Rail (All / Artists tab) */}
          {(scope === 'all' || scope === 'artists') && results.artists.length > 0 && (
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-400">
                  Artists
                </h2>
                {scope === 'all' && results.artists.length > 5 && (
                  <button
                    type="button"
                    onClick={() => setScope('artists')}
                    className="relative inline-flex min-h-10 items-center px-1 text-[11px] font-bold text-amber-soft hover:text-amber-gold cursor-pointer"
                  >
                    See all {results.artists.length}
                  </button>
                )}
              </div>
              <div
                className={
                  scope === 'artists'
                    ? 'grid grid-cols-1 sm:grid-cols-2 gap-2'
                    : 'flex gap-2.5 overflow-x-auto hide-scrollbar fade-edges-x pr-4'
                }
              >
                {(scope === 'artists' ? results.artists : results.artists.slice(0, 8)).map((a) => (
                  <button
                    key={`art-${a.name}`}
                    type="button"
                    onClick={() => {
                      recordRecentSearch(query);
                      triggerHaptic('light');
                      navigate(`/artist/${encodeURIComponent(a.name)}`);
                    }}
                    className={`group flex items-center gap-2.5 rounded-2xl border border-white/10 bg-white/[0.035] p-2 pr-3.5 hover:border-amber-gold/40 hover:bg-white/[0.06] active:scale-[0.97] transition-[transform,background-color,border-color] text-left cursor-pointer ${
                      scope === 'artists' ? 'w-full' : 'flex-shrink-0 max-w-[220px]'
                    }`}
                  >
                    <div className="h-10 w-10 flex-shrink-0 overflow-hidden rounded-full border border-white/10 bg-obsidian-800 flex items-center justify-center">
                      {a.img ? (
                        <img
                          loading="lazy"
                          src={getPlaylistCoverUrl(a.img)}
                          alt={a.name}
                          className="h-full w-full object-cover"
                        />
                      ) : (
                        <span className="text-xs font-extrabold text-amber-gold/80">
                          {a.name.slice(0, 1).toUpperCase()}
                        </span>
                      )}
                    </div>
                    <div className="min-w-0 flex-1">
                      <div
                        dir="auto"
                        className="text-xs font-bold text-ivory-bright group-hover:text-amber-gold truncate transition-colors"
                      >
                        {a.name}
                      </div>
                      <div className="text-[10px] font-mono text-slate-400">
                        {a.count} {a.count === 1 ? 'drop' : 'drops'}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Matching Rooms & Genres (All / Rooms tab) */}
          {(scope === 'all' || scope === 'rooms') &&
            (results.playlists.length > 0 || (results.genres?.length ?? 0) > 0) && (
              <section className="space-y-2.5">
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-400">
                    Rooms & Genres
                  </h2>
                </div>
                <div
                  className={
                    scope === 'rooms'
                      ? 'grid grid-cols-1 sm:grid-cols-2 gap-2'
                      : 'flex gap-2.5 overflow-x-auto hide-scrollbar fade-edges-x pr-4'
                  }
                >
                  {results.playlists.map((pl) => {
                    const cover = catalog?.playlist_config[pl]?.cover;
                    return (
                      <button
                        key={`pl-${pl}`}
                        type="button"
                        onClick={() => {
                          recordRecentSearch(query);
                          triggerHaptic('light');
                          navigate(`/playlist/${encodeURIComponent(pl)}`);
                        }}
                        className={`group flex items-center gap-2.5 rounded-2xl border border-amber-gold/20 bg-amber-gold/[0.06] p-2 pr-3.5 hover:border-amber-gold/50 active:scale-[0.97] transition-[transform,border-color] text-left cursor-pointer ${
                          scope === 'rooms' ? 'w-full' : 'flex-shrink-0 max-w-[240px]'
                        }`}
                      >
                        <div className="h-10 w-10 flex-shrink-0 overflow-hidden rounded-lg border border-white/10 bg-obsidian-800 ring-1 ring-inset ring-white/[0.12] flex items-center justify-center">
                          {cover ? (
                            <img
                              loading="lazy"
                              src={getPlaylistCoverThumbUrl(cover)}
                              onError={(e) => {
                                const full = getPlaylistCoverUrl(cover);
                                if (e.currentTarget.src !== full) e.currentTarget.src = full;
                              }}
                              alt={pl}
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <Disc3 className="h-4 w-4 text-amber-gold/75" aria-hidden="true" />
                          )}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-xs font-bold text-amber-soft group-hover:text-ivory-bright truncate transition-colors">
                            {pl}
                          </div>
                          <div className="text-[10px] font-mono text-slate-400">
                            {isEraPlaylist(pl) ? 'Era' : 'Room'}
                          </div>
                        </div>
                      </button>
                    );
                  })}
                  {(results.genres ?? []).map((gName) => {
                    return (
                      <button
                        key={`gn-${gName}`}
                        type="button"
                        onClick={() => {
                          recordRecentSearch(query);
                          triggerHaptic('light');
                          navigate(`/genre/${encodeURIComponent(gName)}`);
                        }}
                        className="inline-flex min-h-10 items-center gap-1.5 rounded-2xl border border-white/12 bg-white/[0.04] px-3.5 py-2 text-xs font-bold text-slate-200 hover:border-amber-gold/45 hover:text-amber-gold active:scale-[0.97] whitespace-nowrap transition-[transform,border-color,color] flex-shrink-0 cursor-pointer"
                      >
                        <span>{gName}</span>
                        <ArrowUpRight className="h-3.5 w-3.5 opacity-60" aria-hidden="true" />
                      </button>
                    );
                  })}
                </div>
              </section>
            )}

          {/* Matching Screening Room Visuals (All / Videos tab) */}
          {(scope === 'all' || scope === 'videos') && matchingVisuals.length > 0 && (
            <section className="space-y-2.5">
              <div className="flex items-center justify-between">
                <h2 className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-slate-400">
                  <Film className="h-3.5 w-3.5 text-amber-gold/80" aria-hidden="true" />
                  <span>Screening Room</span>
                </h2>
                <span className="text-[10px] font-mono text-slate-500">
                  {matchingVisuals.length} {matchingVisuals.length === 1 ? 'video' : 'videos'}
                </span>
              </div>
              <div
                className={
                  scope === 'videos'
                    ? 'grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5'
                    : 'flex gap-3 overflow-x-auto hide-scrollbar fade-edges-x pr-4'
                }
              >
                {matchingVisuals.map((v, idx) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => {
                      recordRecentSearch(query);
                      triggerHaptic('light');
                      openCinema(matchingVisuals, idx, v.kind);
                    }}
                    className={`group text-left space-y-1.5 active:scale-[0.98] transition-transform cursor-pointer ${
                      scope === 'videos' ? 'w-full' : 'w-52 flex-shrink-0'
                    }`}
                  >
                    <div className="relative aspect-video overflow-hidden rounded-xl border border-white/10 ring-1 ring-inset ring-white/[0.12] bg-obsidian-800">
                      <img
                        loading="lazy"
                        src={`https://i.ytimg.com/vi/${encodeURIComponent(v.id)}/mqdefault.jpg`}
                        onError={(e) => {
                          const fb = `https://i.ytimg.com/vi/${encodeURIComponent(v.id)}/hqdefault.jpg`;
                          if (e.currentTarget.src !== fb) e.currentTarget.src = fb;
                        }}
                        alt={v.t}
                        className="h-full w-full object-cover group-hover:scale-105 transition-transform duration-500"
                      />
                      <span className="absolute top-2 left-2 rounded-md bg-obsidian-950/85 px-1.5 py-0.5 text-[9px] font-mono font-bold uppercase tracking-wider text-amber-soft border border-white/10">
                        {v.kind === 'live' ? 'LIVE' : 'MV'}
                      </span>
                      {v.d && (
                        <span className="absolute bottom-2 right-2 rounded-md bg-obsidian-950/85 px-1.5 py-0.5 text-[10px] font-mono font-semibold text-ivory-bright">
                          {v.d}
                        </span>
                      )}
                      <span className="absolute inset-0 flex items-center justify-center bg-black/20">
                        <span className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-obsidian-950/80 text-ivory-bright border border-white/15 group-hover:bg-amber-gold group-hover:text-obsidian-950 transition-colors">
                          <Play className="h-4 w-4 fill-current ml-0.5" aria-hidden="true" />
                        </span>
                      </span>
                    </div>
                    <div
                      dir="auto"
                      className="text-xs font-bold text-ivory-bright group-hover:text-amber-gold line-clamp-2 leading-snug transition-colors"
                    >
                      {v.t}
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Virtualized Track Matches (All / Tracks tab) */}
          {(scope === 'all' || scope === 'tracks') && (
            <section className="space-y-2">
              {results.tracks.length > 0 && (
                <div className="flex items-center justify-between">
                  <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-400">
                    Tracks
                  </h2>
                  <span className="text-[10px] font-mono text-slate-500">
                    {results.tracks.length}
                    {results.tracks.length === 60 ? '+' : ''} drops
                  </span>
                </div>
              )}
              <VirtualTrackList
                tracks={results.tracks}
                sourceLabel={`Search · ${query.trim()}`}
                emptyMessage={
                  isSearching
                    ? 'Searching vault…'
                    : hasAnyResults
                      ? 'No direct track matches — explore Artists, Rooms, or Videos above.'
                      : `No tracks matching "${query.trim()}"`
                }
                onEmptyReset={!isSearching && !hasAnyResults ? () => updateQuery('') : undefined}
                onTrackSelect={(_t, idx) => {
                  recordRecentSearch(query);
                  playTracks(results.tracks, idx, { sourceLabel: `Search · ${query.trim()}` });
                }}
              />
            </section>
          )}
        </div>
      ) : (
        /* Empty State: Crate-Digging & Sonic Compass */
        <div className="space-y-7">
          {/* Sonic Compass: Quick Sparks + Crate Roulette */}
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h2 className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-slate-400">
                <Compass className="h-3.5 w-3.5 text-amber-gold" aria-hidden="true" />
                <span>Sonic Compass</span>
              </h2>
              <button
                type="button"
                onClick={handleCrateRoulette}
                className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-amber-gold/15 border border-amber-gold/35 px-3.5 py-2 text-[11px] font-extrabold text-amber-soft hover:bg-amber-gold hover:text-obsidian-950 active:scale-[0.97] transition-[transform,background-color,color] cursor-pointer"
              >
                <Shuffle className="h-3 w-3" aria-hidden="true" />
                <span>Crate Roulette</span>
              </button>
            </div>
            <div className="flex items-center gap-2 overflow-x-auto hide-scrollbar fade-edges-x pr-4">
              {SONIC_COMPASS_SPARKS.map((spark) => (
                <button
                  key={spark.query}
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    updateQuery(spark.query);
                  }}
                  className="inline-flex items-center rounded-full border border-white/[0.10] bg-obsidian-900/90 px-3.5 min-h-10 text-xs font-bold text-slate-200 hover:bg-amber-gold/12 hover:border-amber-gold/40 hover:text-amber-gold active:scale-[0.97] whitespace-nowrap transition-[transform,background-color,border-color,color] flex-shrink-0 cursor-pointer"
                >
                  {spark.label}
                </button>
              ))}
            </div>
          </section>

          {/* Chromatic Vinyl-Sleeve Genre Cards */}
          <section className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="text-sm sm:text-base font-extrabold text-ivory-bright">
                Browse by Genre
              </h2>
              <span className="text-[11px] font-mono text-slate-500">
                {genreEntries.length} genres
              </span>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
              {genreEntries.map(([gName, info], idx) => {
                const covers = genreCoversMap.get(gName) ?? [];
                return (
                  <button
                    key={gName}
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      navigate(`/genre/${encodeURIComponent(gName)}`);
                    }}
                    style={{
                      backgroundImage: GENRE_ACCENT_WASHES[idx % GENRE_ACCENT_WASHES.length],
                    }}
                    className="group relative overflow-hidden rounded-2xl border border-white/10 bg-obsidian-900/95 p-3.5 sm:p-4 min-h-[120px] flex flex-col justify-between text-left hover:border-amber-gold/40 active:scale-[0.98] transition-[transform,border-color] cursor-pointer"
                  >
                    {/* Peeking 2-sleeve angled record-store crate fan */}
                    {covers.length > 0 && (
                      <div
                        aria-hidden="true"
                        className="pointer-events-none select-none absolute right-2 top-3 flex items-center"
                      >
                        {covers[1] && (
                          <img
                            loading="lazy"
                            decoding="async"
                            width={56}
                            height={56}
                            src={covers[1]}
                            alt=""
                            className="h-12 w-12 sm:h-14 sm:w-14 -mr-7 rounded-lg object-cover border border-white/15 bg-obsidian-800 opacity-60 -rotate-12 group-hover:-rotate-[15deg] group-hover:-translate-y-0.5 transition-transform duration-300 shadow-lg"
                          />
                        )}
                        <img
                          loading="lazy"
                          decoding="async"
                          width={56}
                          height={56}
                          src={covers[0]}
                          alt=""
                          className="relative z-10 h-12 w-12 sm:h-14 sm:w-14 rounded-lg object-cover border border-white/20 bg-obsidian-800 opacity-85 rotate-6 group-hover:rotate-[9deg] group-hover:-translate-y-1 transition-transform duration-300 shadow-[0_8px_20px_rgba(0,0,0,0.65)]"
                        />
                      </div>
                    )}

                    {/* Matte-obsidian crate index tab scrim so title & count stay WCAG crisp */}
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute inset-x-0 bottom-0 h-16 bg-gradient-to-t from-obsidian-950 via-obsidian-950/80 to-transparent"
                    />

                    <div className="relative z-10 flex items-center justify-between w-full gap-2">
                      <span className="rounded-full bg-obsidian-950/85 border border-amber-gold/25 px-2.5 py-0.5 text-[10px] font-mono font-bold text-amber-soft tabular-nums">
                        {info.count} drops
                      </span>
                      {covers.length === 0 && (
                        <ArrowUpRight
                          className="h-4 w-4 text-slate-400 group-hover:text-amber-gold group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-[transform,color] flex-shrink-0"
                          aria-hidden="true"
                        />
                      )}
                    </div>
                    <div className="relative z-10 flex items-end justify-between gap-2 mt-6">
                      <div className="text-[13px] sm:text-sm font-extrabold text-ivory-bright group-hover:text-amber-gold line-clamp-2 leading-snug transition-colors">
                        {gName}
                      </div>
                      {covers.length > 0 && (
                        <ArrowUpRight
                          className="h-3.5 w-3.5 text-slate-400 group-hover:text-amber-gold group-hover:translate-x-0.5 group-hover:-translate-y-0.5 transition-[transform,color] flex-shrink-0 mb-0.5"
                          aria-hidden="true"
                        />
                      )}
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        </div>
      )}
    </div>
  );
}
