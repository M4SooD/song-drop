import * as Tabs from '@radix-ui/react-tabs';
import type { PersonalPlaylist, Track } from '@shared/types';
import {
  ArrowUpDown,
  Bookmark,
  Check,
  Compass,
  Disc3,
  HardDrive,
  Heart,
  ListMusic,
  MoreHorizontal,
  Pencil,
  Play,
  Plus,
  Search,
  Shuffle,
  Sparkles,
  Trash2,
  User,
  X,
} from 'lucide-react';
import { useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { VirtualTrackList } from '@/components/lists/VirtualTrackList';
import {
  getPlaylistCoverThumbUrl,
  getPlaylistCoverUrl,
  getTrackCoverUrl,
} from '@/data/homeContexts';
import { useCatalog } from '@/hooks/useCatalog';
import {
  clearOfflineTracks,
  deleteOfflineTrack,
  getOfflineUsageBytes,
  listOfflineTrackIds,
} from '@/services/offlineVault';
import { triggerHaptic } from '@/services/telegram';
import { useAuthStore } from '@/stores/authStore';
import { useLibraryStore } from '@/stores/libraryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';
import { foldSearchText } from '@/workers/catalogEngine';

const DAY_MS = 86_400_000;
const VALID_TABS = new Set(['liked', 'playlists', 'repeat', 'offline']);
const LIBRARY_TABS = ['liked', 'playlists', 'repeat', 'offline'] as const;

const COLLECTOR_TIERS = [
  { name: 'Initiate', min: 0 },
  { name: 'Selector', min: 15 },
  { name: 'Archivist', min: 50 },
  { name: 'Curator', min: 150 },
  { name: 'Vault Keeper', min: 400 },
] as const;

function getCollectorTierProgress(score: number) {
  let current: (typeof COLLECTOR_TIERS)[number] = COLLECTOR_TIERS[0];
  let next: (typeof COLLECTOR_TIERS)[number] | null = COLLECTOR_TIERS[1];
  for (let i = 0; i < COLLECTOR_TIERS.length; i++) {
    const t = COLLECTOR_TIERS[i];
    if (t && score >= t.min) {
      current = t;
      next = COLLECTOR_TIERS[i + 1] ?? null;
    }
  }
  const pct = next
    ? Math.min(100, Math.round(((score - current.min) / (next.min - current.min)) * 100))
    : 100;
  return { name: current.name, nextName: next?.name ?? null, pct };
}

function formatTotalMinutes(tracks: Track[]): string {
  const sec = tracks.reduce((sum, t) => sum + (Number(t.duration) || 0), 0);
  const mins = Math.max(1, Math.round(sec / 60));
  return `${mins} min`;
}

function EmptyLibraryCtas() {
  const navigate = useNavigate();
  return (
    <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
      <button
        type="button"
        onClick={() => {
          triggerHaptic('light');
          navigate('/vault');
        }}
        className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-amber-gold/35 bg-amber-gold/12 px-4 py-2 text-xs font-bold text-amber-gold hover:bg-amber-gold/20 transition-colors cursor-pointer"
      >
        <Compass className="h-3.5 w-3.5" aria-hidden="true" />
        <span>Explore Sound Vault</span>
      </button>
      <button
        type="button"
        onClick={() => {
          triggerHaptic('light');
          navigate('/');
        }}
        className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.05] px-4 py-2 text-xs font-bold text-ivory-bright hover:bg-white/10 transition-colors cursor-pointer"
      >
        <Disc3 className="h-3.5 w-3.5 text-amber-soft" aria-hidden="true" />
        <span>Spin Daily Pressing</span>
      </button>
    </div>
  );
}

function PlaylistCoverMosaic({ tracks }: { tracks: Track[] }) {
  const covers = tracks
    .map((t) => ({ id: t.id, src: getTrackCoverUrl(t) }))
    .filter((item) => item.src && !item.src.includes('/assets/logo.png'))
    .slice(0, 4);

  if (covers.length === 0) {
    return (
      <div className="h-14 w-14 flex-shrink-0 rounded-xl border border-white/10 bg-gradient-to-br from-amber-gold/15 via-obsidian-800 to-obsidian-900 flex items-center justify-center">
        <Disc3 className="h-6 w-6 text-amber-gold/75" aria-hidden="true" />
      </div>
    );
  }

  if (covers.length < 4) {
    return (
      <div className="h-14 w-14 flex-shrink-0 overflow-hidden rounded-xl border border-white/10 bg-obsidian-800">
        <img loading="lazy" src={covers[0]?.src} alt="" className="h-full w-full object-cover" />
      </div>
    );
  }

  return (
    <div className="grid grid-cols-2 grid-rows-2 h-14 w-14 flex-shrink-0 overflow-hidden rounded-xl border border-white/10 bg-obsidian-800">
      {covers.map((item) => (
        <img
          key={item.id}
          loading="lazy"
          src={item.src}
          alt=""
          className="h-full w-full object-cover"
        />
      ))}
    </div>
  );
}

interface CrateActionBarProps {
  title: string;
  subtitle: string;
  tracks: Track[];
  sourceLabel: string;
  extraAction?: React.ReactNode;
}

function CrateActionBar({
  title,
  subtitle,
  tracks,
  sourceLabel,
  extraAction,
}: CrateActionBarProps) {
  const playTracks = usePlayerStore((s) => s.playTracks);
  if (tracks.length === 0) return null;
  return (
    <div className="flex items-center justify-between gap-3 rounded-2xl border border-white/8 bg-white/[0.025] px-3.5 py-2.5">
      <div className="min-w-0 flex-1">
        <div className="text-xs font-extrabold text-ivory-bright truncate">{title}</div>
        <div className="text-[11px] text-slate-400 truncate">{subtitle}</div>
      </div>
      <div className="flex items-center gap-1.5 flex-shrink-0">
        {extraAction}
        <button
          type="button"
          onClick={() => {
            triggerHaptic('medium');
            playTracks(tracks, 0, { sourceLabel });
          }}
          className="inline-flex min-h-10 items-center gap-1.5 rounded-full bg-matte-ivory px-3.5 text-xs font-extrabold text-obsidian-950 shadow-[0_6px_18px_-4px_rgba(246,184,86,0.28)] hover:bg-white active:scale-[0.97] transition-[transform,background-color] cursor-pointer"
        >
          <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
          <span>Play</span>
        </button>
        <button
          type="button"
          onClick={() => {
            triggerHaptic('light');
            playTracks(tracks, 0, { sourceLabel, shuffle: true });
          }}
          aria-label={`Shuffle ${title}`}
          className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/[0.11] bg-white/[0.06] text-ivory-bright hover:border-amber-gold/35 hover:text-amber-gold active:scale-[0.97] transition-[transform,background-color,border-color,color] cursor-pointer"
        >
          <Shuffle className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

type PersonalSortMode = 'added' | 'newest' | 'oldest' | 'title';
const PERSONAL_SORT_ORDER: readonly PersonalSortMode[] = ['added', 'newest', 'oldest', 'title'];
const PERSONAL_SORT_LABELS: Record<PersonalSortMode, string> = {
  added: 'Added',
  newest: 'Newest',
  oldest: 'Oldest',
  title: 'A–Z',
};

export function LibraryPage() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const { catalog } = useCatalog();

  const tabParam = searchParams.get('tab') ?? 'liked';
  const activeTab = VALID_TABS.has(tabParam) ? tabParam : 'liked';

  const setActiveTab = useCallback(
    (next: string) => {
      setSearchParams(
        (prev) => {
          const p = new URLSearchParams(prev);
          if (next === 'liked') p.delete('tab');
          else p.set('tab', next);
          return p;
        },
        { replace: true },
      );
    },
    [setSearchParams],
  );

  const [newPlName, setNewPlName] = useState('');
  const [likedQuery, setLikedQuery] = useState('');
  const deferredLikedQuery = useDeferredValue(likedQuery);
  const [selectedPlId, setSelectedPlId] = useState<string | null>(null);
  const [personalSort, setPersonalSort] = useState<PersonalSortMode>('added');
  const [openMenuPlId, setOpenMenuPlId] = useState<string | null>(null);
  const [renamingPlId, setRenamingPlId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDeletePlId, setConfirmDeletePlId] = useState<string | null>(null);
  const [confirmClearOffline, setConfirmClearOffline] = useState(false);
  const [editingPinned, setEditingPinned] = useState(false);
  const [offlineIds, setOfflineIds] = useState<string[]>([]);
  const [offlineBytes, setOfflineBytes] = useState(0);
  const detailPanelRef = useRef<HTMLDivElement>(null);

  const user = useAuthStore((s) => s.user);
  const favorites = useLibraryStore((s) => s.favorites);
  const pinnedRooms = useLibraryStore((s) => s.pinnedRooms);
  const recentPlaylists = useLibraryStore((s) => s.recentPlaylists);
  const personalPlaylists = useLibraryStore((s) => s.personalPlaylists);
  const dailyStamps = useLibraryStore((s) => s.dailyStamps);
  const tasteProfile = useLibraryStore((s) => s.tasteProfile);
  const togglePinnedRoom = useLibraryStore((s) => s.togglePinnedRoom);
  const createPersonalPlaylist = useLibraryStore((s) => s.createPersonalPlaylist);
  const renamePersonalPlaylist = useLibraryStore((s) => s.renamePersonalPlaylist);
  const removeTrackFromPersonalPlaylist = useLibraryStore((s) => s.removeTrackFromPersonalPlaylist);
  const deletePersonalPlaylist = useLibraryStore((s) => s.deletePersonalPlaylist);
  const playTracks = usePlayerStore((s) => s.playTracks);
  const showToast = useUiStore((s) => s.showToast);
  const setProfileSheetOpen = useUiStore((s) => s.setProfileSheetOpen);

  // Refresh offline vault when switching to offline tab or returning to window
  const refreshOfflineVault = useCallback(async (isCancelled: () => boolean) => {
    const [ids, bytes] = await Promise.all([listOfflineTrackIds(), getOfflineUsageBytes()]);
    if (!isCancelled()) {
      setOfflineIds(ids);
      setOfflineBytes(bytes);
    }
  }, []);

  useEffect(() => {
    if (activeTab !== 'offline') {
      setConfirmClearOffline(false);
      return;
    }
    let cancelled = false;
    void refreshOfflineVault(() => cancelled);
    const onFocus = () => void refreshOfflineVault(() => cancelled);
    window.addEventListener('focus', onFocus);
    return () => {
      cancelled = true;
      window.removeEventListener('focus', onFocus);
    };
  }, [activeTab, refreshOfflineVault]);

  // Dismiss playlist overflow menu on Escape or outside click
  useEffect(() => {
    if (!openMenuPlId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenMenuPlId(null);
        setConfirmDeletePlId(null);
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target?.closest('[data-pl-menu]')) {
        setOpenMenuPlId(null);
        setConfirmDeletePlId(null);
      }
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('pointerdown', onPointerDown);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('pointerdown', onPointerDown);
    };
  }, [openMenuPlId]);

  const trackMap = useMemo(() => {
    const map = new Map<string, Track>();
    for (const t of catalog?.tracks ?? []) {
      if (!t.hidden) map.set(t.id, t);
    }
    return map;
  }, [catalog]);

  const likedTracks = useMemo(
    () => favorites.map((id) => trackMap.get(id)).filter((t): t is Track => Boolean(t)),
    [favorites, trackMap],
  );

  const likedSearchIndex = useMemo(
    () =>
      likedTracks.map((track) => ({
        track,
        folded: foldSearchText(`${track.title} ${track.artist} ${track.album ?? ''}`),
      })),
    [likedTracks],
  );

  const filteredLikedTracks = useMemo(() => {
    const q = foldSearchText(deferredLikedQuery.trim());
    if (!q) return likedTracks;
    const tokens = q.split(/\s+/).filter(Boolean);
    return likedSearchIndex
      .filter((entry) => tokens.every((tok) => entry.folded.includes(tok)))
      .map((entry) => entry.track);
  }, [likedTracks, likedSearchIndex, deferredLikedQuery]);

  // Memoized personal playlist tracks so typing in the create input never recomputes
  const playlistTracksMap = useMemo(() => {
    const map = new Map<string, Track[]>();
    for (const pl of personalPlaylists) {
      map.set(
        pl.id,
        pl.trackIds.map((id) => trackMap.get(id)).filter((t): t is Track => Boolean(t)),
      );
    }
    return map;
  }, [personalPlaylists, trackMap]);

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

  // Pinned Rooms shelf (falls back to Recently Visited rooms if none pinned yet)
  const shelfRooms = useMemo(() => {
    const isPinnedMode = pinnedRooms.length > 0;
    const names = isPinnedMode ? pinnedRooms : recentPlaylists.slice(0, 8);
    const items = names
      .filter((name) => !catalog || (catalog.playlists[name] ?? 0) > 0)
      .map((name) => ({
        name,
        count: catalog?.playlists[name] ?? 0,
        cover: catalog?.playlist_config[name]?.cover,
      }));
    return { isPinnedMode, items };
  }, [pinnedRooms, recentPlaylists, catalog]);

  const totalPlays = useMemo(
    () => Object.values(tasteProfile.trackStats).reduce((s, x) => s + x.plays, 0),
    [tasteProfile.trackStats],
  );
  const collectorScore =
    favorites.length * 2 +
    dailyStamps.length * 5 +
    (tasteProfile.blindReveals || 0) * 3 +
    totalPlays;
  const tierProgress = getCollectorTierProgress(collectorScore);
  const tierName = tierProgress.name;

  const selectedPlaylist: PersonalPlaylist | null = useMemo(
    () => personalPlaylists.find((p) => p.id === selectedPlId) ?? null,
    [personalPlaylists, selectedPlId],
  );
  const selectedTracksRaw = selectedPlaylist
    ? (playlistTracksMap.get(selectedPlaylist.id) ?? [])
    : [];
  const selectedTracks = useMemo(() => {
    if (personalSort === 'added') return selectedTracksRaw;
    const copy = [...selectedTracksRaw];
    if (personalSort === 'newest') {
      return copy.sort((a, b) => (Number(b.year) || 0) - (Number(a.year) || 0));
    }
    if (personalSort === 'oldest') {
      return copy.sort((a, b) => (Number(a.year) || 9999) - (Number(b.year) || 9999));
    }
    return copy.sort((a, b) => a.title.localeCompare(b.title));
  }, [selectedTracksRaw, personalSort]);

  const handleSelectPlaylist = (plId: string) => {
    const next = selectedPlId === plId ? null : plId;
    setSelectedPlId(next);
    if (next) {
      requestAnimationFrame(() => {
        const reduced =
          typeof window !== 'undefined' &&
          window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
        detailPanelRef.current?.scrollIntoView({
          behavior: reduced ? 'auto' : 'smooth',
          block: 'nearest',
        });
      });
    }
  };

  const handlePlayRoom = useCallback(
    (roomName: string) => {
      if (!catalog) {
        navigate(`/playlist/${encodeURIComponent(roomName)}`);
        return;
      }
      const roomTracks = catalog.tracks.filter((t) => !t.hidden && t.playlists.includes(roomName));
      if (roomTracks.length > 0) {
        triggerHaptic('medium');
        playTracks(roomTracks, 0, {
          sourceLabel: roomName,
          sourcePlaylist: roomName,
          shuffle: true,
        });
      } else {
        navigate(`/playlist/${encodeURIComponent(roomName)}`);
      }
    },
    [catalog, navigate, playTracks],
  );

  const trimmedNewPl = newPlName.trim();

  return (
    <div className="space-y-6 pb-8">
      {!user && (favorites.length >= 2 || personalPlaylists.length >= 1) && (
        <div className="flex items-center justify-between gap-3 rounded-2xl border border-amber-gold/20 bg-amber-gold/[0.07] px-3.5 py-2.5 text-xs">
          <span className="text-slate-200 truncate">Sync likes &amp; crates across devices</span>
          <button
            type="button"
            onClick={() => {
              triggerHaptic('light');
              setProfileSheetOpen(true);
            }}
            className="inline-flex min-h-10 flex-shrink-0 items-center rounded-full bg-amber-gold px-3.5 py-2 text-[11px] font-extrabold text-obsidian-950 hover:brightness-110 active:scale-[0.97] transition-[transform,filter] cursor-pointer"
          >
            1-Tap Connect
          </button>
        </div>
      )}
      {/* Collector Passport Header Strip */}
      <div
        className="relative overflow-hidden rounded-3xl border border-amber-gold/20 p-4 sm:p-5"
        style={{
          background:
            'radial-gradient(circle at 92% 10%, rgba(246,184,86,0.14), transparent 55%), linear-gradient(155deg, rgba(19,22,34,0.92) 0%, rgba(9,10,15,0.96) 100%)',
        }}
      >
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-amber-gold/45 to-transparent"
        />
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <div className="inline-flex items-center gap-1.5 rounded-full border border-amber-gold/25 bg-amber-gold/10 px-2.5 py-0.5 text-[10px] font-mono font-bold uppercase tracking-widest text-amber-gold">
              <span>{tierName}</span>
              {user && <span className="h-1.5 w-1.5 rounded-full bg-emerald-400" />}
            </div>
            <h1 className="text-xl sm:text-2xl font-extrabold tracking-tight text-ivory-bright">
              Collector Library
            </h1>
            <p className="text-xs text-slate-400">
              {favorites.length} liked · {personalPlaylists.length}{' '}
              {personalPlaylists.length === 1 ? 'crate' : 'crates'} · {dailyStamps.length} stamps
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              triggerHaptic('light');
              setProfileSheetOpen(true);
            }}
            className="inline-flex min-h-10 items-center gap-1.5 rounded-full border border-white/[0.11] bg-white/[0.06] backdrop-blur-md px-3.5 text-xs font-bold text-ivory-bright/90 hover:bg-white/[0.11] hover:border-amber-gold/35 hover:text-amber-gold active:scale-[0.97] transition-[transform,background-color,border-color,color] flex-shrink-0 cursor-pointer"
          >
            <User className="h-3.5 w-3.5 text-amber-gold" aria-hidden="true" />
            <span>Passport</span>
          </button>
        </div>
        <div className="mt-3 pt-2.5 border-t border-white/[0.07] space-y-1">
          <div className="flex items-center justify-between text-[10px] font-mono text-slate-400">
            <span>Score {collectorScore}</span>
            <span>
              {tierProgress.nextName ? `Next: ${tierProgress.nextName}` : 'Max Tier Reached'}
            </span>
          </div>
          <div className="h-1 w-full overflow-hidden rounded-full bg-white/[0.08]">
            <div
              className="h-full rounded-full bg-gradient-to-r from-amber-gold to-amber-soft transition-[width] duration-500"
              style={{ width: `${tierProgress.pct}%` }}
            />
          </div>
        </div>
      </div>

      {/* Pinned Rooms / Recently Visited Vinyl Shelf */}
      {shelfRooms.items.length > 0 && (
        <section className="space-y-2.5">
          <div className="flex items-center justify-between gap-2">
            <h2 className="inline-flex items-center gap-1.5 text-xs font-extrabold uppercase tracking-wider text-slate-400">
              <Bookmark className="h-3.5 w-3.5 text-amber-gold" aria-hidden="true" />
              <span>{shelfRooms.isPinnedMode ? 'Pinned Rooms' : 'Recently Spun Rooms'}</span>
            </h2>
            <div className="flex items-center gap-2">
              <span className="text-[10px] font-mono text-slate-500">
                {shelfRooms.items.length} {shelfRooms.items.length === 1 ? 'room' : 'rooms'}
              </span>
              {shelfRooms.isPinnedMode && (
                <button
                  type="button"
                  aria-pressed={editingPinned}
                  onClick={() => {
                    triggerHaptic('selection');
                    setEditingPinned((prev) => !prev);
                  }}
                  className={`relative inline-flex items-center rounded-full border px-2.5 py-1 text-[11px] leading-none font-bold transition-colors cursor-pointer before:content-[''] before:absolute before:-inset-y-2 before:-inset-x-1 ${
                    editingPinned
                      ? 'border-amber-gold/45 bg-amber-gold/15 text-amber-gold'
                      : 'border-white/10 bg-white/[0.04] text-slate-300 hover:border-white/25 hover:text-white'
                  }`}
                >
                  {editingPinned ? 'Done' : 'Edit'}
                </button>
              )}
            </div>
          </div>
          <div className="flex gap-3 overflow-x-auto hide-scrollbar fade-edges-x pr-4">
            {shelfRooms.items.map((room) => (
              <div
                key={room.name}
                className="group relative w-28 sm:w-32 flex-shrink-0 aspect-square overflow-hidden rounded-2xl border border-white/10 bg-obsidian-800 shadow-[0_8px_22px_rgba(0,0,0,0.5)] ring-1 ring-inset ring-white/[0.12]"
              >
                <img
                  loading="lazy"
                  src={getPlaylistCoverThumbUrl(room.cover)}
                  onError={(e) => {
                    const full = getPlaylistCoverUrl(room.cover);
                    if (e.currentTarget.src !== full) e.currentTarget.src = full;
                  }}
                  alt={room.name}
                  className="h-full w-full object-cover group-hover:scale-[1.035] transition-transform duration-500"
                />
                {/* Stretched open-room button (WCAG clean, zero nested buttons) */}
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    navigate(`/playlist/${encodeURIComponent(room.name)}`);
                  }}
                  aria-label={`Open ${room.name}`}
                  className="absolute inset-0 z-10 cursor-pointer"
                />
                {/* Quick Shuffle Play (hidden while editing pins so unpin is unmistakable) */}
                {!(shelfRooms.isPinnedMode && editingPinned) && (
                  <button
                    type="button"
                    onClick={() => handlePlayRoom(room.name)}
                    aria-label={`Play ${room.name}`}
                    className="absolute top-1.5 right-1.5 z-20 inline-flex h-10 w-10 items-center justify-center rounded-full bg-obsidian-950/80 text-ivory-bright border border-white/15 hover:bg-amber-gold hover:text-obsidian-950 active:scale-[0.95] transition-[transform,background-color,color] cursor-pointer"
                  >
                    <Play className="h-3.5 w-3.5 fill-current ml-0.5" aria-hidden="true" />
                  </button>
                )}
                {/* Unpin button (revealed only when Edit mode is active) */}
                {shelfRooms.isPinnedMode && editingPinned && (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      togglePinnedRoom(room.name);
                      if (pinnedRooms.length <= 1) setEditingPinned(false);
                      showToast(`Unpinned "${room.name}"`);
                    }}
                    aria-label={`Unpin ${room.name}`}
                    className="absolute top-1.5 right-1.5 z-20 inline-flex h-10 w-10 items-center justify-center rounded-full bg-obsidian-950/85 text-rose-300 border border-rose-400/35 hover:bg-rose-500/25 hover:text-ivory-bright active:scale-[0.95] transition-[transform,background-color,color] cursor-pointer"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Zero-Clipping 4-Tab Bar with GPU Sliding Matte-Ivory Indicator */}
      <Tabs.Root value={activeTab} onValueChange={setActiveTab} className="space-y-5">
        <Tabs.List
          aria-label="Library sections"
          className="relative grid grid-cols-4 rounded-full border border-white/[0.09] bg-white/[0.05] backdrop-blur-md p-1"
        >
          <span
            aria-hidden="true"
            style={{
              width: 'calc((100% - 8px) / 4)',
              transform: `translate3d(${Math.max(0, LIBRARY_TABS.indexOf(activeTab as (typeof LIBRARY_TABS)[number])) * 100}%, 0, 0)`,
              transition: 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1)',
            }}
            className="pointer-events-none absolute left-1 top-1 bottom-1 rounded-full bg-matte-ivory shadow-[0_4px_14px_rgba(0,0,0,0.35)]"
          />
          {(
            [
              ['liked', 'Liked', Heart],
              ['playlists', 'Crates', ListMusic],
              ['repeat', 'Mixes', Sparkles],
              ['offline', 'Offline', HardDrive],
            ] as const
          ).map(([val, label, Icon]) => (
            <Tabs.Trigger
              key={val}
              value={val}
              className="relative z-10 inline-flex min-h-10 items-center justify-center gap-1 rounded-full px-1.5 sm:px-3 text-[11px] sm:text-xs font-bold text-slate-400 hover:text-ivory-bright whitespace-nowrap data-[state=active]:text-obsidian-950 active:scale-[0.97] transition-[transform,color] cursor-pointer"
            >
              <Icon className="h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />
              <span className="truncate">{label}</span>
            </Tabs.Trigger>
          ))}
        </Tabs.List>

        {/* TAB 1: LIKED */}
        <Tabs.Content value="liked" className="space-y-3">
          <div key={activeTab} className="hero-swap-in space-y-3">
            <CrateActionBar
              title="Liked Songs"
              subtitle={`${filteredLikedTracks.length} saved drops · ${formatTotalMinutes(filteredLikedTracks)}`}
              tracks={filteredLikedTracks}
              sourceLabel="Liked Songs"
            />
            {likedTracks.length >= 6 && (
              <div className="relative flex items-center">
                <Search
                  className="pointer-events-none absolute left-3.5 h-4 w-4 text-slate-400"
                  aria-hidden="true"
                />
                <input
                  type="search"
                  dir="auto"
                  value={likedQuery}
                  onChange={(e) => setLikedQuery(e.target.value)}
                  placeholder="Filter liked songs…"
                  aria-label="Filter liked songs"
                  className="w-full min-h-10 rounded-2xl border border-white/10 bg-white/[0.035] pl-10 pr-11 py-2 text-base sm:text-sm text-ivory-bright placeholder:text-slate-500 focus:border-amber-gold/45 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
                />
                {likedQuery && (
                  <button
                    type="button"
                    onClick={() => setLikedQuery('')}
                    aria-label="Clear liked filter"
                    className="absolute right-1 inline-flex h-10 w-10 items-center justify-center rounded-full text-slate-400 hover:text-ivory-bright cursor-pointer"
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>
                )}
              </div>
            )}
            <VirtualTrackList
              tracks={filteredLikedTracks}
              sourceLabel="Liked Songs"
              emptyMessage={
                likedQuery.trim()
                  ? `No liked songs match "${likedQuery.trim()}".`
                  : 'Tap the heart on any track to save it to your Liked Songs.'
              }
            />
            {likedTracks.length === 0 && <EmptyLibraryCtas />}
          </div>
        </Tabs.Content>

        {/* TAB 2: PERSONAL CRATES (PLAYLISTS) */}
        <Tabs.Content value="playlists" className="space-y-4">
          <div key={activeTab} className="hero-swap-in space-y-4">
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (!trimmedNewPl) return;
                const duplicate = personalPlaylists.some(
                  (p) => p.name.toLowerCase() === trimmedNewPl.toLowerCase(),
                );
                if (duplicate) {
                  showToast(`"${trimmedNewPl}" already exists`);
                  return;
                }
                createPersonalPlaylist(trimmedNewPl);
                setNewPlName('');
                triggerHaptic('light');
                showToast(`Created "${trimmedNewPl}"`);
              }}
              className="flex gap-2"
            >
              <input
                type="text"
                dir="auto"
                maxLength={80}
                value={newPlName}
                onChange={(e) => setNewPlName(e.target.value)}
                placeholder="Name a new personal crate…"
                aria-label="Create a personal playlist"
                className="flex-1 min-h-11 rounded-2xl border border-white/12 bg-white/[0.04] px-4 py-2.5 text-base sm:text-sm text-ivory-bright placeholder:text-slate-500 focus:border-amber-gold/50 focus:outline-none"
              />
              <button
                type="submit"
                disabled={!trimmedNewPl}
                className="inline-flex min-h-11 items-center gap-1.5 rounded-2xl bg-matte-ivory px-4 py-2.5 text-xs font-extrabold text-obsidian-950 hover:bg-white active:scale-[0.97] disabled:opacity-40 transition-[transform,opacity] cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Create</span>
              </button>
            </form>

            {personalPlaylists.length === 0 ? (
              <div className="rounded-2xl border border-white/8 bg-white/[0.02] py-10 px-4 text-center space-y-1.5">
                <div className="text-xs font-bold text-ivory-bright">Your crate shelf is empty</div>
                <p className="text-[11px] text-slate-400">
                  Create a personal crate above or tap + on any track to start curating.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {personalPlaylists.map((pl) => {
                  const plTracks = playlistTracksMap.get(pl.id) ?? [];
                  const menuOpen = openMenuPlId === pl.id;
                  const isSelected = selectedPlId === pl.id;
                  const isRenaming = renamingPlId === pl.id;
                  const isConfirmingDelete = confirmDeletePlId === pl.id;

                  return (
                    <div
                      key={pl.id}
                      className={`relative flex items-center justify-between gap-3 rounded-2xl border p-3 transition-colors ${
                        isSelected
                          ? 'border-amber-gold/45 bg-amber-gold/[0.08]'
                          : 'border-white/10 bg-white/[0.03] hover:bg-white/[0.06]'
                      }`}
                    >
                      {/* Stretched selection button (WCAG 4.1.2 clean — zero nested buttons) */}
                      {!isRenaming && (
                        <button
                          type="button"
                          onClick={() => handleSelectPlaylist(pl.id)}
                          aria-label={`Open ${pl.name}`}
                          aria-expanded={isSelected}
                          className="absolute inset-0 z-10 rounded-2xl cursor-pointer"
                        />
                      )}

                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <PlaylistCoverMosaic tracks={plTracks} />
                        <div className="min-w-0 flex-1">
                          {isRenaming ? (
                            <form
                              onSubmit={(e) => {
                                e.preventDefault();
                                const clean = renameDraft.trim();
                                if (clean) {
                                  renamePersonalPlaylist(pl.id, clean);
                                  showToast(`Renamed to "${clean}"`);
                                }
                                setRenamingPlId(null);
                              }}
                              className="relative z-20 flex items-center gap-1.5"
                            >
                              <input
                                type="text"
                                dir="auto"
                                maxLength={80}
                                value={renameDraft}
                                onChange={(e) => setRenameDraft(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Escape') setRenamingPlId(null);
                                }}
                                aria-label="Rename crate"
                                className="w-full min-w-0 rounded-lg border border-amber-gold/50 bg-obsidian-950 px-2.5 py-1.5 text-base sm:text-xs font-bold text-ivory-bright focus:outline-none"
                              />
                              <button
                                type="submit"
                                aria-label="Save name"
                                className="inline-flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-lg bg-amber-gold text-obsidian-950 active:scale-[0.96] transition-transform cursor-pointer"
                              >
                                <Check className="h-4 w-4" aria-hidden="true" />
                              </button>
                            </form>
                          ) : (
                            <>
                              <h3
                                dir="auto"
                                className="text-sm font-extrabold text-ivory-bright truncate"
                              >
                                {pl.name}
                              </h3>
                              <p className="text-[11px] font-mono text-slate-400 mt-0.5 truncate">
                                {plTracks.length} {plTracks.length === 1 ? 'drop' : 'drops'}
                                {plTracks.length > 0 ? ` · ${formatTotalMinutes(plTracks)}` : ''}
                              </p>
                            </>
                          )}
                        </div>
                      </div>

                      {!isRenaming && (
                        <div className="relative z-20 flex items-center gap-1.5 flex-shrink-0">
                          <button
                            type="button"
                            disabled={!plTracks.length}
                            onClick={() => {
                              triggerHaptic('medium');
                              playTracks(plTracks, 0, { sourceLabel: pl.name });
                            }}
                            aria-label={`Play ${pl.name}`}
                            className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-matte-ivory text-obsidian-950 hover:bg-white disabled:opacity-35 cursor-pointer"
                          >
                            <Play className="h-4 w-4 fill-current ml-0.5" aria-hidden="true" />
                          </button>

                          <div className="relative" data-pl-menu>
                            <button
                              type="button"
                              aria-haspopup="menu"
                              aria-expanded={menuOpen}
                              onClick={() => {
                                setOpenMenuPlId(menuOpen ? null : pl.id);
                                setConfirmDeletePlId(null);
                              }}
                              aria-label={`Options for ${pl.name}`}
                              className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-300 hover:text-white cursor-pointer"
                            >
                              <MoreHorizontal className="h-4 w-4" aria-hidden="true" />
                            </button>
                            {menuOpen && (
                              <div
                                role="menu"
                                className="absolute right-0 top-11 z-30 w-44 rounded-xl border border-white/12 bg-obsidian-900 p-1.5 shadow-2xl space-y-0.5"
                              >
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    setRenamingPlId(pl.id);
                                    setRenameDraft(pl.name);
                                    setOpenMenuPlId(null);
                                  }}
                                  className="flex w-full min-h-10 items-center gap-2 rounded-lg px-3 py-2 text-xs font-bold text-slate-200 hover:bg-white/10 cursor-pointer"
                                >
                                  <Pencil
                                    className="h-3.5 w-3.5 text-amber-gold"
                                    aria-hidden="true"
                                  />
                                  <span>Rename</span>
                                </button>
                                {plTracks.length > 0 && (
                                  <button
                                    type="button"
                                    role="menuitem"
                                    onClick={() => {
                                      triggerHaptic('light');
                                      playTracks(plTracks, 0, {
                                        sourceLabel: pl.name,
                                        shuffle: true,
                                      });
                                      setOpenMenuPlId(null);
                                    }}
                                    className="flex w-full min-h-10 items-center gap-2 rounded-lg px-3 py-2 text-xs font-bold text-slate-200 hover:bg-white/10 cursor-pointer"
                                  >
                                    <Shuffle
                                      className="h-3.5 w-3.5 text-amber-gold"
                                      aria-hidden="true"
                                    />
                                    <span>Shuffle Crate</span>
                                  </button>
                                )}
                                <button
                                  type="button"
                                  role="menuitem"
                                  onClick={() => {
                                    if (!isConfirmingDelete) {
                                      setConfirmDeletePlId(pl.id);
                                      return;
                                    }
                                    deletePersonalPlaylist(pl.id);
                                    if (selectedPlId === pl.id) setSelectedPlId(null);
                                    setOpenMenuPlId(null);
                                    setConfirmDeletePlId(null);
                                    showToast(`Deleted "${pl.name}"`);
                                  }}
                                  className={`flex w-full min-h-10 items-center gap-2 rounded-lg px-3 py-2 text-xs font-bold cursor-pointer ${
                                    isConfirmingDelete
                                      ? 'bg-rose-500/20 text-rose-300'
                                      : 'text-rose-400 hover:bg-rose-500/15'
                                  }`}
                                >
                                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                                  <span>{isConfirmingDelete ? 'Tap to confirm' : 'Delete'}</span>
                                </button>
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}

            {selectedPlaylist && (
              <div ref={detailPanelRef} className="space-y-3 pt-3 border-t border-white/8">
                <CrateActionBar
                  title={selectedPlaylist.name}
                  subtitle={`${selectedTracks.length} ${selectedTracks.length === 1 ? 'drop' : 'drops'}${selectedTracks.length > 0 ? ` · ${formatTotalMinutes(selectedTracks)}` : ''}`}
                  tracks={selectedTracks}
                  sourceLabel={selectedPlaylist.name}
                  extraAction={
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic('selection');
                        const next =
                          PERSONAL_SORT_ORDER[
                            (PERSONAL_SORT_ORDER.indexOf(personalSort) + 1) %
                              PERSONAL_SORT_ORDER.length
                          ] ?? 'added';
                        setPersonalSort(next);
                        showToast(`Sort: ${PERSONAL_SORT_LABELS[next]}`);
                      }}
                      aria-label={`Sort crate: ${PERSONAL_SORT_LABELS[personalSort]}`}
                      className={`inline-flex h-10 items-center gap-1 rounded-full border px-2.5 text-[11px] font-bold transition-colors cursor-pointer ${
                        personalSort !== 'added'
                          ? 'border-amber-gold/45 bg-amber-gold/15 text-amber-gold'
                          : 'border-white/[0.11] bg-white/[0.06] text-slate-300 hover:border-amber-gold/35 hover:text-amber-gold'
                      }`}
                    >
                      <ArrowUpDown className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{PERSONAL_SORT_LABELS[personalSort]}</span>
                    </button>
                  }
                />
                {selectedTracks.length === 0 && (
                  <div className="flex items-center justify-between gap-2 px-1">
                    <h3 dir="auto" className="text-sm font-extrabold text-amber-gold truncate">
                      {selectedPlaylist.name}
                    </h3>
                    <span className="text-[11px] font-mono text-slate-400 flex-shrink-0">
                      0 drops
                    </span>
                  </div>
                )}
                <VirtualTrackList
                  key={selectedPlaylist.id}
                  tracks={selectedTracks}
                  sourceLabel={selectedPlaylist.name}
                  emptyMessage="This crate is empty — tap + on any track to add it here."
                  onRemoveTrack={(t) => {
                    removeTrackFromPersonalPlaylist(selectedPlaylist.id, t.id);
                    showToast(`Removed "${t.title}"`);
                  }}
                />
              </div>
            )}
          </div>
        </Tabs.Content>

        {/* TAB 3: PERSONAL MIXES (ON REPEAT + FORGOTTEN GEMS) */}
        <Tabs.Content value="repeat" className="space-y-6">
          <div key={activeTab} className="hero-swap-in space-y-6">
            <div className="space-y-3">
              <h2 className="text-sm font-extrabold text-ivory-bright">On Repeat</h2>
              <CrateActionBar
                title="Heavy Rotation"
                subtitle="Your most-spun drops weighted by recent plays"
                tracks={onRepeatTracks}
                sourceLabel="On Repeat"
              />
              <VirtualTrackList
                tracks={onRepeatTracks}
                sourceLabel="On Repeat"
                emptyMessage="Spin your favorite drops twice or more to build your On Repeat mix."
              />
              {onRepeatTracks.length === 0 && <EmptyLibraryCtas />}
            </div>
            {forgottenGems.length > 0 && (
              <div className="space-y-3 pt-2 border-t border-white/8">
                <h2 className="text-sm font-extrabold text-ivory-bright">Forgotten Gems</h2>
                <CrateActionBar
                  title="Deep Cuts to Revisit"
                  subtitle="Loved drops untouched for 14+ days — drop the needle again"
                  tracks={forgottenGems}
                  sourceLabel="Forgotten Gems"
                />
                <VirtualTrackList tracks={forgottenGems} sourceLabel="Forgotten Gems" />
              </div>
            )}
          </div>
        </Tabs.Content>

        {/* TAB 4: OFFLINE SANCTUARY */}
        <Tabs.Content value="offline" className="space-y-4">
          <div key={activeTab} className="hero-swap-in space-y-4">
            <div className="flex items-center justify-between gap-3 rounded-2xl border border-white/10 bg-white/[0.03] px-4 py-3 text-xs">
              <div className="min-w-0">
                <div className="font-extrabold text-ivory-bright">
                  Offline Sanctuary ({offlineTracks.length})
                </div>
                <div className="text-[11px] text-slate-400 mt-0.5">
                  Stored locally for zero-signal listening
                </div>
              </div>
              <span className="font-mono font-bold text-amber-gold flex-shrink-0">
                {(offlineBytes / (1024 * 1024)).toFixed(1)} MB
              </span>
            </div>

            <CrateActionBar
              title="Offline Sanctuary"
              subtitle={`${offlineTracks.length} cached drops · ${formatTotalMinutes(offlineTracks)}`}
              tracks={offlineTracks}
              sourceLabel="Offline Sanctuary"
            />

            <VirtualTrackList
              tracks={offlineTracks}
              sourceLabel="Offline Sanctuary"
              emptyMessage="Download tracks from the Fullscreen Player to keep them offline."
              onRemoveTrack={async (t) => {
                await deleteOfflineTrack(t.id);
                const [ids, bytes] = await Promise.all([
                  listOfflineTrackIds(),
                  getOfflineUsageBytes(),
                ]);
                setOfflineIds(ids);
                setOfflineBytes(bytes);
                showToast(`Removed "${t.title}" from offline`);
              }}
            />
            {offlineTracks.length === 0 && <EmptyLibraryCtas />}

            {(offlineIds.length > 0 || offlineBytes > 0) && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={async () => {
                    if (!confirmClearOffline) {
                      setConfirmClearOffline(true);
                      return;
                    }
                    try {
                      await clearOfflineTracks();
                      setOfflineIds([]);
                      setOfflineBytes(0);
                      setConfirmClearOffline(false);
                      showToast('Offline cache cleared');
                    } catch {
                      showToast('Could not clear offline cache');
                    }
                  }}
                  className={`min-h-10 rounded-full border px-4 py-2 text-xs font-bold transition-colors cursor-pointer ${
                    confirmClearOffline
                      ? 'border-rose-400 bg-rose-500/25 text-rose-200'
                      : 'border-rose-500/30 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20'
                  }`}
                >
                  {confirmClearOffline ? 'Tap again to confirm clear' : 'Clear All Offline Audio'}
                </button>
                {confirmClearOffline && (
                  <button
                    type="button"
                    onClick={() => setConfirmClearOffline(false)}
                    className="min-h-10 rounded-full border border-white/10 px-3.5 text-xs font-bold text-slate-300 hover:text-white cursor-pointer"
                  >
                    Cancel
                  </button>
                )}
              </div>
            )}
          </div>
        </Tabs.Content>
      </Tabs.Root>
    </div>
  );
}
