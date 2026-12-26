import type { Track } from '@shared/types';
import { CheckCircle2, ChevronLeft, ChevronRight, Download, Loader2 } from 'lucide-react';
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useParams } from 'react-router';
import {
  DetailLoadingSkeleton,
  EditorialDetailHero,
  type FilterPill,
  formatTotalRuntime,
  getSignatureArtists,
  getTopGenres,
  getYearSpan,
  handleCoverFallback,
  hexToRgbTriplet,
  isQueueMatchingContext,
  makeLegibleAccent,
  RoomPillRail,
  StickyFilterRail,
  safeDecodeParam,
  splitRoomDesc,
  useHeroOutOfView,
} from '@/components/detail/DetailShared';
import { VirtualTrackList } from '@/components/lists/VirtualTrackList';
import { getEraSortKey, getPlaylistCoverThumbUrl, getPlaylistCoverUrl } from '@/data/homeContexts';
import { getCoverFeaturedArtists } from '@/data/playlistCoverArtists';
import { useCatalog } from '@/hooks/useCatalog';
import { fetchFullCatalog } from '@/services/catalogClient';
import { downloadTrackOffline, listOfflineTrackIds } from '@/services/offlineVault';
import { triggerHaptic } from '@/services/telegram';
import { useLibraryStore } from '@/stores/libraryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';
import { foldSearchText, isEraPlaylist } from '@/workers/catalogEngine';

export function PlaylistDetailPage() {
  const { name } = useParams();
  const navigate = useNavigate();
  const roomName = safeDecodeParam(name);
  const { catalog, isLoading, isFullReady, isError } = useCatalog();
  const recordRecentPlaylist = useLibraryStore((s) => s.recordRecentPlaylist);
  const currentTrackId = usePlayerStore((s) => s.queue[s.currentIndex]?.id ?? null);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const activeSourcePlaylist = usePlayerStore((s) => s.sourcePlaylist);
  const queueLen = usePlayerStore((s) => s.queue.length);
  const playTracks = usePlayerStore((s) => s.playTracks);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const showToast = useUiStore((s) => s.showToast);

  const { heroRef, scrolledPast: showMiniHeader } = useHeroOutOfView();
  const scrollToIndexRef = useRef<((idx: number) => void) | null>(null);

  const [activeSub, setActiveSub] = useState('All');
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);

  const [offlineIds, setOfflineIds] = useState<Set<string>>(() => new Set());
  const [dlProgress, setDlProgress] = useState<{ done: number; total: number } | null>(null);
  const dlCancelRef = useRef(false);

  useEffect(() => {
    if (!roomName) return;
    document.title = `${roomName} — The Song Drop`;
    setActiveSub('All');
    setQuery('');
    dlCancelRef.current = true;
    setDlProgress(null);
    return () => {
      document.title = 'The Song Drop';
    };
  }, [roomName]);

  useEffect(() => {
    let cancelled = false;
    void listOfflineTrackIds()
      .then((ids) => {
        if (!cancelled) setOfflineIds(new Set(ids));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, []);

  const roomTracks = useMemo(() => {
    if (!catalog || !roomName) return [];
    return catalog.tracks.filter((t) => !t.hidden && t.playlists.includes(roomName));
  }, [catalog, roomName]);

  const searchIndex = useMemo(
    () =>
      roomTracks.map((t) => ({
        track: t,
        hay: foldSearchText(`${t.title} ${t.artist} ${t.album} ${t.year}`),
      })),
    [roomTracks],
  );

  useEffect(() => {
    if (roomName && (catalog?.playlist_config[roomName] || roomTracks.length > 0)) {
      recordRecentPlaylist(roomName);
    }
  }, [roomName, catalog, roomTracks.length, recordRecentPlaylist]);

  const isFiltered = activeSub !== 'All' || deferredQuery.trim().length > 0;

  useEffect(() => {
    if (isFullReady && !isFiltered && roomName && roomTracks.length > 0) {
      usePlayerStore.getState().hydrateQueueTracks(roomName, roomTracks);
    }
  }, [isFullReady, isFiltered, roomName, roomTracks]);

  const subFilters = useMemo(() => {
    const counts = new Map<string, number>();
    for (const t of roomTracks) {
      const sf = t.playlist_subfilters?.[roomName] || '';
      if (sf) counts.set(sf, (counts.get(sf) ?? 0) + 1);
    }
    return [...counts.entries()].sort((a, b) => b[1] - a[1]);
  }, [roomTracks, roomName]);

  const filteredTracks = useMemo(() => {
    const q = foldSearchText(deferredQuery);
    const base: Track[] = [];
    for (const entry of searchIndex) {
      const { track: t, hay } = entry;
      if (activeSub !== 'All' && (t.playlist_subfilters?.[roomName] || '') !== activeSub) {
        continue;
      }
      if (q && !hay.includes(q)) continue;
      base.push(t);
    }
    return base;
  }, [searchIndex, activeSub, roomName, deferredQuery]);

  const eraChronoList = useMemo(() => {
    if (!catalog) return [];
    return Object.keys(catalog.playlists)
      .filter((p) => isEraPlaylist(p) && (catalog.playlists[p] ?? 0) > 0)
      .sort((a, b) => getEraSortKey(a) - getEraSortKey(b));
  }, [catalog]);

  const signatureArtists = useMemo(() => getSignatureArtists(roomTracks, 3), [roomTracks]);
  const primaryGenre = useMemo(() => getTopGenres(roomTracks, 1)[0] ?? '', [roomTracks]);
  const runtime = useMemo(() => formatTotalRuntime(roomTracks), [roomTracks]);
  const yearSpan = useMemo(() => getYearSpan(roomTracks), [roomTracks]);
  const activeTrackIndexInList = useMemo(
    () => (currentTrackId ? filteredTracks.findIndex((t) => t.id === currentTrackId) : -1),
    [currentTrackId, filteredTracks],
  );

  const cfg = catalog?.playlist_config[roomName];
  const eraMode = isEraPlaylist(roomName);
  const collectionName = cfg?.col || '';

  const siblingRooms = useMemo(() => {
    if (!catalog || !collectionName || eraMode) return [];
    return (catalog.collections[collectionName]?.playlists ?? [])
      .filter((p) => p !== roomName && (catalog.playlists[p] ?? 0) > 0)
      .slice(0, 12);
  }, [catalog, collectionName, eraMode, roomName]);

  const allOfflineSaved = useMemo(
    () => roomTracks.length > 0 && roomTracks.every((t) => offlineIds.has(t.id)),
    [roomTracks, offlineIds],
  );

  const handleDownloadPlaylist = useCallback(async () => {
    if (!roomTracks.length) return;
    if (dlProgress) {
      dlCancelRef.current = true;
      setDlProgress(null);
      showToast('Playlist download cancelled');
      return;
    }
    if (allOfflineSaved) {
      showToast('All tracks already saved offline');
      return;
    }
    const missing = roomTracks.filter((t) => !offlineIds.has(t.id));
    dlCancelRef.current = false;
    setDlProgress({ done: 0, total: missing.length });
    triggerHaptic('medium');
    showToast(`Saving ${missing.length} tracks offline…`);

    let done = 0;
    for (const track of missing) {
      if (dlCancelRef.current) break;
      try {
        await downloadTrackOffline(track.id, track.message_id);
        setOfflineIds((prev) => new Set(prev).add(track.id));
      } catch {
        // Skip failed individual track and continue
      }
      done += 1;
      if (!dlCancelRef.current) {
        setDlProgress({ done, total: missing.length });
      }
    }
    if (!dlCancelRef.current) {
      setDlProgress(null);
      triggerHaptic('success');
      showToast(`${roomName} saved for offline playback`);
    }
  }, [roomTracks, dlProgress, allOfflineSaved, offlineIds, roomName, showToast]);

  const handleMiniPlayToggle = useCallback(() => {
    if (!filteredTracks.length) return;
    if (isQueueMatchingContext(filteredTracks, isFiltered, roomName, roomName)) {
      triggerHaptic('light');
      void togglePlay();
      return;
    }
    triggerHaptic('medium');
    playTracks(filteredTracks, 0, {
      sourceLabel: roomName,
      sourcePlaylist: roomName,
      shuffle: false,
    });
    if (!isFiltered && !isFullReady && roomTracks.length < (catalog?.playlists[roomName] ?? 0)) {
      void fetchFullCatalog()
        .then((full) => {
          const fullRoomTracks = full.tracks.filter(
            (t) => !t.hidden && t.playlists.includes(roomName),
          );
          usePlayerStore.getState().hydrateQueueTracks(roomName, fullRoomTracks);
        })
        .catch(() => {});
    }
  }, [
    filteredTracks,
    isFiltered,
    roomName,
    togglePlay,
    playTracks,
    isFullReady,
    roomTracks.length,
    catalog?.playlists,
  ]);

  const handleJumpToActive = useCallback(() => {
    scrollToIndexRef.current?.(activeTrackIndexInList);
  }, [activeTrackIndexInList]);

  const handleEmptyReset = useCallback(() => {
    setQuery('');
    setActiveSub('All');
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

  if (isLoading || !catalog || (!isFullReady && roomTracks.length === 0)) {
    return <DetailLoadingSkeleton />;
  }

  const collectionColor = collectionName ? catalog.collections[collectionName]?.color : undefined;
  const accentColor = makeLegibleAccent(cfg?.color || collectionColor || '#f6b856');
  const rgb = hexToRgbTriplet(accentColor);
  const coverArtists = getCoverFeaturedArtists(roomName);
  const { linerNote } = splitRoomDesc(cfg?.desc);
  const coverUrl = getPlaylistCoverUrl(cfg?.cover);

  const eraIdx = eraMode ? eraChronoList.indexOf(roomName) : -1;
  const prevEra = eraIdx > 0 ? eraChronoList[eraIdx - 1] : null;
  const nextEra =
    eraIdx >= 0 && eraIdx < eraChronoList.length - 1 ? eraChronoList[eraIdx + 1] : null;

  const miniIsPlaying =
    isPlaying &&
    queueLen > 0 &&
    activeSourcePlaylist === roomName &&
    isQueueMatchingContext(filteredTracks, isFiltered, roomName, roomName);

  const filterPills: FilterPill[] =
    subFilters.length > 0
      ? [{ id: 'All', label: 'All' }, ...subFilters.map(([sf]) => ({ id: sf, label: sf }))]
      : [];

  return (
    <div className="space-y-4">
      <EditorialDetailHero
        ambientCover={coverUrl}
        lightboxCover={coverUrl}
        lightboxCaption={
          coverArtists.length > 0 ? `Cover featuring ${coverArtists.join(' & ')}` : collectionName
        }
        accentColor={accentColor}
        watermark={eraMode ? roomName : undefined}
        title={roomName}
        linerNote={
          linerNote ||
          (eraMode
            ? `Curated defining pressings from ${roomName}.`
            : 'Curated listening room in The Song Drop.')
        }
        tracks={filteredTracks}
        isFiltered={isFiltered}
        sourceLabel={roomName}
        sourcePlaylist={roomName}
        pinRoomName={roomName}
        shareUrl={
          typeof window !== 'undefined'
            ? `${window.location.origin}/d/p/${encodeURIComponent(roomName)}`
            : undefined
        }
        extraActions={
          <button
            type="button"
            disabled={!roomTracks.length}
            onClick={() => void handleDownloadPlaylist()}
            aria-label={
              dlProgress
                ? `Downloading ${dlProgress.done} of ${dlProgress.total}`
                : allOfflineSaved
                  ? `${roomName} saved offline`
                  : 'Download playlist for offline'
            }
            title={
              dlProgress
                ? `Downloading ${dlProgress.done}/${dlProgress.total} (tap to cancel)`
                : allOfflineSaved
                  ? 'Saved Offline'
                  : 'Download Playlist Offline'
            }
            style={
              dlProgress
                ? {
                    borderColor: `rgba(${rgb}, 0.55)`,
                    background: `rgba(${rgb}, 0.18)`,
                    color: accentColor,
                  }
                : undefined
            }
            className={`inline-flex h-10 min-w-10 sm:h-[42px] sm:min-w-[42px] items-center justify-center gap-1.5 rounded-full border active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 transition-[transform,background-color,border-color,color] cursor-pointer ${
              dlProgress
                ? 'px-3'
                : allOfflineSaved
                  ? 'border-emerald-400/40 bg-emerald-400/15 text-emerald-400'
                  : 'border-white/14 bg-white/[0.06] text-slate-200 hover:border-white/30 hover:text-ivory-bright'
            }`}
          >
            {dlProgress ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                <span className="text-[10px] font-mono font-bold tabular-nums">
                  {dlProgress.done}/{dlProgress.total}
                </span>
              </>
            ) : allOfflineSaved ? (
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Download className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        }
        footerSlot={
          eraMode && (prevEra || nextEra) ? (
            <div className="inline-flex items-center gap-1 rounded-full border border-white/10 bg-white/[0.04] p-1 text-[11px] font-mono">
              {prevEra ? (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('selection');
                    navigate(`/playlist/${encodeURIComponent(prevEra)}`);
                  }}
                  className="inline-flex min-h-[40px] sm:min-h-[36px] items-center gap-1 rounded-full px-3 py-1 font-bold text-slate-300 hover:bg-white/10 hover:text-ivory-bright active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 transition-[transform,background-color,color] cursor-pointer"
                >
                  <ChevronLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{prevEra}</span>
                </button>
              ) : (
                <span className="px-2.5 py-1 text-slate-500">·</span>
              )}
              <span
                className="rounded-full px-3 py-1.5 font-extrabold"
                style={{ background: `rgba(${rgb}, 0.20)`, color: accentColor }}
              >
                {roomName}
              </span>
              {nextEra ? (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('selection');
                    navigate(`/playlist/${encodeURIComponent(nextEra)}`);
                  }}
                  className="inline-flex min-h-[40px] sm:min-h-[36px] items-center gap-1 rounded-full px-3 py-1 font-bold text-slate-300 hover:bg-white/10 hover:text-ivory-bright active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 transition-[transform,background-color,color] cursor-pointer"
                >
                  <span>{nextEra}</span>
                  <ChevronRight className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              ) : (
                <span className="px-2.5 py-1 text-slate-500">·</span>
              )}
            </div>
          ) : undefined
        }
        artwork={
          <div className="relative h-24 w-24 sm:h-52 sm:w-52 overflow-hidden rounded-2xl border border-white/15 bg-obsidian-800 shadow-[0_14px_32px_rgba(0,0,0,0.58)] ring-1 ring-inset ring-white/[0.14]">
            <img
              src={coverUrl}
              alt={roomName}
              width={208}
              height={208}
              fetchPriority="high"
              decoding="async"
              onError={(e) => handleCoverFallback(e.currentTarget)}
              className="h-full w-full object-cover group-hover:scale-[1.03] transition-transform duration-300"
            />
          </div>
        }
        eyebrow={
          <>
            {eraMode ? (
              <span
                style={{
                  borderColor: `rgba(${rgb}, 0.38)`,
                  background: `rgba(${rgb}, 0.14)`,
                  color: accentColor,
                }}
                className="inline-flex items-center rounded-full border px-2.5 py-1 text-[10px] font-mono font-bold uppercase tracking-[0.16em]"
              >
                Sonic Era · Time Capsule
              </span>
            ) : collectionName ? (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  navigate(`/vault?col=${encodeURIComponent(collectionName)}`);
                }}
                style={{
                  borderColor: `rgba(${rgb}, 0.38)`,
                  background: `rgba(${rgb}, 0.14)`,
                  color: accentColor,
                }}
                className="relative inline-flex items-center rounded-full border px-2.5 py-1 text-[10px] font-mono font-bold uppercase tracking-[0.16em] hover:brightness-115 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 transition-[transform,filter] cursor-pointer before:content-[''] before:absolute before:-inset-y-2 before:-inset-x-1"
              >
                {collectionName}
              </button>
            ) : (
              <span
                style={{ color: accentColor }}
                className="inline-flex items-center rounded-full border border-white/12 bg-white/[0.05] px-2.5 py-1 text-[10px] font-mono font-bold uppercase tracking-[0.16em]"
              >
                Listening Room
              </span>
            )}

            {coverArtists.length > 0 && (
              <span className="text-[11px] text-slate-400">
                Cover ·{' '}
                {coverArtists.map((artist, idx) => (
                  <span key={artist}>
                    {idx > 0 && ' & '}
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic('light');
                        navigate(`/artist/${encodeURIComponent(artist)}`);
                      }}
                      className="relative font-semibold text-ivory-bright/90 hover:text-ivory-bright focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 rounded transition-colors cursor-pointer before:content-[''] before:absolute before:-inset-y-2 before:-inset-x-1"
                    >
                      {artist}
                    </button>
                  </span>
                ))}
              </span>
            )}
          </>
        }
        chips={
          signatureArtists.length > 0 ? (
            <div className="flex flex-nowrap items-center justify-start gap-1.5 overflow-x-auto no-scrollbar max-w-full py-1">
              {signatureArtists.map((artist) => (
                <button
                  key={artist.name}
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    navigate(`/artist/${encodeURIComponent(artist.name)}`);
                  }}
                  style={{
                    borderColor: `rgba(${rgb}, 0.30)`,
                    background: `rgba(${rgb}, 0.10)`,
                    color: accentColor,
                  }}
                  className="relative inline-flex shrink-0 items-center rounded-full border px-2.5 py-1 text-[10.5px] leading-tight font-semibold before:absolute before:-inset-y-2 before:inset-x-0 hover:brightness-125 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 transition-[transform,filter] cursor-pointer"
                >
                  <span className="truncate">{artist.name}</span>
                </button>
              ))}
            </div>
          ) : undefined
        }
        metaLine={
          <>
            <span>{roomTracks.length} tracks</span>
            {runtime && <span>· {runtime}</span>}
            {yearSpan && <span>· {yearSpan}</span>}
            {primaryGenre && (
              <>
                <span>·</span>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    navigate(`/genre/${encodeURIComponent(primaryGenre)}`);
                  }}
                  className="relative text-slate-300 hover:text-ivory-bright focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 rounded transition-colors cursor-pointer before:content-[''] before:absolute before:-inset-y-2 before:-inset-x-1"
                >
                  {primaryGenre}
                </button>
              </>
            )}
          </>
        }
      />

      <div ref={heroRef} aria-hidden="true" className="h-px -mb-px pointer-events-none" />
      <StickyFilterRail
        key={roomName}
        pills={filterPills}
        activePill={activeSub}
        onSelectPill={setActiveSub}
        searchQuery={query}
        onSearchChange={setQuery}
        totalCount={roomTracks.length}
        filteredCount={filteredTracks.length}
        placeholder={`Filter ${roomTracks.length} tracks in ${roomName}…`}
        accentColor={accentColor}
        showMiniHeader={showMiniHeader}
        miniTitle={roomName}
        miniCover={getPlaylistCoverThumbUrl(cfg?.cover)}
        miniIsPlaying={miniIsPlaying}
        onMiniPlayToggle={handleMiniPlayToggle}
        activeTrackIndexInList={activeTrackIndexInList}
        onJumpToActive={handleJumpToActive}
      />

      <div key={activeSub} className="hero-swap-in">
        <VirtualTrackList
          tracks={filteredTracks}
          sourceLabel={roomName}
          sourcePlaylist={roomName}
          scrollToIndexRef={scrollToIndexRef}
          emptyMessage={query ? `No tracks match "${query}".` : 'No tracks in this filter.'}
          onEmptyReset={query || activeSub !== 'All' ? handleEmptyReset : undefined}
        />
      </div>

      <RoomPillRail
        title={`More in ${collectionName}`}
        rooms={siblingRooms}
        catalog={catalog}
        borderTop
        headerRight={
          <button
            type="button"
            onClick={() => navigate(`/vault?col=${encodeURIComponent(collectionName)}`)}
            className="inline-flex min-h-[40px] items-center text-[11px] font-semibold text-amber-soft hover:text-amber-gold active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60 rounded transition-[transform,color] cursor-pointer"
          >
            View all →
          </button>
        }
      />
    </div>
  );
}
