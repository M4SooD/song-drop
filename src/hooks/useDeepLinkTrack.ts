import type { Track } from '@shared/types';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { useSearchParams } from 'react-router';
import { useCatalog } from '@/hooks/useCatalog';
import { getTelegramWebApp } from '@/services/telegram';
import { useUiStore } from '@/stores/uiStore';

export interface SealedDropState {
  track: Track;
  from?: string;
  note?: string;
}

let currentSealedDrop: SealedDropState | null = null;
const sealedDropListeners = new Set<() => void>();

function emitSealedDrop(): void {
  for (const listener of sealedDropListeners) listener();
}

export function setSealedDrop(drop: SealedDropState | null): void {
  currentSealedDrop = drop;
  emitSealedDrop();
}

export function clearSealedDrop(): void {
  if (!currentSealedDrop) return;
  currentSealedDrop = null;
  emitSealedDrop();
}

function subscribeSealedDrop(listener: () => void): () => void {
  sealedDropListeners.add(listener);
  return () => {
    sealedDropListeners.delete(listener);
  };
}

function getSealedDropSnapshot(): SealedDropState | null {
  return currentSealedDrop;
}

export function useSealedDrop(): SealedDropState | null {
  return useSyncExternalStore(subscribeSealedDrop, getSealedDropSnapshot, () => null);
}

/**
 * Handles shared OpenGraph drop links (/?track=<id>&n=<note>&from=<sender>) and
 * Telegram Mini App start_param deep links once the catalog hydrates, opening
 * the Sealed Pressing Envelope so playback begins cleanly inside a user gesture.
 */
export function useDeepLinkTrack(): void {
  const [searchParams, setSearchParams] = useSearchParams();
  const { catalog, isFullReady } = useCatalog();
  const handledRef = useRef<string | null>(null);

  useEffect(() => {
    if (!catalog) return;
    const paramTrack =
      searchParams.get('track') || getTelegramWebApp()?.initDataUnsafe?.start_param || null;
    if (!paramTrack || handledRef.current === paramTrack) return;

    const cleanId = paramTrack.startsWith('track_') ? paramTrack : `track_${paramTrack}`;
    const found = catalog.tracks.find((t) => t.id === paramTrack || t.id === cleanId);

    const clearDeepLinkParams = () => {
      if (searchParams.has('track') || searchParams.has('n') || searchParams.has('from')) {
        const next = new URLSearchParams(searchParams);
        next.delete('track');
        next.delete('n');
        next.delete('from');
        setSearchParams(next, { replace: true });
      }
    };

    if (!found) {
      if (isFullReady) {
        handledRef.current = paramTrack;
        useUiStore.getState().showToast('Track not found');
        clearDeepLinkParams();
      }
      return;
    }

    handledRef.current = paramTrack;
    const note = (searchParams.get('n') || '').trim().slice(0, 140) || undefined;
    const from = (searchParams.get('from') || '').trim().slice(0, 40) || undefined;
    setSealedDrop({ track: found, from, note });
    clearDeepLinkParams();
  }, [catalog, isFullReady, searchParams, setSearchParams]);
}
