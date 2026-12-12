import { useEffect } from 'react';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';

/**
 * Global keyboard shortcuts for desktop listeners:
 * - Space: Play / Pause (disabled when typing in inputs or when CinemaModal is open)
 * - ArrowRight / ArrowLeft: Seek +5s / -5s
 * - M: Mute / Unmute
 */
export function useGlobalShortcuts(): void {
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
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
      if (useUiStore.getState().cinema.open) return;

      const player = usePlayerStore.getState();
      if (!player.queue.length) return;

      if (e.code === 'Space') {
        e.preventDefault();
        void player.togglePlay();
      } else if (e.key === 'ArrowRight') {
        e.preventDefault();
        player.seek(Math.min(player.duration || 0, player.currentTime + 5));
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        player.seek(Math.max(0, player.currentTime - 5));
      } else if (e.key === 'm' || e.key === 'M') {
        e.preventDefault();
        player.setVolume(player.volume > 0 ? 0 : 1);
      }
    };

    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);
}
