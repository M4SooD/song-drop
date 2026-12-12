import type { SearchResultBundle, VisualItem } from '@shared/types';
import { ArrowUpRight, Clock, Play, Search, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router';
import { VirtualTrackList } from '@/components/lists/VirtualTrackList';
import { useCatalog, useVisuals } from '@/hooks/useCatalog';
import { searchInWorker } from '@/services/catalogClient';
import { triggerHaptic } from '@/services/telegram';
import { useLibraryStore } from '@/stores/libraryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';
import { foldSearchText } from '@/workers/catalogEngine';

export function SearchPage() {
  const navigate = useNavigate();
  const { catalog } = useCatalog();
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<SearchResultBundle>({
    tracks: [],
    artists: [],
    playlists: [],
    didYouMean: null,
  });
  const [isSearching, setIsSearching] = useState(false);

  const recentSearches = useLibraryStore((s) => s.recentSearches);
  const recordRecentSearch = useLibraryStore((s) => s.recordRecentSearch);
  const clearRecentSearches = useLibraryStore((s) => s.clearRecentSearches);
  const playTracks = usePlayerStore((s) => s.playTracks);
  const openCinema = useUiStore((s) => s.openCinema);

  const hasQuery = query.trim().length > 0;
  const visualsQuery = useVisuals(hasQuery);

  const matchingVisuals = useMemo<Array<VisualItem & { kind: 'live' | 'videos' }>>(() => {
    const q = foldSearchText(query);
    const data = visualsQuery.data;
    if (!q || !data) return [];
    const live = data.live
      .filter((v) => foldSearchText(v.t).includes(q))
      .slice(0, 6)
      .map((v) => ({ ...v, kind: 'live' as const }));
    const videos = data.videos
      .filter((v) => foldSearchText(v.t).includes(q))
      .slice(0, 6)
      .map((v) => ({ ...v, kind: 'videos' as const }));
    return [...live, ...videos].slice(0, 8);
  }, [query, visualsQuery.data]);

  // Off-main-thread Web Worker search with crisp 110ms debounce
  useEffect(() => {
    const trimmed = query.trim();
    if (!trimmed) {
      setResults({ tracks: [], artists: [], playlists: [], didYouMean: null });
      setIsSearching(false);
      return;
    }
    setIsSearching(true);
    let cancelled = false;
    const timer = setTimeout(() => {
      void searchInWorker(trimmed, catalog ?? null, 60).then((bundle) => {
        if (!cancelled) {
          setResults(bundle);
          setIsSearching(false);
        }
      });
    }, 110);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, catalog]);

  const genreEntries = catalog ? Object.entries(catalog.genres) : [];

  return (
    <div className="space-y-6">
      {/* Sticky Search Input */}
      <div className="sticky top-14 z-20 -mx-4 px-4 py-2.5 bg-obsidian-950/92 backdrop-blur-xl space-y-2.5">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-4 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && query.trim()) recordRecentSearch(query.trim());
            }}
            placeholder="Search tracks, artists, rooms, Persian, or year…"
            aria-label="Search tracks, artists, rooms, Persian, or year"
            className="w-full rounded-2xl border border-white/12 bg-obsidian-800/90 py-3 pl-11 pr-10 text-sm text-white placeholder:text-slate-400 focus:border-amber-gold/50 focus:outline-none transition-colors"
          />
          {hasQuery && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear search"
              className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>

        {/* Recent Searches Bar */}
        {!hasQuery && recentSearches.length > 0 && (
          <div className="flex items-center gap-1.5 overflow-x-auto hide-scrollbar">
            <Clock className="h-3.5 w-3.5 text-slate-500 flex-shrink-0" aria-hidden="true" />
            {recentSearches.map((term) => (
              <button
                key={term}
                type="button"
                onClick={() => setQuery(term)}
                className="rounded-full border border-white/10 bg-white/[0.04] px-3 py-1 text-[11px] font-semibold text-slate-300 hover:border-amber-gold/40 hover:text-white whitespace-nowrap cursor-pointer"
              >
                {term}
              </button>
            ))}
            <button
              type="button"
              onClick={clearRecentSearches}
              className="text-[10px] font-bold text-slate-500 hover:text-slate-300 px-2 whitespace-nowrap cursor-pointer"
            >
              Clear
            </button>
          </div>
        )}
      </div>

      {/* Search Results View */}
      {hasQuery ? (
        <div className="space-y-5">
          {results.didYouMean && results.tracks.length === 0 && !isSearching && (
            <div className="rounded-2xl border border-amber-gold/25 bg-amber-gold/[0.07] px-4 py-3 text-xs text-slate-200 flex items-center gap-2">
              <span>Did you mean</span>
              <button
                type="button"
                onClick={() => setQuery(results.didYouMean ?? '')}
                className="font-extrabold text-amber-gold underline underline-offset-2 cursor-pointer"
              >
                {results.didYouMean}
              </button>
              <span>?</span>
            </div>
          )}

          {/* Bridge Pills: Matching Rooms & Artists */}
          {(results.playlists.length > 0 || results.artists.length > 0) && (
            <div className="flex flex-wrap gap-2">
              {results.artists.slice(0, 6).map((a) => (
                <button
                  key={`art-${a.name}`}
                  type="button"
                  onClick={() => {
                    recordRecentSearch(query);
                    triggerHaptic('light');
                    navigate(`/artist/${encodeURIComponent(a.name)}`);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.05] px-3 py-1.5 text-xs font-bold text-white hover:border-amber-gold/45 hover:text-amber-gold transition-colors cursor-pointer"
                >
                  <span>{a.name}</span>
                  <span className="text-[10px] text-slate-400">Artist</span>
                  <ArrowUpRight className="h-3 w-3 opacity-60" aria-hidden="true" />
                </button>
              ))}
              {results.playlists.slice(0, 6).map((pl) => (
                <button
                  key={`pl-${pl}`}
                  type="button"
                  onClick={() => {
                    recordRecentSearch(query);
                    triggerHaptic('light');
                    navigate(`/playlist/${encodeURIComponent(pl)}`);
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full border border-amber-gold/25 bg-amber-gold/[0.08] px-3 py-1.5 text-xs font-bold text-amber-soft hover:border-amber-gold/50 hover:text-white transition-colors cursor-pointer"
                >
                  <span>{pl}</span>
                  <ArrowUpRight className="h-3 w-3 opacity-70" aria-hidden="true" />
                </button>
              ))}
            </div>
          )}

          {/* Matching Screening Room Visuals */}
          {matchingVisuals.length > 0 && (
            <section className="space-y-2">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-400">
                  Screening Room Matches
                </h2>
                <span className="text-[10px] font-mono text-slate-500">
                  {matchingVisuals.length} videos
                </span>
              </div>
              <div className="flex gap-3 overflow-x-auto hide-scrollbar fade-edges-x pr-4">
                {matchingVisuals.map((v, idx) => (
                  <button
                    key={v.id}
                    type="button"
                    onClick={() => {
                      recordRecentSearch(query);
                      triggerHaptic('light');
                      openCinema(matchingVisuals, idx, v.kind);
                    }}
                    className="group w-52 flex-shrink-0 text-left space-y-1 cursor-pointer"
                  >
                    <div className="relative aspect-video overflow-hidden rounded-xl border border-white/10 bg-obsidian-800">
                      <img
                        loading="lazy"
                        src={`https://i.ytimg.com/vi/${encodeURIComponent(v.id)}/hqdefault.jpg`}
                        alt={v.t}
                        className="h-full w-full object-cover group-hover:scale-105 transition-transform duration-500"
                      />
                      <span className="absolute inset-0 flex items-center justify-center bg-black/25">
                        <span className="inline-flex h-8 w-8 items-center justify-center rounded-full bg-black/65 text-white group-hover:bg-amber-gold group-hover:text-obsidian-950 transition-colors">
                          <Play className="h-3.5 w-3.5 fill-current ml-0.5" aria-hidden="true" />
                        </span>
                      </span>
                    </div>
                    <div className="text-[11px] font-bold text-white group-hover:text-amber-gold line-clamp-1">
                      {v.t}
                    </div>
                  </button>
                ))}
              </div>
            </section>
          )}

          {/* Virtualized Track Matches */}
          <VirtualTrackList
            tracks={results.tracks}
            sourceLabel={`Search · ${query.trim()}`}
            emptyMessage={isSearching ? 'Searching vault…' : `No tracks matching "${query.trim()}"`}
            onTrackSelect={(_t, idx) => {
              recordRecentSearch(query);
              playTracks(results.tracks, idx, { sourceLabel: `Search · ${query.trim()}` });
            }}
          />
        </div>
      ) : (
        /* Browse Genres Grid */
        <section className="space-y-3">
          <h2 className="text-sm sm:text-base font-extrabold text-white">Browse by Genre</h2>
          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
            {genreEntries.map(([gName, info]) => (
              <button
                key={gName}
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  navigate(`/genre/${encodeURIComponent(gName)}`);
                }}
                className="group relative overflow-hidden rounded-2xl border border-white/10 bg-obsidian-900 p-4 h-28 flex flex-col justify-between text-left hover:border-amber-gold/35 transition-all cursor-pointer"
              >
                <div className="flex items-center justify-between w-full">
                  <span className="rounded-full bg-white/[0.07] border border-white/10 px-2.5 py-0.5 text-[10px] font-mono font-bold text-slate-300">
                    {info.count} drops
                  </span>
                  <ArrowUpRight
                    className="h-4 w-4 text-slate-400 group-hover:text-amber-gold transition-colors"
                    aria-hidden="true"
                  />
                </div>
                <div className="text-sm font-black text-white group-hover:text-amber-gold truncate transition-colors">
                  {gName}
                </div>
              </button>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
