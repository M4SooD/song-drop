import type { HydratedCatalog, Track, VisualsCatalog } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';
import { registerBlindCatalogProvider } from '@/services/blindListenEngine';
import { fetchBootCatalog, fetchFullCatalog } from '@/services/catalogClient';
import type { CatalogTrackOverride } from '@/services/catalogOverrides';

export function useCatalog(): {
  catalog: HydratedCatalog | undefined;
  isLoading: boolean;
  isFullReady: boolean;
  isError: boolean;
} {
  const bootQuery = useQuery({
    queryKey: ['catalog', 'boot'],
    queryFn: fetchBootCatalog,
    staleTime: Number.POSITIVE_INFINITY,
  });

  const fullQuery = useQuery({
    queryKey: ['catalog', 'full'],
    queryFn: fetchFullCatalog,
    enabled: Boolean(bootQuery.data?.is_boot),
    staleTime: Number.POSITIVE_INFINITY,
  });

  const rawCatalog = fullQuery.data ?? bootQuery.data;
  const isFullReady = Boolean(rawCatalog && !rawCatalog.is_boot);

  const overridesQuery = useQuery<{
    overrides: Record<string, CatalogTrackOverride>;
    apply: (cat: HydratedCatalog, ov: Record<string, CatalogTrackOverride>) => HydratedCatalog;
  } | null>({
    queryKey: ['catalog', 'overrides'],
    queryFn: async () => {
      const res = await fetch('/api/new-tracks').catch(() => null);
      if (!res?.ok) return null;
      const data = (await res.json().catch(() => ({}))) as {
        overrides?: Record<string, CatalogTrackOverride>;
      };
      const overrides = data.overrides ?? {};
      if (!Object.keys(overrides).length) return null;
      const { applyCatalogOverrides } = await import('@/services/catalogOverrides');
      return { overrides, apply: applyCatalogOverrides };
    },
    enabled: isFullReady,
    staleTime: 60_000,
  });

  const catalog = useMemo(
    () =>
      rawCatalog && overridesQuery.data
        ? overridesQuery.data.apply(rawCatalog, overridesQuery.data.overrides)
        : rawCatalog,
    [rawCatalog, overridesQuery.data],
  );

  useEffect(() => {
    if (catalog?.tracks.length) {
      const tracks = catalog.tracks;
      registerBlindCatalogProvider(() => tracks);
    }
  }, [catalog]);

  return {
    catalog,
    isLoading: bootQuery.isLoading && !catalog,
    isFullReady,
    isError: Boolean(bootQuery.isError && !catalog),
  };
}

export function useVisuals(enabled: boolean) {
  return useQuery<VisualsCatalog>({
    queryKey: ['visuals', 'v6'],
    queryFn: async () => {
      const res = await fetch('/data/visuals.json?v=6');
      if (!res.ok) throw new Error('Failed to load visuals');
      return (await res.json()) as VisualsCatalog;
    },
    enabled,
    staleTime: 30 * 60_000,
  });
}

export interface ParsedLyricLine {
  time: number;
  text: string;
}

export interface LyricsResult {
  synced: ParsedLyricLine[];
  plain: string | null;
}

function parseLrc(lrc: string): ParsedLyricLine[] {
  const out: ParsedLyricLine[] = [];
  const tagRe = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;
  for (const line of lrc.split('\n')) {
    const matches = [...line.matchAll(tagRe)];
    if (!matches.length) continue;
    const text = line.replace(tagRe, '').trim();
    if (!text) continue;
    for (const match of matches) {
      const min = Number(match[1] ?? 0);
      const sec = Number(match[2] ?? 0);
      const msRaw = match[3] ?? '0';
      const ms = Number(msRaw.padEnd(3, '0').slice(0, 3));
      out.push({ time: min * 60 + sec + ms / 1000, text });
    }
  }
  return out.sort((a, b) => a.time - b.time);
}

export function useTrackLyrics(track: Track | null | undefined, enabled: boolean) {
  return useQuery<LyricsResult>({
    queryKey: ['lyrics', track?.id],
    queryFn: async () => {
      if (!track) return { synced: [], plain: null };
      const params = new URLSearchParams({
        artist: track.artist,
        title: track.title,
      });
      if (track.album) params.set('album', track.album);
      if (track.duration) params.set('duration', String(Math.round(track.duration)));
      const res = await fetch(`/api/lyrics?${params.toString()}`);
      if (!res.ok) return { synced: [], plain: null };
      const data = (await res.json()) as { syncedLyrics?: string; plainLyrics?: string };
      return {
        synced: data.syncedLyrics ? parseLrc(data.syncedLyrics) : [],
        plain: data.plainLyrics ?? null,
      };
    },
    enabled: Boolean(enabled && track),
    staleTime: 60 * 60_000,
  });
}
