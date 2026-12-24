import { useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router';
import { useCatalog } from '@/hooks/useCatalog';
import { getTelegramWebApp } from '@/services/telegram';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';

/**
 * Handles shared OpenGraph drop links (/?track=<id>) and Telegram Mini App
 * start_param deep links once the catalog hydrates.
 */
export function useDeepLinkTrack(): void {
  const [searchParams, setSearchParams] = useSearchParams();
  const { catalog, isFullReady } = useCatalog();
  const playTracks = usePlayerStore((s) => s.playTracks);
  const openFullscreen = useUiStore((s) => s.openFullscreen);
  const handledRef = useRef<string | null>(null);

  useEffect(() => {
    if (!catalog) return;
    const paramTrack =
      searchParams.get('track') || getTelegramWebApp()?.initDataUnsafe?.start_param || null;
    if (!paramTrack || handledRef.current === paramTrack) return;

    const cleanId = paramTrack.startsWith('track_') ? paramTrack : `track_${paramTrack}`;
    const found = catalog.tracks.find((t) => t.id === paramTrack || t.id === cleanId);
    if (!found) {
      if (isFullReady) {
        handledRef.current = paramTrack;
        useUiStore.getState().showToast('Track not found');
        if (searchParams.has('track')) {
          const next = new URLSearchParams(searchParams);
          next.delete('track');
          setSearchParams(next, { replace: true });
        }
      }
      return;
    }

    handledRef.current = paramTrack;
    playTracks([found], 0, { sourceLabel: 'Shared Drop' });
    openFullscreen();

    if (searchParams.has('track')) {
      const next = new URLSearchParams(searchParams);
      next.delete('track');
      setSearchParams(next, { replace: true });
    }
  }, [catalog, isFullReady, searchParams, setSearchParams, playTracks, openFullscreen]);
}
