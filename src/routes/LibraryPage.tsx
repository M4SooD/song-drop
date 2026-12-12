import * as Tabs from '@radix-ui/react-tabs';
import type { Track } from '@shared/types';
import {
  HardDrive,
  Heart,
  ListMusic,
  MoreHorizontal,
  Play,
  Plus,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { VirtualTrackList } from '@/components/lists/VirtualTrackList';
import { useCatalog } from '@/hooks/useCatalog';
import {
  deleteOfflineTrack,
  getOfflineUsageBytes,
  listOfflineTrackIds,
} from '@/services/offlineVault';
import { triggerHaptic } from '@/services/telegram';
import { useLibraryStore } from '@/stores/libraryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';

const DAY_MS = 86_400_000;

export function LibraryPage() {
  const { catalog } = useCatalog();
  const [activeTab, setActiveTab] = useState('liked');
  const [newPlName, setNewPlName] = useState('');
  const [selectedPlId, setSelectedPlId] = useState<string | null>(null);
  const [openMenuPlId, setOpenMenuPlId] = useState<string | null>(null);
  const [offlineIds, setOfflineIds] = useState<string[]>([]);
  const [offlineBytes, setOfflineBytes] = useState(0);

  const favorites = useLibraryStore((s) => s.favorites);
  const personalPlaylists = useLibraryStore((s) => s.personalPlaylists);
  const tasteProfile = useLibraryStore((s) => s.tasteProfile);
  const createPersonalPlaylist = useLibraryStore((s) => s.createPersonalPlaylist);
  const removeTrackFromPersonalPlaylist = useLibraryStore((s) => s.removeTrackFromPersonalPlaylist);
  const deletePersonalPlaylist = useLibraryStore((s) => s.deletePersonalPlaylist);
  const playTracks = usePlayerStore((s) => s.playTracks);
  const showToast = useUiStore((s) => s.showToast);

  useEffect(() => {
    if (activeTab !== 'offline') return;
    void Promise.all([listOfflineTrackIds(), getOfflineUsageBytes()]).then(([ids, bytes]) => {
      setOfflineIds(ids);
      setOfflineBytes(bytes);
    });
  }, [activeTab]);

  const trackMap = useMemo(() => {
    const map = new Map<string, Track>();
    for (const t of catalog?.tracks ?? []) map.set(t.id, t);
    return map;
  }, [catalog]);

  const dailyStamps = useLibraryStore((s) => s.dailyStamps);
  const likedTracks = useMemo(
    () => favorites.map((id) => trackMap.get(id)).filter((t): t is Track => Boolean(t)),
    [favorites, trackMap],
  );

  // On Repeat: plays >= 2 weighted by 21-day half-life decay, penalized by skip ratio
  const onRepeatTracks = useMemo(() => {
    const now = Date.now();
    return Object.entries(tasteProfile.trackStats)
      .filter(([, st]) => st.plays >= 2)
      .map(([id, st]) => {
        const ageDays = Math.max(0, (now - st.lastPlayedAt) / DAY_MS);
        const decay = 0.5 ** (ageDays / 21);
        const skipPenalty = 1 / (1 + (st.skips || 0) * 0.6);
        return { track: trackMap.get(id), score: st.plays * decay * skipPenalty };
      })
      .filter((x): x is { track: Track; score: number } => Boolean(x.track))
      .sort((a, b) => b.score - a.score)
      .slice(0, 40)
      .map((x) => x.track);
  }, [tasteProfile.trackStats, trackMap]);

  // Forgotten Gems: loved/repeated tracks (zero skips) untouched for > 14 days
  const forgottenGems = useMemo(() => {
    const cutoff = Date.now() - 14 * DAY_MS;
    const favSet = new Set(favorites);
    return Object.entries(tasteProfile.trackStats)
      .filter(
        ([id, st]) =>
          (st.plays >= 2 || favSet.has(id)) &&
          (st.skips || 0) === 0 &&
          st.lastPlayedAt > 0 &&
          st.lastPlayedAt < cutoff,
      )
      .map(([id, st]) => ({
        track: trackMap.get(id),
        score: st.plays + (favSet.has(id) ? 3 : 0),
      }))
      .filter((x): x is { track: Track; score: number } => Boolean(x.track))
      .sort((a, b) => b.score - a.score)
      .slice(0, 40)
      .map((x) => x.track);
  }, [tasteProfile.trackStats, favorites, trackMap]);

  const offlineTracks = useMemo(
    () => offlineIds.map((id) => trackMap.get(id)).filter((t): t is Track => Boolean(t)),
    [offlineIds, trackMap],
  );

  return (
    <div className="space-y-6">
      <div className="space-y-1">
        <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-white">
          Collector Library
        </h1>
        <p className="text-xs text-slate-400">
          {likedTracks.length} liked · {personalPlaylists.length} personal playlists ·{' '}
          {dailyStamps.length} daily stamps
        </p>
      </div>

      <Tabs.Root value={activeTab} onValueChange={setActiveTab} className="space-y-5">
        <Tabs.List className="flex gap-1.5 overflow-x-auto hide-scrollbar rounded-full border border-white/10 bg-white/[0.04] p-1">
          {[
            ['liked', 'Liked', Heart],
            ['playlists', 'Playlists', ListMusic],
            ['repeat', 'On Repeat', Sparkles],
            ['offline', 'Offline', HardDrive],
          ].map(([val, label, Icon]) => {
            const Comp = Icon as typeof Heart;
            return (
              <Tabs.Trigger
                key={String(val)}
                value={String(val)}
                className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-full px-3 py-2 text-xs font-bold text-slate-400 whitespace-nowrap data-[state=active]:bg-matte-ivory data-[state=active]:text-obsidian-950 transition-all cursor-pointer"
              >
                <Comp className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{String(label)}</span>
              </Tabs.Trigger>
            );
          })}
        </Tabs.List>

        <Tabs.Content value="liked">
          <VirtualTrackList
            tracks={likedTracks}
            sourceLabel="Liked Songs"
            emptyMessage="Tap the heart on any track to save it to your Liked Songs."
          />
        </Tabs.Content>

        <Tabs.Content value="playlists" className="space-y-4">
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const clean = newPlName.trim();
              if (!clean) return;
              createPersonalPlaylist(clean);
              setNewPlName('');
              showToast(`Created "${clean}"`);
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={newPlName}
              onChange={(e) => setNewPlName(e.target.value)}
              placeholder="Create a personal playlist…"
              className="flex-1 rounded-2xl border border-white/12 bg-white/[0.04] px-4 py-2.5 text-xs text-white placeholder:text-slate-500 focus:border-amber-gold/50 focus:outline-none"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1.5 rounded-2xl bg-matte-ivory px-4 py-2.5 text-xs font-extrabold text-obsidian-950 hover:bg-white cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Create</span>
            </button>
          </form>

          {personalPlaylists.length === 0 ? (
            <div className="rounded-2xl border border-white/8 bg-white/[0.02] py-10 text-center text-xs text-slate-400">
              No personal playlists yet. Create one above or from the Fullscreen Player.
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {personalPlaylists.map((pl) => {
                const plTracks = pl.trackIds
                  .map((id) => trackMap.get(id))
                  .filter((t): t is Track => Boolean(t));
                const menuOpen = openMenuPlId === pl.id;
                const isSelected = selectedPlId === pl.id;
                return (
                  <div
                    key={pl.id}
                    role="button"
                    tabIndex={0}
                    onClick={(e) => {
                      if (!(e.target as HTMLElement).closest('button')) {
                        setSelectedPlId(isSelected ? null : pl.id);
                      }
                    }}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        setSelectedPlId(isSelected ? null : pl.id);
                      }
                    }}
                    className={`relative flex items-center justify-between gap-3 rounded-2xl border p-3.5 cursor-pointer transition-colors ${
                      isSelected
                        ? 'border-amber-gold/45 bg-amber-gold/[0.08]'
                        : 'border-white/10 bg-white/[0.03] hover:bg-white/[0.06]'
                    }`}
                  >
                    <div className="min-w-0 flex-1">
                      <h3 className="text-sm font-extrabold text-white truncate">{pl.name}</h3>
                      <p className="text-[11px] text-slate-400 mt-0.5">{plTracks.length} tracks</p>
                    </div>
                    <div className="flex items-center gap-1.5 flex-shrink-0">
                      <button
                        type="button"
                        disabled={!plTracks.length}
                        onClick={() => {
                          triggerHaptic('medium');
                          playTracks(plTracks, 0, { sourceLabel: pl.name });
                        }}
                        aria-label={`Play ${pl.name}`}
                        className="inline-flex h-9 w-9 items-center justify-center rounded-full bg-matte-ivory text-obsidian-950 hover:bg-white disabled:opacity-35 cursor-pointer"
                      >
                        <Play className="h-4 w-4 fill-current ml-0.5" aria-hidden="true" />
                      </button>

                      {/* Safe overflow menu prevents accidental mobile playlist deletion */}
                      <div className="relative">
                        <button
                          type="button"
                          onClick={() => setOpenMenuPlId(menuOpen ? null : pl.id)}
                          aria-label={`Options for ${pl.name}`}
                          className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-300 hover:text-white cursor-pointer"
                        >
                          <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                        </button>
                        {menuOpen && (
                          <div className="absolute right-0 top-10 z-20 w-36 rounded-xl border border-white/12 bg-obsidian-900 p-1 shadow-2xl">
                            <button
                              type="button"
                              onClick={() => {
                                deletePersonalPlaylist(pl.id);
                                if (selectedPlId === pl.id) setSelectedPlId(null);
                                setOpenMenuPlId(null);
                                showToast(`Deleted "${pl.name}"`);
                              }}
                              className="flex w-full items-center gap-2 rounded-lg px-3 py-2 text-xs font-bold text-rose-400 hover:bg-rose-500/15 cursor-pointer"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>Delete</span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {selectedPlId &&
            (() => {
              const selPl = personalPlaylists.find((p) => p.id === selectedPlId);
              if (!selPl) return null;
              const selTracks = selPl.trackIds
                .map((id) => trackMap.get(id))
                .filter((t): t is Track => Boolean(t));
              return (
                <div className="space-y-2.5 pt-2 border-t border-white/8">
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-extrabold text-amber-gold">{selPl.name}</h3>
                    <span className="text-[11px] font-mono text-slate-400">
                      {selTracks.length} tracks
                    </span>
                  </div>
                  <VirtualTrackList
                    tracks={selTracks}
                    sourceLabel={selPl.name}
                    emptyMessage="This playlist is empty — tap + on any track to add it here."
                    onRemoveTrack={(t) => {
                      removeTrackFromPersonalPlaylist(selPl.id, t.id);
                      showToast(`Removed "${t.title}"`);
                    }}
                  />
                </div>
              );
            })()}
        </Tabs.Content>

        <Tabs.Content value="repeat" className="space-y-6">
          <div className="space-y-2.5">
            <h2 className="text-sm font-extrabold text-white">On Repeat</h2>
            <VirtualTrackList
              tracks={onRepeatTracks}
              sourceLabel="On Repeat"
              emptyMessage="Play your favorite drops twice or more to build your On Repeat mix."
            />
          </div>
          {forgottenGems.length > 0 && (
            <div className="space-y-2.5">
              <h2 className="text-sm font-extrabold text-white">Forgotten Gems</h2>
              <VirtualTrackList tracks={forgottenGems} sourceLabel="Forgotten Gems" />
            </div>
          )}
        </Tabs.Content>

        <Tabs.Content value="offline" className="space-y-4">
          <div className="flex items-center justify-between rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3 text-xs">
            <span className="font-bold text-white">
              Offline Sanctuary ({offlineTracks.length} tracks)
            </span>
            <span className="font-mono text-amber-gold">
              {(offlineBytes / (1024 * 1024)).toFixed(1)} MB stored
            </span>
          </div>
          <VirtualTrackList
            tracks={offlineTracks}
            sourceLabel="Offline Sanctuary"
            emptyMessage="No tracks downloaded for offline playback yet."
          />
          {offlineTracks.length > 0 && (
            <button
              type="button"
              onClick={async () => {
                for (const id of offlineIds) await deleteOfflineTrack(id);
                setOfflineIds([]);
                setOfflineBytes(0);
                showToast('Offline cache cleared');
              }}
              className="rounded-full border border-rose-500/30 bg-rose-500/10 px-4 py-2 text-xs font-bold text-rose-300 hover:bg-rose-500/20 cursor-pointer"
            >
              Clear All Offline Audio
            </button>
          )}
        </Tabs.Content>
      </Tabs.Root>
    </div>
  );
}
