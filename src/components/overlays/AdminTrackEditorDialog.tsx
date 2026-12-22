import * as Dialog from '@radix-ui/react-dialog';
import type { HydratedCatalog, Track } from '@shared/types';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Check, Plus, SlidersHorizontal, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { useCatalog } from '@/hooks/useCatalog';
import { deleteKvTrack, saveTrackOverride } from '@/services/adminClient';
import { audioEngine } from '@/services/audioEngine';
import { applyCatalogOverrides, type CatalogTrackOverride } from '@/services/catalogOverrides';
import { triggerHaptic } from '@/services/telegram';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';
import { isEraPlaylist, isPersianPlaylist } from '@/workers/catalogEngine';

export function AdminTrackEditorDialog({
  open,
  track,
  onClose,
}: {
  open: boolean;
  track: Track | null;
  onClose: () => void;
}) {
  const { catalog } = useCatalog();
  const queryClient = useQueryClient();
  const showToast = useUiStore((s) => s.showToast);

  const [selectedPlaylists, setSelectedPlaylists] = useState<string[]>([]);
  const [selectedGenres, setSelectedGenres] = useState<string[]>([]);
  const [yearInput, setYearInput] = useState('');
  const [playlistQuery, setPlaylistQuery] = useState('');
  const [customGenre, setCustomGenre] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  useEffect(() => {
    if (!open || !track) return;
    setSelectedPlaylists([...track.playlists]);
    setSelectedGenres([...track.genres]);
    setYearInput(track.year ? String(track.year) : '');
    setPlaylistQuery('');
    setCustomGenre('');
    setConfirmDelete(false);
    setSaving(false);
  }, [open, track]);

  const allPlaylists = useMemo(() => {
    const names = new Set<string>(Object.keys(catalog?.playlists ?? {}));
    for (const pl of selectedPlaylists) names.add(pl);
    return Array.from(names).sort((a, b) => {
      const aPers = isPersianPlaylist(a) ? 1 : 0;
      const bPers = isPersianPlaylist(b) ? 1 : 0;
      const aEra = isEraPlaylist(a) ? 2 : 0;
      const bEra = isEraPlaylist(b) ? 2 : 0;
      const rankDiff = aPers + aEra - (bPers + bEra);
      return rankDiff !== 0 ? rankDiff : a.localeCompare(b);
    });
  }, [catalog?.playlists, selectedPlaylists]);

  const visiblePlaylists = useMemo(() => {
    const q = playlistQuery.trim().toLowerCase();
    if (!q) return allPlaylists;
    return allPlaylists.filter((pl) => pl.toLowerCase().includes(q));
  }, [allPlaylists, playlistQuery]);

  const allGenres = useMemo(() => {
    const names = new Set<string>(Object.keys(catalog?.genres ?? {}));
    for (const g of selectedGenres) names.add(g);
    return Array.from(names).sort((a, b) => a.localeCompare(b));
  }, [catalog?.genres, selectedGenres]);

  const persianMixWarning = useMemo(() => {
    const hasPersian = selectedPlaylists.some(isPersianPlaylist);
    if (!hasPersian) return false;
    return selectedPlaylists.some((pl) => !isPersianPlaylist(pl));
  }, [selectedPlaylists]);

  if (!track) return null;

  const togglePlaylist = (pl: string) => {
    triggerHaptic('light');
    setSelectedPlaylists((prev) =>
      prev.includes(pl) ? prev.filter((item) => item !== pl) : [...prev, pl],
    );
  };

  const toggleGenre = (g: string) => {
    triggerHaptic('light');
    setSelectedGenres((prev) =>
      prev.includes(g) ? prev.filter((item) => item !== g) : [...prev, g],
    );
  };

  const handleAddCustomGenre = () => {
    const trimmed = customGenre.trim();
    if (!trimmed) return;
    if (!selectedGenres.includes(trimmed)) {
      setSelectedGenres((prev) => [...prev, trimmed]);
    }
    setCustomGenre('');
  };

  const updateOverridesCache = (ov: CatalogTrackOverride) => {
    queryClient.setQueryData<{
      overrides: Record<string, CatalogTrackOverride>;
      apply: (cat: HydratedCatalog, ovMap: Record<string, CatalogTrackOverride>) => HydratedCatalog;
    } | null>(['catalog', 'overrides'], (prev) => ({
      overrides: {
        ...(prev?.overrides ?? {}),
        [track.id]: { ...(prev?.overrides?.[track.id] ?? {}), ...ov },
      },
      apply: prev?.apply ?? applyCatalogOverrides,
    }));
  };

  const patchTrackInPlayer = (patch: Partial<Track>) => {
    usePlayerStore.setState((state) => ({
      queue: state.queue.map((t) => (t.id === track.id ? { ...t, ...patch } : t)),
      originalQueue: state.originalQueue.map((t) => (t.id === track.id ? { ...t, ...patch } : t)),
    }));
  };

  const removeTrackFromPlayer = () => {
    const { queue, originalQueue, currentIndex, isPlaying } = usePlayerStore.getState();
    const cur = queue[currentIndex];
    const nextQueue = queue.filter((t) => t.id !== track.id);
    const nextOriginal = originalQueue.filter((t) => t.id !== track.id);

    if (nextQueue.length === 0) {
      audioEngine.clearWantPlay();
      void audioEngine.pauseWithFade(100);
      usePlayerStore.setState({
        queue: [],
        originalQueue: nextOriginal,
        currentIndex: -1,
        isPlaying: false,
        isBuffering: false,
        currentTime: 0,
        duration: 0,
      });
      return;
    }

    if (cur?.id === track.id) {
      const nextIdx = Math.min(currentIndex, nextQueue.length - 1);
      const nextTrack = nextQueue[nextIdx];
      usePlayerStore.setState({
        queue: nextQueue,
        originalQueue: nextOriginal,
        currentIndex: nextIdx,
        currentTime: 0,
        duration: nextTrack?.duration || 0,
        isBuffering: Boolean(isPlaying),
      });
      if (nextTrack) audioEngine.loadTrack(nextTrack, isPlaying);
      return;
    }

    const updatedIdx = cur
      ? Math.max(
          0,
          nextQueue.findIndex((t) => t.id === cur.id),
        )
      : -1;
    usePlayerStore.setState({
      queue: nextQueue,
      originalQueue: nextOriginal,
      currentIndex: updatedIdx,
    });
  };

  const handleSave = async () => {
    if (saving) return;
    const trimmedYear = yearInput.trim();
    if (trimmedYear && !/^(19\d{2}|20[0-3]\d)$/.test(trimmedYear)) {
      showToast('Enter a valid 4-digit year (1900–2039)');
      return;
    }

    setSaving(true);
    const parsedYear = trimmedYear ? Number(trimmedYear) : '';
    const res = await saveTrackOverride({
      track_id: track.id,
      playlists: selectedPlaylists,
      genres: selectedGenres,
      year: parsedYear,
    });
    setSaving(false);

    if (!res.ok) {
      showToast(res.error || 'Failed to save curator changes');
      return;
    }

    updateOverridesCache({
      playlists: selectedPlaylists,
      genres: selectedGenres,
      year: parsedYear,
    });
    patchTrackInPlayer({
      playlists: selectedPlaylists,
      genres: selectedGenres,
      year: parsedYear,
    });
    triggerHaptic('medium');
    showToast('Track metadata updated');
    onClose();
  };

  const handleDelete = async () => {
    if (saving) return;
    if (!confirmDelete) {
      triggerHaptic('light');
      setConfirmDelete(true);
      return;
    }

    setSaving(true);
    const res = await saveTrackOverride({
      track_id: track.id,
      hidden: true,
    });
    if (!res.ok) {
      setSaving(false);
      showToast(res.error || 'Failed to delete track');
      return;
    }

    void deleteKvTrack(track.id);
    updateOverridesCache({ hidden: true });
    removeTrackFromPlayer();
    setSaving(false);
    triggerHaptic('medium');
    showToast('Track removed from catalog');
    onClose();
  };

  return (
    <Dialog.Root open={open} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[90] bg-black/75 backdrop-blur-sm" />
        <Dialog.Content
          aria-describedby={undefined}
          className="fixed left-1/2 top-1/2 z-[95] flex max-h-[88dvh] w-[calc(100vw-1.5rem)] max-w-lg -translate-x-1/2 -translate-y-1/2 flex-col overflow-hidden rounded-3xl border border-white/12 bg-obsidian-950 text-ivory-bright shadow-2xl focus:outline-none"
        >
          {/* Header */}
          <div className="flex items-center justify-between gap-3 border-b border-white/10 px-5 py-4">
            <div className="flex min-w-0 items-center gap-2.5">
              <span className="inline-flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-full bg-amber-gold/15 text-amber-gold">
                <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
              </span>
              <div className="min-w-0">
                <Dialog.Title className="truncate text-sm font-black text-white">
                  {track.title}
                </Dialog.Title>
                <p className="truncate text-[11px] text-slate-400">{track.artist}</p>
              </div>
            </div>
            <Dialog.Close asChild>
              <button
                type="button"
                aria-label="Close curator editor"
                className="inline-flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </Dialog.Close>
          </div>

          {/* Scrollable Body */}
          <div className="flex-1 space-y-5 overflow-y-auto px-5 py-4">
            {/* Release Year */}
            <div className="space-y-1.5">
              <label
                htmlFor="curator-year-input"
                className="block text-[11px] font-mono font-bold uppercase tracking-wider text-slate-400"
              >
                Release Year
              </label>
              <input
                id="curator-year-input"
                type="number"
                inputMode="numeric"
                min={1900}
                max={2039}
                value={yearInput}
                onChange={(e) => setYearInput(e.target.value)}
                placeholder="e.g. 2019"
                className="h-10 w-full rounded-xl border border-white/12 bg-white/5 px-3.5 text-base sm:text-sm text-white placeholder:text-slate-500 focus:border-amber-gold/60 focus:outline-none"
              />
            </div>

            {/* Playlists */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-slate-400">
                  Playlists ({selectedPlaylists.length})
                </span>
                <input
                  type="search"
                  value={playlistQuery}
                  onChange={(e) => setPlaylistQuery(e.target.value)}
                  placeholder="Filter playlists…"
                  aria-label="Filter playlists"
                  className="h-10 w-44 rounded-xl border border-white/10 bg-white/5 px-3 text-base sm:text-sm text-white placeholder:text-slate-500 focus:border-amber-gold/50 focus:outline-none"
                />
              </div>

              {persianMixWarning && (
                <div className="flex items-center gap-2 rounded-xl border border-amber-gold/40 bg-amber-gold/10 px-3 py-2 text-[11px] text-amber-soft">
                  <AlertTriangle className="h-3.5 w-3.5 flex-shrink-0" aria-hidden="true" />
                  <span>Persian tracks should stay separate from global rooms &amp; Eras.</span>
                </div>
              )}

              <div className="flex max-h-44 flex-wrap gap-1.5 overflow-y-auto pr-1">
                {visiblePlaylists.map((pl) => {
                  const active = selectedPlaylists.includes(pl);
                  return (
                    <button
                      key={pl}
                      type="button"
                      onClick={() => togglePlaylist(pl)}
                      aria-pressed={active}
                      className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors cursor-pointer ${
                        active
                          ? 'border-amber-gold bg-amber-gold text-obsidian-950'
                          : 'border-white/10 bg-white/[0.04] text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      {active && <Check className="h-3 w-3" aria-hidden="true" />}
                      <span>{pl}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Genres */}
            <div className="space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-mono font-bold uppercase tracking-wider text-slate-400">
                  Genres ({selectedGenres.length})
                </span>
              </div>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={customGenre}
                  onChange={(e) => setCustomGenre(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddCustomGenre();
                    }
                  }}
                  placeholder="Add genre…"
                  aria-label="Add custom genre"
                  className="h-10 flex-1 rounded-xl border border-white/10 bg-white/5 px-3 text-base sm:text-sm text-white placeholder:text-slate-500 focus:border-amber-gold/50 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleAddCustomGenre}
                  aria-label="Add genre"
                  className="inline-flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl border border-white/12 bg-white/8 text-white hover:bg-white/15 cursor-pointer"
                >
                  <Plus className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
              <div className="flex max-h-36 flex-wrap gap-1.5 overflow-y-auto pr-1">
                {allGenres.map((g) => {
                  const active = selectedGenres.includes(g);
                  return (
                    <button
                      key={g}
                      type="button"
                      onClick={() => toggleGenre(g)}
                      aria-pressed={active}
                      className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors cursor-pointer ${
                        active
                          ? 'border-matte-ivory bg-matte-ivory text-obsidian-950'
                          : 'border-white/10 bg-white/[0.04] text-slate-300 hover:bg-white/10'
                      }`}
                    >
                      {active && <Check className="h-3 w-3" aria-hidden="true" />}
                      <span>{g}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Footer Actions */}
          <div className="flex items-center justify-between gap-2 border-t border-white/10 px-5 py-3.5">
            <button
              type="button"
              disabled={saving}
              onClick={() => void handleDelete()}
              className={`inline-flex min-h-[42px] items-center gap-1.5 rounded-full border px-3.5 text-xs font-bold transition-colors cursor-pointer disabled:opacity-50 ${
                confirmDelete
                  ? 'border-rose-500 bg-rose-500 text-white'
                  : 'border-rose-500/35 bg-rose-500/10 text-rose-300 hover:bg-rose-500/20'
              }`}
            >
              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{confirmDelete ? 'Confirm Delete' : 'Delete Track'}</span>
            </button>

            <button
              type="button"
              disabled={saving}
              onClick={() => void handleSave()}
              className="inline-flex min-h-[42px] items-center gap-1.5 rounded-full bg-amber-gold px-5 text-xs font-extrabold text-obsidian-950 hover:bg-amber-soft cursor-pointer disabled:opacity-50"
            >
              <Check className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{saving ? 'Saving…' : 'Save Changes'}</span>
            </button>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
