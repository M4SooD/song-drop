import { useEffect } from 'react';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';

/**
 * Global keyboard shortcuts for desktop listeners:
 * - Space: Play / Pause (disabled when typing in inputs or when CinemaModal is open)
 * - ArrowRight / ArrowLeft: Seek +5s / -5s
 * - M: Mute / Unmute
 */
export function registerGlobalShortcuts(): () => void {
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const target = e.target as HTMLElement | null;
    if (
      target &&
      (target.tagName === 'INPUT' ||
        target.tagName === 'TEXTAREA' ||
        target.tagName === 'SELECT' ||
        target.isContentEditable)
    ) {
      return;
    }
    const ui = useUiStore.getState();
    if (ui.cinema.open || ui.profileSheetOpen || ui.addToPlaylistTrack || ui.fullscreenOpen) {
      return;
    }

    const player = usePlayerStore.getState();
    if (!player.queue.length) return;

    const onInteractive = Boolean(
      target?.closest('button, a, [role="button"], [role="slider"], [role="tab"]'),
    );

    if (e.code === 'Space' && !onInteractive) {
      e.preventDefault();
      void player.togglePlay();
    } else if (e.key === 'ArrowRight' && !e.shiftKey && !onInteractive) {
      e.preventDefault();
      if (player.duration > 0) {
        player.seek(Math.min(player.duration, player.currentTime + 5));
      }
    } else if (e.key === 'ArrowLeft' && !e.shiftKey && !onInteractive) {
      e.preventDefault();
      player.seek(Math.max(0, player.currentTime - 5));
    } else if ((e.key === 'm' || e.key === 'M') && !onInteractive) {
      e.preventDefault();
      player.setVolume(player.volume > 0 ? 0 : 1);
    }
  };

  window.addEventListener('keydown', onKeyDown);
  return () => window.removeEventListener('keydown', onKeyDown);
}

export function useGlobalShortcuts(): void {
  useEffect(() => registerGlobalShortcuts(), []);
}
