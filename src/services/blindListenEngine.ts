import type { TasteProfileV2, Track } from '@shared/types';
import { getPrimaryRoom } from '@/data/homeContexts';
import {
  clearBlindCatalogProvider,
  getRegisteredBlindCatalog,
  registerBlindCatalogProvider,
  registerBlindPivotHandler,
} from '@/services/blindPivotRegistry';
import { computeEchoesTracks, isGlobalTrack, splitTrackArtists } from '@/workers/catalogEngine';

export { getRegisteredBlindCatalog, registerBlindCatalogProvider };

type TrackStatsMap = TasteProfileV2['trackStats'];

const recentBlindIds = new Set<string>();

export function markBlindTrackSeen(trackId: string): void {
  recentBlindIds.add(trackId);
  if (recentBlindIds.size > 40) {
    const first = recentBlindIds.values().next().value;
    if (first) recentBlindIds.delete(first);
  }
}

export function resetBlindSessionHistoryForTests(): void {
  recentBlindIds.clear();
  clearBlindCatalogProvider();
}

function primaryArtistLower(track: Track): string {
  return (splitTrackArtists(track.artist)[0] ?? track.artist).toLowerCase();
}

/**
 * Contrast Pivot: When a user skips a Blind Listen track BEFORE the 30s reveal,
 * pull a fresh mystery pressing from a DIFFERENT room, genre, artist, and era,
 * favoring unplayed tracks they haven't skipped.
 */
export function pickContrastBlindTrack(
  rejected: Track,
  allTracks: Track[],
  trackStats: TrackStatsMap = {},
  excludeIds: Set<string> = recentBlindIds,
): Track | null {
  const rejectedRoom = getPrimaryRoom(rejected);
  const rejectedGenres = new Set(rejected.genres.map((g) => g.toLowerCase()));
  const rejectedArtist = primaryArtistLower(rejected);
  const rejectedYear = Number(rejected.year) || 0;
  const rejectedDecade = rejectedYear ? Math.floor(rejectedYear / 10) : 0;

  const pool = allTracks.filter(
    (t) =>
      t.id !== rejected.id &&
      !excludeIds.has(t.id) &&
      isGlobalTrack(t) &&
      Boolean(getPrimaryRoom(t)),
  );
  const effectivePool =
    pool.length > 0
      ? pool
      : allTracks.filter(
          (t) => t.id !== rejected.id && isGlobalTrack(t) && Boolean(getPrimaryRoom(t)),
        );
  if (!effectivePool.length) return null;

  const scored: { track: Track; score: number }[] = [];
  for (const cand of effectivePool) {
    let score = Math.random() * 1.8;
    const candRoom = getPrimaryRoom(cand);
    if (candRoom && candRoom !== rejectedRoom) score += 4;
    else score -= 3;

    const hasGenreOverlap = cand.genres.some((g) => rejectedGenres.has(g.toLowerCase()));
    if (!hasGenreOverlap && cand.genres.length > 0) score += 3;
    else if (hasGenreOverlap) score -= 2.5;

    if (primaryArtistLower(cand) !== rejectedArtist) score += 2;
    else score -= 6;

    const candYear = Number(cand.year) || 0;
    if (rejectedDecade && candYear && Math.floor(candYear / 10) !== rejectedDecade) {
      score += 1.5;
    }

    const stat = trackStats[cand.id];
    if (!stat || stat.plays === 0) score += 2;
    if ((stat?.skips ?? 0) > 0) score -= 4;

    scored.push({ track: cand, score });
  }

  scored.sort((a, b) => b.score - a.score);
  const bestScore = scored[0]?.score ?? 0;
  const topSlice = scored.filter((s) => s.score >= bestScore - 3.5).slice(0, 8);
  return topSlice[Math.floor(Math.random() * topSlice.length)]?.track ?? scored[0]?.track ?? null;
}

/**
 * Matching Vibe Blind: When a user reveals & loves a Blind Listen track and taps
 * "Next Blind", draw a fresh unmarked pressing matching its Echoes mood & genre.
 */
export function pickMatchingBlindTrack(
  seed: Track,
  allTracks: Track[],
  trackStats: TrackStatsMap = {},
  excludeIds: Set<string> = recentBlindIds,
): Track | null {
  const echoes = computeEchoesTracks(seed, allTracks, trackStats, 18).filter(
    (t) => t.id !== seed.id && !excludeIds.has(t.id) && isGlobalTrack(t),
  );
  if (echoes.length > 0) {
    const topSlice = echoes.slice(0, Math.min(6, echoes.length));
    return topSlice[Math.floor(Math.random() * topSlice.length)] ?? echoes[0] ?? null;
  }
  return pickContrastBlindTrack(seed, allTracks, trackStats, excludeIds);
}

/**
 * Builds the Blind-to-Echoes Trail queue: starts with the masked blind pressing,
 * followed by a tailored Echoes 3.1 sequence so once the user reveals & enjoys it,
 * hitting Next (or letting it finish) flows naturally into matching discoveries.
 */
export function buildBlindQueue(
  seed: Track,
  allTracks: Track[],
  trackStats: TrackStatsMap = {},
): Track[] {
  const trail = computeEchoesTracks(seed, allTracks, trackStats, 14).filter(
    (t) => t.id !== seed.id,
  );
  return [seed, ...trail];
}

registerBlindPivotHandler((cur, trackStats) => {
  markBlindTrackSeen(cur.id);
  const allTracks = getRegisteredBlindCatalog();
  const nextBlind = pickContrastBlindTrack(cur, allTracks, trackStats);
  if (!nextBlind) return null;
  markBlindTrackSeen(nextBlind.id);
  return { nextBlind, queue: buildBlindQueue(nextBlind, allTracks, trackStats) };
});
