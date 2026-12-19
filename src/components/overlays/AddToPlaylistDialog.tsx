import * as Dialog from '@radix-ui/react-dialog';
import { ListStart, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { triggerHaptic } from '@/services/telegram';
import { useLibraryStore } from '@/stores/libraryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';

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
  const playNext = usePlayerStore((s) => s.playNext);

  const [newName, setNewName] = useState('');

  if (!track) return null;

  return (
    <Dialog.Root
      open={Boolean(track)}
      onOpenChange={(open) => {
        if (!open) closeAddToPlaylist();
      }}
    >
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-sm" />
        <Dialog.Content className="fixed left-1/2 top-1/2 z-[110] w-[92vw] max-w-sm -translate-x-1/2 -translate-y-1/2 rounded-3xl border border-white/12 bg-obsidian-900 p-5 text-ivory-bright shadow-2xl space-y-4">
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <Dialog.Title className="text-sm font-extrabold text-white">
                Add to Playlist
              </Dialog.Title>
              <p className="text-[11px] text-slate-400 truncate mt-0.5">
                {track.title} · {track.artist}
              </p>
            </div>
            <Dialog.Close
              aria-label="Close dialog"
              className="text-slate-400 hover:text-white cursor-pointer flex-shrink-0"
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
            className="flex w-full min-h-[42px] items-center justify-between rounded-2xl border border-amber-gold/30 bg-amber-gold/10 px-3.5 py-2.5 text-left text-xs font-extrabold text-amber-gold hover:bg-amber-gold/18 transition-colors cursor-pointer"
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
              const clean = newName.trim();
              if (!clean) return;
              const created = createPersonalPlaylist(clean);
              addTrackToPersonalPlaylist(created.id, track.id);
              setNewName('');
              closeAddToPlaylist();
              showToast(`Added to "${created.name}"`);
            }}
            className="flex gap-2"
          >
            <input
              type="text"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="New playlist name…"
              className="flex-1 rounded-xl border border-white/12 bg-white/5 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-amber-gold/50 focus:outline-none"
            />
            <button
              type="submit"
              className="inline-flex items-center gap-1 rounded-xl bg-matte-ivory px-3 py-2 text-xs font-extrabold text-obsidian-950 hover:bg-white cursor-pointer"
            >
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Create</span>
            </button>
          </form>

          {personalPlaylists.length > 0 && (
            <div className="max-h-48 overflow-y-auto overscroll-contain [-webkit-overflow-scrolling:touch] space-y-1.5">
              {personalPlaylists.map((pl) => {
                const alreadyIn = pl.trackIds.includes(track.id);
                return (
                  <button
                    key={pl.id}
                    type="button"
                    onClick={() => {
                      addTrackToPersonalPlaylist(pl.id, track.id);
                      closeAddToPlaylist();
                      showToast(`Saved to "${pl.name}"`);
                    }}
                    className="flex w-full items-center justify-between rounded-xl border border-white/8 bg-white/[0.03] px-3 py-2.5 text-left text-xs font-bold text-white hover:border-amber-gold/40 hover:bg-white/[0.08] cursor-pointer"
                  >
                    <span className="truncate">{pl.name}</span>
                    <span className="text-[10px] text-slate-400">
                      {alreadyIn ? '✓ Added' : `${pl.trackIds.length} tracks`}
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
