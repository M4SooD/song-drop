import type { HydratedCatalog, Track } from '@shared/types';

export interface CatalogTrackOverride {
  playlists?: string[];
  genres?: string[];
  year?: number | string;
  hidden?: boolean;
}

/**
 * Merges live KV track_overrides (playlist moves, genre/year edits, deletions)
 * onto the hydrated catalog and recomputes room/genre/year counts.
 */
export function applyCatalogOverrides(
  catalog: HydratedCatalog,
  overrides: Record<string, CatalogTrackOverride> | null | undefined,
): HydratedCatalog {
  if (!overrides || Object.keys(overrides).length === 0) return catalog;

  const playlists: Record<string, number> = {};
  const genreCounts: Record<string, number> = {};
  const years: Record<string, number> = {};
  const nextTracks: Track[] = [];
  const remainingIds = new Set<string>();

  for (const t of catalog.tracks) {
    const ov = overrides[t.id] ?? overrides[String(t.message_id)];
    const merged: Track = ov
      ? {
          ...t,
          playlists: Array.isArray(ov.playlists) ? ov.playlists : t.playlists,
          genres: Array.isArray(ov.genres) ? ov.genres : t.genres,
          year: ov.year !== undefined ? ov.year : t.year,
          hidden: ov.hidden !== undefined ? Boolean(ov.hidden) : t.hidden,
        }
      : t;

    if (merged.hidden) continue;
    nextTracks.push(merged);
    remainingIds.add(merged.id);

    for (const pl of merged.playlists) {
      playlists[pl] = (playlists[pl] ?? 0) + 1;
    }
    for (const g of merged.genres) {
      genreCounts[g] = (genreCounts[g] ?? 0) + 1;
    }
    const yStr = String(merged.year ?? '').trim();
    if (/^\d{4}$/.test(yStr)) {
      years[yStr] = (years[yStr] ?? 0) + 1;
    }
  }

  const genres: HydratedCatalog['genres'] = {};
  for (const [g, count] of Object.entries(genreCounts)) {
    const prevInfo = catalog.genres[g];
    genres[g] = prevInfo ? { ...prevInfo, count } : { count };
  }

  return {
    ...catalog,
    tracks: nextTracks,
    daily_ids: catalog.daily_ids.filter((id) => remainingIds.has(id)),
    playlists,
    genres,
    years,
  };
}
