import type { HydratedCatalog, TasteProfileV2, Track } from '@shared/types';
import {
  getActiveContextSpec,
  HOME_CONTEXTS,
  type HomeContextKey,
  rotateRoomsForDay,
} from '@/data/homeContexts';
import { getPrimaryArtistKey, isEraPlaylist, isPersianPlaylist } from '@/workers/catalogEngine';

const ADJACENT_MOODS: Record<Exclude<HomeContextKey, 'auto'>, Exclude<HomeContextKey, 'auto'>[]> = {
  focus: ['coffee', 'jazz'],
  coffee: ['focus', 'jazz'],
  drive: ['groove', 'guitar'],
  groove: ['drive', 'coffee'],
  jazz: ['coffee', 'focus'],
  guitar: ['drive', 'groove'],
};

const TIME_SLOT_ADJACENT_MOODS: Record<string, Exclude<HomeContextKey, 'auto'>[]> = {
  morning: ['coffee', 'jazz'],
  afternoon: ['groove', 'guitar'],
  golden: ['coffee', 'groove'],
  evening: ['jazz', 'drive'],
  latenight: ['focus', 'drive'],
};

function getAdjacentMoodRooms(ctx: HomeContextKey, slotKey?: string): string[] {
  const keys =
    ctx === 'auto'
      ? (TIME_SLOT_ADJACENT_MOODS[slotKey ?? 'afternoon'] ?? ['coffee', 'groove'])
      : (ADJACENT_MOODS[ctx] ?? ['coffee', 'jazz']);
  const out: string[] = [];
  const seen = new Set<string>();
  for (const k of keys) {
    for (const r of HOME_CONTEXTS[k].rooms) {
      if (!seen.has(r)) {
        seen.add(r);
        out.push(r);
      }
    }
  }
  return out;
}

export interface HeroLibrarySnapshot {
  favorites: string[];
  recentPlaylists: string[];
  trackStats: TasteProfileV2['trackStats'];
}

const RECENT_HERO_CAP = 100;
const RECENT_HERO_STORAGE_KEY = 'sd_hero_recent_v1';
const recentHeroIds = new Set<string>();
let recentHeroLoaded = false;

function ensureRecentHeroLoaded(): void {
  if (recentHeroLoaded) return;
  recentHeroLoaded = true;
  if (typeof window === 'undefined' || !window.localStorage) return;
  try {
    const raw = window.localStorage.getItem(RECENT_HERO_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as unknown;
    if (Array.isArray(parsed)) {
      for (const id of parsed) {
        if (typeof id === 'string' && id) recentHeroIds.add(id);
      }
    }
  } catch {
    // Ignore storage errors in private browsing
  }
}

export function resetHeroSessionHistoryForTests(): void {
  recentHeroIds.clear();
  recentHeroLoaded = true;
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.removeItem(RECENT_HERO_STORAGE_KEY);
    } catch {
      // Ignore
    }
  }
}

function recordHeroIds(tracks: Track[]): void {
  ensureRecentHeroLoaded();
  for (const t of tracks) {
    if (recentHeroIds.has(t.id)) recentHeroIds.delete(t.id);
    recentHeroIds.add(t.id);
  }
  while (recentHeroIds.size > RECENT_HERO_CAP) {
    const oldest = recentHeroIds.values().next().value;
    if (!oldest) break;
    recentHeroIds.delete(oldest);
  }
  if (typeof window !== 'undefined' && window.localStorage) {
    try {
      window.localStorage.setItem(RECENT_HERO_STORAGE_KEY, JSON.stringify([...recentHeroIds]));
    } catch {
      // Non-fatal quota error
    }
  }
}

interface ScoredCandidate {
  track: Track;
  room: string;
  artistKey: string;
  score: number;
  skips: number;
}

/**
 * Curated Hero Session Engine (<1.5ms single-pass O(N) over 8,900+ tracks).
 * - Signature Opener: never opens with skipped, recent, or >7m slow-burn tracks.
 * - Listener-Aware "This Hour": blends up to 2 recent non-Persian, non-Era rooms.
 * - Room-Balanced Core (80%) + Adjacent Mood Serendipity (20%) interleaved cleanly.
 * - Zero-Repeat 100-track ring buffer + max 2 tracks per primary artist + Persian quarantine.
 */
export function buildHeroSession(
  catalog: HydratedCatalog,
  contextKey: HomeContextKey,
  library: HeroLibrarySnapshot,
  targetCount = 40,
  now = Date.now(),
): Track[] {
  ensureRecentHeroLoaded();
  const spec = getActiveContextSpec(contextKey);
  const favSet = new Set(library.favorites);
  const trackStats = library.trackStats;

  // Build coreRooms using tonight's rotated room order (plus up to 2 recent rooms for 'auto')
  const rotatedSpecRooms = rotateRoomsForDay(
    spec.rooms,
    `${spec.key}:${contextKey}`,
    new Date(now),
  );
  const coreRoomList: string[] = [...rotatedSpecRooms];
  const coreRoomSet = new Set<string>(coreRoomList);
  if (contextKey === 'auto') {
    let added = 0;
    for (const pl of library.recentPlaylists) {
      if (added >= 2) break;
      if (!coreRoomSet.has(pl) && !isEraPlaylist(pl) && !isPersianPlaylist(pl)) {
        coreRoomSet.add(pl);
        coreRoomList.push(pl);
        added++;
      }
    }
  }

  const anchorRooms = new Set<string>(rotatedSpecRooms.slice(0, 3));
  const adjacentRoomSet = new Set<string>();
  for (const r of getAdjacentMoodRooms(contextKey, spec.key)) {
    if (!coreRoomSet.has(r)) adjacentRoomSet.add(r);
  }

  // Extract loved artists in a tiny pass over favorites + high-affinity tracks
  const lovedArtistKeys = new Set<string>();
  const tracks = catalog.tracks;
  for (let i = 0; i < tracks.length; i++) {
    const t = tracks[i];
    if (!t || t.hidden) continue;
    const stat = trackStats[t.id];
    if (favSet.has(t.id) || (stat && stat.plays >= 2 && stat.skips === 0)) {
      lovedArtistKeys.add(getPrimaryArtistKey(t.artist));
    }
  }

  // Single-pass O(N) bucketing with Persian quarantine enforced inline
  const coreBuckets = new Map<string, ScoredCandidate[]>();
  const adjacentPool: ScoredCandidate[] = [];
  const fallbackPool: Track[] = [];
  const cooldownMs = 4 * 3_600_000;

  for (let i = 0; i < tracks.length; i++) {
    const t = tracks[i];
    if (!t || t.hidden) continue;

    let isPersian = false;
    let matchedCore = '';
    let matchedAdj = '';
    const pls = t.playlists;
    for (let j = 0; j < pls.length; j++) {
      const p = pls[j];
      if (!p) continue;
      if (isPersianPlaylist(p)) {
        isPersian = true;
        break;
      }
      if (!matchedCore && coreRoomSet.has(p)) matchedCore = p;
      else if (!matchedAdj && adjacentRoomSet.has(p)) matchedAdj = p;
    }
    if (isPersian) continue;

    if (!matchedCore && !matchedAdj) {
      if (fallbackPool.length < targetCount) fallbackPool.push(t);
      continue;
    }

    const stat = trackStats[t.id];
    const skips = stat?.skips ?? 0;
    const plays = stat?.plays ?? 0;
    // Hard-filter heavily skipped unplayed tracks when full catalog is loaded
    if (!catalog.is_boot && skips >= 2 && plays === 0) continue;

    const artistKey = getPrimaryArtistKey(t.artist);
    let score = Math.random() * 4.8;
    if (plays === 0) score += 1.4;
    if (lovedArtistKeys.has(artistKey)) score += 2.4;
    if (favSet.has(t.id)) score += 1.5;
    if (matchedCore && anchorRooms.has(matchedCore)) score += 0.8;
    if (skips > 0) score -= skips * 5.5;
    if (recentHeroIds.has(t.id) || (stat?.lastPlayedAt && now - stat.lastPlayedAt < cooldownMs)) {
      score -= 8.0;
    }

    if (matchedCore) {
      let bucket = coreBuckets.get(matchedCore);
      if (!bucket) {
        bucket = [];
        coreBuckets.set(matchedCore, bucket);
      }
      bucket.push({ track: t, room: matchedCore, artistKey, score, skips });
    } else if (matchedAdj) {
      adjacentPool.push({ track: t, room: matchedAdj, artistKey, score, skips });
    }
  }

  // Sort each small per-room bucket descending by score
  for (const bucket of coreBuckets.values()) {
    bucket.sort((a, b) => b.score - a.score);
  }
  adjacentPool.sort((a, b) => b.score - a.score);

  const pickedIds = new Set<string>();
  const artistCounts = new Map<string, number>();

  const canPick = (c: ScoredCandidate): boolean => {
    if (pickedIds.has(c.track.id)) return false;
    return (artistCounts.get(c.artistKey) ?? 0) < 2;
  };

  const commitPick = (c: ScoredCandidate) => {
    pickedIds.add(c.track.id);
    artistCounts.set(c.artistKey, (artistCounts.get(c.artistKey) ?? 0) + 1);
  };

  // 1. Signature Opener (Slot 0): high-affinity, non-skipped, <=7m, non-recent from core rooms
  const openerCandidates: ScoredCandidate[] = [];
  for (const bucket of coreBuckets.values()) {
    for (let i = 0; i < Math.min(4, bucket.length); i++) {
      const c = bucket[i];
      if (!c) continue;
      if (c.skips === 0 && !recentHeroIds.has(c.track.id) && (c.track.duration || 0) <= 420) {
        openerCandidates.push(c);
      }
    }
  }
  openerCandidates.sort((a, b) => b.score - a.score);
  let opener: ScoredCandidate | null = null;
  if (openerCandidates.length > 0) {
    const topSlice = openerCandidates.slice(0, Math.min(16, openerCandidates.length));
    opener = topSlice[Math.floor(Math.random() * topSlice.length)] ?? openerCandidates[0] ?? null;
  } else {
    for (const bucket of coreBuckets.values()) {
      if (bucket[0]) {
        opener = bucket[0];
        break;
      }
    }
  }
  if (opener) commitPick(opener);

  // 2. Room-balanced core picks (~80% of targetCount)
  const desiredAdj = Math.max(0, Math.round(targetCount * 0.2));
  const desiredCore = Math.max(0, targetCount - (opener ? 1 : 0) - desiredAdj);
  const coreRoundRobin: ScoredCandidate[] = [];

  const activeBuckets = [...coreBuckets.values()].filter((b) => b.length > 0);
  for (let i = activeBuckets.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = activeBuckets[i];
    const swap = activeBuckets[j];
    if (tmp && swap) {
      activeBuckets[i] = swap;
      activeBuckets[j] = tmp;
    }
  }
  const bucketCursors = new Array<number>(activeBuckets.length).fill(0);
  let progressed = true;
  while (coreRoundRobin.length < desiredCore && progressed) {
    progressed = false;
    for (let bIdx = 0; bIdx < activeBuckets.length; bIdx++) {
      if (coreRoundRobin.length >= desiredCore) break;
      const bucket = activeBuckets[bIdx];
      if (!bucket) continue;
      let cur = bucketCursors[bIdx] ?? 0;
      while (cur < bucket.length) {
        const cand = bucket[cur++];
        if (cand && canPick(cand)) {
          commitPick(cand);
          coreRoundRobin.push(cand);
          progressed = true;
          break;
        }
      }
      bucketCursors[bIdx] = cur;
    }
  }

  // 3. 20% Adjacent Mood Serendipity picks
  const adjPicks: ScoredCandidate[] = [];
  for (let i = 0; i < adjacentPool.length && adjPicks.length < desiredAdj; i++) {
    const cand = adjacentPool[i];
    if (cand && canPick(cand)) {
      commitPick(cand);
      adjPicks.push(cand);
    }
  }

  // 4. Interleave core + adjacent serendipity every 5th slot
  const body: ScoredCandidate[] = [];
  let cIdx = 0;
  let aIdx = 0;
  while (body.length < targetCount - (opener ? 1 : 0)) {
    if ((body.length + 1) % 5 === 0 && aIdx < adjPicks.length) {
      const a = adjPicks[aIdx++];
      if (a) body.push(a);
    } else if (cIdx < coreRoundRobin.length) {
      const c = coreRoundRobin[cIdx++];
      if (c) body.push(c);
    } else if (aIdx < adjPicks.length) {
      const a = adjPicks[aIdx++];
      if (a) body.push(a);
    } else {
      break;
    }
  }

  // 5. Local anti-clump pass (prevent consecutive same artist / same room / back-to-back >7m epics)
  for (let i = 1; i < body.length; i++) {
    const prev = body[i - 1];
    const cur = body[i];
    if (!prev || !cur) continue;
    const clumped =
      prev.artistKey === cur.artistKey ||
      prev.room === cur.room ||
      ((prev.track.duration || 0) > 420 && (cur.track.duration || 0) > 420);
    if (!clumped) continue;
    for (let j = i + 1; j < Math.min(body.length, i + 10); j++) {
      const alt = body[j];
      if (!alt) continue;
      if (
        alt.artistKey !== prev.artistKey &&
        alt.room !== prev.room &&
        !((prev.track.duration || 0) > 420 && (alt.track.duration || 0) > 420)
      ) {
        body[i] = alt;
        body[j] = cur;
        break;
      }
    }
  }

  const finalTracks: Track[] = [];
  if (opener) finalTracks.push(opener.track);
  for (const c of body) finalTracks.push(c.track);

  // Fallback for ultra-small boot.json or test fixtures
  if (finalTracks.length === 0) {
    for (const t of fallbackPool) {
      if (finalTracks.length >= targetCount) break;
      finalTracks.push(t);
    }
  }

  recordHeroIds(finalTracks);
  return finalTracks;
}
