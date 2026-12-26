import type { HydratedCatalog } from '@shared/types';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo } from 'react';
import { registerBlindCatalogProvider } from '@/services/blindPivotRegistry';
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
