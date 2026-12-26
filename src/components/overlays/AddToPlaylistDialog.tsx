import * as Dialog from '@radix-ui/react-dialog';
import { Check, ListStart, Plus, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { triggerHaptic } from '@/services/telegram';
import { useLibraryStore } from '@/stores/libraryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';
import { formatArtistList } from '@/workers/catalogEngine';

/**
 * Global Add-to-Playlist Radix Dialog mounted at App root so `+` buttons work
 * identically from Home, Vault, DetailPages, Search, Library, and FullscreenPlayer.
 */
export function AddToPlaylistDialog() {
  const track = useUiStore((s) => s.addToPlaylistTrack);
  const closeAddToPlaylist = useUiStore((s) => s.closeAddToPlaylist);
  const showToast = useUiStore((s) => s.showToast);

  const personalPlaylists = useLibraryStore((s) => s.personalPlaylists);
  const createPersonalPlaylist = useLibraryStore((s) => s.createPersonalPlaylist);
  const addTrackToPersonalPlaylist = useLibraryStore((s) => s.addTrackToPersonalPlaylist);
  const removeTrackFromPersonalPlaylist = useLibraryStore((s) => s.removeTrackFromPersonalPlaylist);
  const playNext = usePlayerStore((s) => s.playNext);

  const [newName, setNewName] = useState('');

  useEffect(() => {
    if (!track) setNewName('');
  }, [track]);

  if (!track) return null;

  const trimmedNew = newName.trim();

  return (
    <Dialog.Root
      open={Boolean(track)}
      onOpenChange={(open) => {
        if (!open) {
          setNewName('');
          closeAddToPlaylist();
        }
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-sm" />
        <Dialog.Content className="modal-pop-spring fixed left-1/2 top-1/2 z-[110] w-[92vw] max-w-sm max-h-[85dvh] overflow-y-auto overscroll-contain -translate-x-1/2 -translate-y-1/2 rounded-3xl border border-white/12 bg-obsidian-900 p-5 text-ivory-bright shadow-2xl space-y-4">
          <div className="flex items-start justify-between gap-2">
            <div className="min-w-0">
              <Dialog.Title className="text-sm font-extrabold text-white">
                Add to Crate
              </Dialog.Title>
              <Dialog.Description className="text-[11px] text-slate-400 truncate mt-0.5">
                {track.title} · {formatArtistList(track.artist)}
              </Dialog.Description>
            </div>
            <Dialog.Close
              aria-label="Close dialog"
              className="inline-flex h-10 w-10 -mr-2 -mt-2 items-center justify-center rounded-full text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer flex-shrink-0"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </Dialog.Close>
          </div>

          <button
            type="button"
            onClick={() => {
              triggerHaptic('light');
              playNext(track);
              closeAddToPlaylist();
              showToast(`Up next: ${track.title}`);
            }}
            className="flex w-full min-h-11 items-center justify-between rounded-2xl border border-amber-gold/30 bg-amber-gold/10 px-3.5 py-2.5 text-left text-xs font-extrabold text-amber-gold hover:bg-amber-gold/18 transition-colors cursor-pointer"
          >
            <span className="inline-flex items-center gap-2">
              <ListStart className="h-4 w-4" aria-hidden="true" />
              <span>Play Next in Queue</span>
            </span>
            <span className="text-[10px] font-mono uppercase tracking-wider opacity-80">
              Up Next
            </span>
          </button>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              if (!trimmedNew) return;
              const created = createPersonalPlaylist(trimmedNew);
              addTrackToPersonalPlaylist(created.id, track.id);
              setNewName('');
              closeAddToPlaylist();
              showToast(`Added to "${created.name}"`);
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              dir="auto"
              maxLength={80}
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="New playlist name…"
              aria-label="New playlist name"
              className="flex-1 min-h-11 rounded-xl border border-white/12 bg-white/5 px-3 py-2 text-base sm:text-sm text-white placeholder:text-slate-500 focus:border-amber-gold/50 focus:outline-none"
            />
            <button
              type="submit"
              disabled={!trimmedNew}
              className="inline-flex min-h-11 items-center gap-1 rounded-xl bg-matte-ivory px-3.5 py-2 text-xs font-extrabold text-obsidian-950 hover:bg-white disabled:opacity-40 cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Create</span>
            </button>
          </form>

          {personalPlaylists.length > 0 && (
            <div className="max-h-52 overflow-y-auto overscroll-contain [-webkit-overflow-scrolling:touch] space-y-1.5">
              {personalPlaylists.map((pl) => {
                const alreadyIn = pl.trackIds.includes(track.id);
                return (
                  <button
                    key={pl.id}
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      if (alreadyIn) {
                        removeTrackFromPersonalPlaylist(pl.id, track.id);
                        showToast(`Removed from "${pl.name}"`);
                      } else {
                        addTrackToPersonalPlaylist(pl.id, track.id);
                        showToast(`Saved to "${pl.name}"`);
                      }
                    }}
                    className={`flex w-full min-h-11 items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-left text-xs font-bold transition-colors cursor-pointer ${
                      alreadyIn
                        ? 'border-amber-gold/35 bg-amber-gold/[0.09] text-amber-soft'
                        : 'border-white/8 bg-white/[0.03] text-white hover:border-amber-gold/40 hover:bg-white/[0.08]'
                    }`}
                  >
                    <span dir="auto" className="truncate min-w-0 flex-1">
                      {pl.name}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[10px] font-mono flex-shrink-0 whitespace-nowrap ml-2">
                      {alreadyIn ? (
                        <>
                          <Check className="h-3.5 w-3.5 text-amber-gold" aria-hidden="true" />
                          <span className="text-amber-gold">Saved</span>
                        </>
                      ) : (
                        <span className="text-slate-400">{pl.trackIds.length} drops</span>
                      )}
                    </span>
                  </button>
                );
              })}
            </div>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
