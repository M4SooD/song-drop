import type { Track, VisualItem } from '@shared/types';
import { Play, Search, Shuffle, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useParams } from 'react-router';
import { VirtualTrackList } from '@/components/lists/VirtualTrackList';
import { getPlaylistCoverUrl, getTrackCoverUrl } from '@/data/homeContexts';
import { useCatalog, useVisuals } from '@/hooks/useCatalog';
import { triggerHaptic } from '@/services/telegram';
import { useLibraryStore } from '@/stores/libraryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';
import { artistSpacedShuffle, foldSearchText } from '@/workers/catalogEngine';

function matchesArtistWordBoundary(title: string, artistName: string): boolean {
  const foldedArtist = foldSearchText(artistName);
  if (!foldedArtist || foldedArtist.length < 2) return false;
  const escaped = foldedArtist.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const re = new RegExp(`(^|[^a-z0-9])${escaped}([^a-z0-9]|$)`, 'i');
  return re.test(foldSearchText(title));
}

function DetailHero({
  kicker,
  title,
  subtitle,
  coverUrl,
  tracks,
  sourceLabel,
  sourcePlaylist,
  searchQuery,
  onSearchChange,
}: {
  kicker: string;
  title: string;
  subtitle: string;
  coverUrl: string;
  tracks: Track[];
  sourceLabel: string;
  sourcePlaylist?: string;
  searchQuery: string;
  onSearchChange: (q: string) => void;
}) {
  const playTracks = usePlayerStore((s) => s.playTracks);
  const recordRecentPlaylist = useLibraryStore((s) => s.recordRecentPlaylist);

  return (
    <div className="space-y-4">
      <div className="flex flex-col sm:flex-row sm:items-end gap-4 sm:gap-6 rounded-3xl border border-white/10 bg-obsidian-900/80 p-4 sm:p-6">
        <img
          src={coverUrl}
          width={160}
          height={160}
          alt={title}
          className="h-32 w-32 sm:h-40 sm:w-40 rounded-2xl object-cover flex-shrink-0 border border-white/12 shadow-2xl bg-obsidian-800"
        />
        <div className="min-w-0 flex-1 space-y-2">
          <span className="text-[10px] font-mono font-bold uppercase tracking-widest text-amber-gold">
            {kicker}
          </span>
          <h1 className="text-2xl sm:text-3xl font-black tracking-tight text-white">{title}</h1>
          <p className="text-xs sm:text-sm text-slate-400 line-clamp-2">{subtitle}</p>
          <div className="flex items-center gap-2.5 pt-2 flex-wrap">
            <button
              type="button"
              disabled={!tracks.length}
              onClick={() => {
                if (!tracks.length) return;
                triggerHaptic('medium');
                if (sourcePlaylist) recordRecentPlaylist(sourcePlaylist);
                playTracks(tracks, 0, { sourceLabel, sourcePlaylist });
              }}
              className="inline-flex items-center gap-2 rounded-full bg-matte-ivory px-5 py-2.5 text-xs font-extrabold text-obsidian-950 hover:bg-white active:scale-95 transition-all cursor-pointer disabled:opacity-40"
            >
              <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
              <span>Play</span>
            </button>
            <button
              type="button"
              disabled={!tracks.length}
              onClick={() => {
                if (!tracks.length) return;
                triggerHaptic('medium');
                if (sourcePlaylist) recordRecentPlaylist(sourcePlaylist);
                playTracks(artistSpacedShuffle(tracks), 0, { sourceLabel, sourcePlaylist });
              }}
              className="inline-flex items-center gap-2 rounded-full border border-white/12 bg-white/8 px-4 py-2.5 text-xs font-bold text-white hover:bg-white/15 active:scale-95 transition-all cursor-pointer disabled:opacity-40"
            >
              <Shuffle className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Shuffle</span>
            </button>
            <span className="text-xs font-mono text-slate-400 ml-1">{tracks.length} tracks</span>
          </div>
        </div>
      </div>

      {/* Sticky Inline Filter Input (Consistent across Playlist, Artist & Genre) */}
      <div className="sticky top-14 z-20 -mx-4 px-4 py-2 bg-obsidian-950/90 backdrop-blur-xl">
        <div className="relative">
          <Search
            className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => onSearchChange(e.target.value)}
            placeholder={`Filter ${tracks.length} tracks…`}
            className="w-full rounded-2xl border border-white/10 bg-white/[0.05] py-2.5 pl-10 pr-9 text-xs text-white placeholder:text-slate-500 focus:border-amber-gold/50 focus:outline-none"
          />
          {searchQuery && (
            <button
              type="button"
              onClick={() => onSearchChange('')}
              aria-label="Clear filter"
              className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white cursor-pointer"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

export function PlaylistDetailPage() {
  const { name } = useParams();
  const roomName = name ? decodeURIComponent(name) : '';
  const { catalog, isLoading } = useCatalog();
  const recordRecentPlaylist = useLibraryStore((s) => s.recordRecentPlaylist);

  const [activeSubFilter, setActiveSubFilter] = useState('All');
  const [query, setQuery] = useState('');

  useEffect(() => {
    setActiveSubFilter('All');
    setQuery('');
    if (roomName) recordRecentPlaylist(roomName);
  }, [roomName, recordRecentPlaylist]);

  const roomTracks = useMemo(() => {
    if (!catalog || !roomName) return [];
    return catalog.tracks.filter((t) => !t.hidden && t.playlists.includes(roomName));
  }, [catalog, roomName]);

  const subFilters = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of roomTracks) {
      const sf = t.playlist_subfilters?.[roomName];
      if (sf) counts.set(sf, (counts.get(sf) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [roomTracks, roomName]);

  const filteredTracks = useMemo(() => {
    const q = foldSearchText(query);
    return roomTracks.filter((t) => {
      if (activeSubFilter !== 'All' && t.playlist_subfilters?.[roomName] !== activeSubFilter) {
        return false;
      }
      if (q && !foldSearchText(`${t.title} ${t.artist} ${t.album} ${t.year}`).includes(q)) {
        return false;
      }
      return true;
    });
  }, [roomTracks, roomName, activeSubFilter, query]);

  if (isLoading || !catalog) {
    return <div className="h-64 rounded-3xl bg-white/5 animate-pulse" />;
  }

  const cfg = catalog.playlist_config[roomName];

  return (
    <div className="space-y-4">
      <DetailHero
        kicker="LISTENING ROOM"
        title={roomName}
        subtitle={cfg?.desc || `Curated archive · ${roomName}`}
        coverUrl={getPlaylistCoverUrl(cfg?.cover)}
        tracks={filteredTracks}
        sourceLabel={roomName}
        sourcePlaylist={roomName}
        searchQuery={query}
        onSearchChange={setQuery}
      />

      {subFilters.length > 1 && (
        <div className="flex gap-2 overflow-x-auto hide-scrollbar fade-edges-x pr-4">
          <button
            type="button"
            onClick={() => setActiveSubFilter('All')}
            className={`rounded-full px-3 py-1.5 text-xs font-bold whitespace-nowrap border transition-colors cursor-pointer ${
              activeSubFilter === 'All'
                ? 'bg-amber-gold text-obsidian-950 border-amber-gold'
                : 'bg-white/[0.04] text-slate-300 border-white/10 hover:text-white'
            }`}
          >
            All ({roomTracks.length})
          </button>
          {subFilters.map(([sf, cnt]) => (
            <button
              key={sf}
              type="button"
              onClick={() => setActiveSubFilter(sf)}
              className={`rounded-full px-3 py-1.5 text-xs font-bold whitespace-nowrap border transition-colors cursor-pointer ${
                activeSubFilter === sf
                  ? 'bg-amber-gold text-obsidian-950 border-amber-gold'
                  : 'bg-white/[0.04] text-slate-300 border-white/10 hover:text-white'
              }`}
            >
              {sf} ({cnt})
            </button>
          ))}
        </div>
      )}

      <VirtualTrackList tracks={filteredTracks} sourceLabel={roomName} sourcePlaylist={roomName} />
    </div>
  );
}

export function ArtistDetailPage() {
  const { name } = useParams();
  const artistName = name ? decodeURIComponent(name) : '';
  const { catalog, isLoading } = useCatalog();
  const visualsQuery = useVisuals(Boolean(artistName));
  const openCinema = useUiStore((s) => s.openCinema);
  const [query, setQuery] = useState('');

  const artistTracks = useMemo(() => {
    if (!catalog || !artistName) return [];
    const target = foldSearchText(artistName);
    return catalog.tracks.filter(
      (t) =>
        !t.hidden &&
        t.artist
          .split(/[;,]/)
          .map((p) => foldSearchText(p))
          .some((p) => p === target || p.includes(target)),
    );
  }, [catalog, artistName]);

  const filteredTracks = useMemo(() => {
    const q = foldSearchText(query);
    if (!q) return artistTracks;
    return artistTracks.filter((t) =>
      foldSearchText(`${t.title} ${t.album} ${t.year}`).includes(q),
    );
  }, [artistTracks, query]);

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

  if (isLoading || !catalog) {
    return <div className="h-64 rounded-3xl bg-white/5 animate-pulse" />;
  }

  const artistSummary = catalog.all_artists.find(
    (a) => foldSearchText(a.name) === foldSearchText(artistName),
  );
  const coverUrl = artistSummary?.img
    ? `/api/cover?url=${encodeURIComponent(artistSummary.img)}`
    : getTrackCoverUrl(artistTracks[0]);

  return (
    <div className="space-y-5">
      <DetailHero
        kicker="ARTIST ARCHIVE"
        title={artistName}
        subtitle={`${artistTracks.length} curated drops in The Song Drop`}
        coverUrl={coverUrl}
        tracks={filteredTracks}
        sourceLabel={artistName}
        searchQuery={query}
        onSearchChange={setQuery}
      />

      {matchingVisuals.length > 0 && (
        <section className="space-y-2.5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-extrabold text-white">Screening Room Appearances</h2>
            <span className="text-[11px] font-mono text-slate-400">
              {matchingVisuals.length} videos
            </span>
          </div>
          <div className="flex gap-3 overflow-x-auto hide-scrollbar fade-edges-x pr-4">
            {matchingVisuals.map((v, idx) => (
              <button
                key={v.id}
                type="button"
                onClick={() => openCinema(matchingVisuals, idx, v.kind)}
                className="group w-56 flex-shrink-0 text-left space-y-1.5 cursor-pointer"
              >
                <div className="relative aspect-video overflow-hidden rounded-2xl border border-white/10 bg-obsidian-800">
                  <img
                    loading="lazy"
                    src={`https://i.ytimg.com/vi/${encodeURIComponent(v.id)}/hqdefault.jpg`}
                    alt={v.t}
                    className="h-full w-full object-cover group-hover:scale-105 transition-transform duration-500"
                  />
                </div>
                <div className="text-xs font-bold text-white group-hover:text-amber-gold line-clamp-1">
                  {v.t}
                </div>
              </button>
            ))}
          </div>
        </section>
      )}

      <VirtualTrackList tracks={filteredTracks} sourceLabel={artistName} />
    </div>
  );
}

export function GenreDetailPage() {
  const { name } = useParams();
  const genreName = name ? decodeURIComponent(name) : '';
  const { catalog, isLoading } = useCatalog();
  const [query, setQuery] = useState('');

  const genreTracks = useMemo(() => {
    if (!catalog || !genreName) return [];
    const target = foldSearchText(genreName);
    return catalog.tracks.filter(
      (t) => !t.hidden && t.genres.some((g) => foldSearchText(g) === target),
    );
  }, [catalog, genreName]);

  const filteredTracks = useMemo(() => {
    const q = foldSearchText(query);
    if (!q) return genreTracks;
    return genreTracks.filter((t) =>
      foldSearchText(`${t.title} ${t.artist} ${t.album} ${t.year}`).includes(q),
    );
  }, [genreTracks, query]);

  if (isLoading || !catalog) {
    return <div className="h-64 rounded-3xl bg-white/5 animate-pulse" />;
  }

  return (
    <div className="space-y-4">
      <DetailHero
        kicker="SONIC GENRE"
        title={genreName}
        subtitle={catalog.genres[genreName]?.desc || `Curated ${genreName} archive`}
        coverUrl={getTrackCoverUrl(genreTracks[0])}
        tracks={filteredTracks}
        sourceLabel={genreName}
        searchQuery={query}
        onSearchChange={setQuery}
      />
      <VirtualTrackList tracks={filteredTracks} sourceLabel={genreName} />
    </div>
  );
}
