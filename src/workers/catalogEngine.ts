import type { ArtistSummary, CompactCatalogV3, HydratedCatalog, Track } from '@shared/types';

const DZ1 = 'https://cdn-images.dzcdn.net/images/cover/';
const DZ2 = 'https://e-cdns-images.dzcdn.net/images/cover/';

const PERSIAN_PLAYLIST_NAMES = new Set([
  'Persian Classics',
  'Persian Indie & Alt',
  'Persian Rap',
  'Made in Iran',
]);

const ERA_REGEX = /^(20\d{2}|2000s|90s|Classics)(\s+Highlights?)?$|^80s\s*&\s*Earlier$/i;

function unpackCoverUrl(raw: string): string {
  if (!raw) return '';
  if (raw.startsWith('dz:')) return DZ1 + raw.slice(3);
  if (raw.startsWith('ez:')) return DZ2 + raw.slice(3);
  return raw;
}

export function formatDuration(seconds: number): string {
  const n = Math.max(0, Math.floor(Number(seconds) || 0));
  return `${Math.floor(n / 60)}:${String(n % 60).padStart(2, '0')}`;
}

export function isPersianPlaylist(name: string): boolean {
  return name.startsWith('Persian ') || PERSIAN_PLAYLIST_NAMES.has(name);
}

export function isPersianTrack(track: Track): boolean {
  return track.playlists.some(isPersianPlaylist);
}

export function isEraPlaylist(name: string): boolean {
  return ERA_REGEX.test(name);
}

export function isGlobalTrack(track: Track): boolean {
  return !track.hidden && !isPersianTrack(track);
}

const COMMA_ARTIST_EXCEPTIONS = [
  'Tyler, The Creator',
  'Black Country, New Road',
  'Earth, Wind & Fire',
  'Peter, Paul and Mary',
  'The Good, The Bad & The Queen',
  'Crosby, Stills, Nash & Young',
  'Crosby, Stills & Nash',
  'Emerson, Lake & Palmer',
  'Blood, Sweat & Tears',
];

const COMMA_ARTIST_REGEXES = COMMA_ARTIST_EXCEPTIONS.map((name, i) => ({
  token: `__CMA_${i}__`,
  name,
  re: new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'gi'),
}));

export function splitTrackArtists(artist: string): string[] {
  const raw = (artist || '').trim();
  if (!raw) return [];

  // When semicolon-delimited collaborations are present, split ONLY on `;` so comma-in-name artists stay intact
  if (raw.includes(';')) {
    const parts = raw
      .split(';')
      .map((p) => p.trim())
      .filter(Boolean);
    return [...new Set(parts)];
  }

  let masked = raw;
  const restored = new Map<string, string>();
  for (const entry of COMMA_ARTIST_REGEXES) {
    if (entry.re.test(masked)) {
      entry.re.lastIndex = 0;
      masked = masked.replace(entry.re, (match) => {
        restored.set(entry.token, match);
        return entry.token;
      });
    }
  }

  const parts = masked
    .split(',')
    .map((p) => {
      const trimmed = p.trim();
      return restored.get(trimmed) ?? trimmed;
    })
    .filter(Boolean);
  return [...new Set(parts)];
}

export function formatArtistList(artist: string): string {
  return splitTrackArtists(artist).join(', ');
}

export function getPrimaryArtistKey(artist: string): string {
  const first = splitTrackArtists(artist)[0] ?? '';
  return (
    first
      .split(/\s+(?:feat\.?|ft\.?|featuring|with)\s+/i)[0]
      ?.trim()
      .toLowerCase() ?? ''
  );
}

export function hydrateCompactCatalog(raw: CompactCatalogV3): HydratedCatalog {
  const pNames = raw.pl_names ?? [];
  const gNames = raw.g_names ?? [];

  const tracks: Track[] = (raw.t_rows ?? []).map((r) => {
    const mid = r[1];
    const dur = r[6] || 0;
    let ps: Record<string, string> | undefined;
    if (r[10] && typeof r[10] === 'object') {
      ps = {};
      for (const [k, v] of Object.entries(r[10])) {
        const pName = pNames[Number(k)];
        if (pName) ps[pName] = v;
      }
    }
    return {
      id: r[0] || `track_${mid}`,
      message_id: mid,
      title: r[2] || '',
      artist: r[3] || '',
      album: r[4] || '',
      year: r[5] ?? '',
      duration: dur,
      duration_formatted: formatDuration(dur),
      cover_url: unpackCoverUrl(r[7] || ''),
      playlists: (r[8] ?? []).map((i) => pNames[i]).filter((v): v is string => Boolean(v)),
      genres: (r[9] ?? []).map((i) => gNames[i]).filter((v): v is string => Boolean(v)),
      playlist_subfilters: ps,
      sub_filter: r[11] || '',
      hidden: Boolean(r[12]),
    };
  });

  const all_artists: ArtistSummary[] = (raw.a_rows ?? []).map((a) => ({
    name: a[0],
    count: a[1],
    img: unpackCoverUrl(a[2] || ''),
  }));

  const playlists: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw.playlists ?? {})) {
    playlists[k] =
      typeof v === 'number'
        ? v
        : typeof v === 'object' && v !== null && 'count' in v
          ? Number((v as { count?: unknown }).count) || 0
          : Number(v) || 0;
  }

  return {
    v: 3,
    is_boot: raw.is_boot,
    tracks,
    all_artists,
    daily_ids: raw.daily_ids ?? [],
    playlists,
    genres: raw.genres ?? {},
    years: raw.years ?? {},
    playlist_config: raw.playlist_config ?? {},
    collections: raw.collections ?? {},
  };
}

/**
 * Jittered Balanced Artist-Spread Shuffle (Spotify-style):
 * Groups tracks by primary artist, Fisher-Yates shuffles each artist bucket,
 * assigns evenly-spaced jittered slots in [0, 1) with a random per-artist phase,
 * sorts by slot, and runs an adjacent collision pass (also avoiding
 * `avoidFirstArtistKey` at index 0 when alternatives exist).
 */
export function artistSpacedShuffle(tracks: Track[], avoidFirstArtistKey?: string): Track[] {
  if (tracks.length <= 1) return [...tracks];

  const buckets = new Map<string, Track[]>();
  for (const t of tracks) {
    const key = getPrimaryArtistKey(t.artist);
    let list = buckets.get(key);
    if (!list) {
      list = [];
      buckets.set(key, list);
    }
    list.push(t);
  }

  const slotted: Array<{ track: Track; pos: number }> = [];
  for (const group of buckets.values()) {
    // Fisher-Yates inside each artist's bucket
    for (let i = group.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      const tmp = group[i];
      const swap = group[j];
      if (tmp && swap) {
        group[i] = swap;
        group[j] = tmp;
      }
    }
    const k = group.length;
    if (k === 1 && group[0]) {
      slotted.push({ track: group[0], pos: Math.random() });
      continue;
    }
    const phase = Math.random() / k;
    for (let idx = 0; idx < k; idx++) {
      const item = group[idx];
      if (!item) continue;
      const jitter = 0.15 + Math.random() * 0.7;
      const pos = ((idx + jitter) / k + phase) % 1;
      slotted.push({ track: item, pos });
    }
  }

  slotted.sort((a, b) => a.pos - b.pos);
  const arr = slotted.map((s) => s.track);

  // Avoid matching the currently playing track's artist at index 0
  if (avoidFirstArtistKey && arr[0] && getPrimaryArtistKey(arr[0].artist) === avoidFirstArtistKey) {
    for (let k = 1; k < arr.length; k++) {
      const cand = arr[k];
      if (cand && getPrimaryArtistKey(cand.artist) !== avoidFirstArtistKey) {
        const first = arr[0];
        arr[0] = cand;
        arr[k] = first;
        break;
      }
    }
  }

  // Adjacent anti-clumping pass across the full queue (including the tail element)
  for (let i = 1; i < arr.length; i++) {
    const prev = arr[i - 1];
    const cur = arr[i];
    if (!prev || !cur) continue;
    const prevKey = getPrimaryArtistKey(prev.artist);
    const curKey = getPrimaryArtistKey(cur.artist);
    if (prevKey !== curKey) continue;

    let swapped = false;
    for (let k = i + 1; k < arr.length; k++) {
      const cand = arr[k];
      if (!cand) continue;
      const candKey = getPrimaryArtistKey(cand.artist);
      if (candKey === prevKey) continue;
      const leftOk = k - 1 === i || getPrimaryArtistKey(arr[k - 1]?.artist ?? '') !== curKey;
      const rightOk =
        k + 1 >= arr.length || getPrimaryArtistKey(arr[k + 1]?.artist ?? '') !== curKey;
      if (leftOk && rightOk) {
        arr[i] = cand;
        arr[k] = cur;
        swapped = true;
        break;
      }
    }
    if (!swapped) {
      // Fallback: swap with any safe earlier slot (index >= 1) that won't create a new clump
      for (let k = 1; k < i - 1; k++) {
        const cand = arr[k];
        if (!cand) continue;
        const candKey = getPrimaryArtistKey(cand.artist);
        if (candKey === prevKey) continue;
        const nextOk =
          i + 1 >= arr.length || candKey !== getPrimaryArtistKey(arr[i + 1]?.artist ?? '');
        const leftOk = getPrimaryArtistKey(arr[k - 1]?.artist ?? '') !== curKey;
        const rightOk = getPrimaryArtistKey(arr[k + 1]?.artist ?? '') !== curKey;
        if (nextOk && leftOk && rightOk) {
          arr[i] = cand;
          arr[k] = cur;
          break;
        }
      }
    }
  }
  return arr;
}

const STRUCTURAL_ROOMS = new Set([
  'Grand Odysseys',
  'Sonic Epics (7+ Min)',
  'One-Take & Studio Sessions',
  'Reimagined',
  'Cover Versions',
  'Duets & Broken Hearts',
  'Soundtracks',
  'Cinema & Scores',
]);

const genreDfCache = new WeakMap<Track[], Map<string, number>>();

function getGenreDf(allTracks: Track[]): Map<string, number> {
  const cached = genreDfCache.get(allTracks);
  if (cached) return cached;
  const df = new Map<string, number>();
  for (const t of allTracks) {
    if (t.hidden) continue;
    for (const g of t.genres) {
      df.set(g, (df.get(g) ?? 0) + 1);
    }
  }
  genreDfCache.set(allTracks, df);
  return df;
}

/**
 * Echoes 3.2 — IDF Genre-first + Mood-Room + Sub-filter + Era-proximity Sonic Graph.
 * Down-weights structural/format rooms (e.g. Grand Odysseys, Cinema & Scores) so a 7-min
 * dance-punk track never matches metal or psytrance purely for being >7 minutes long.
 */
export function computeEchoesTracks(
  seed: Track,
  allTracks: Track[],
  trackStats: Record<string, { plays: number; skips: number }> = {},
  limit = 20,
): Track[] {
  const seedIsPersian = !isGlobalTrack(seed);
  const seedRooms = new Set(seed.playlists.filter((p) => !isEraPlaylist(p)));
  const seedGenres = new Set(seed.genres);
  const seedSubfilters = seed.playlist_subfilters ?? {};
  const seedYear = Number(seed.year) || 0;
  const seedArtist = getPrimaryArtistKey(seed.artist);
  const genreDf = getGenreDf(allTracks);
  const totalN = Math.max(1, allTracks.length);

  const scored: Array<{ track: Track; score: number }> = [];
  for (const t of allTracks) {
    if (t.hidden || t.id === seed.id) continue;
    const isPersian = !isGlobalTrack(t);
    if (isPersian !== seedIsPersian) continue;

    let genreMatches = 0;
    let genreScore = 0;
    for (const g of t.genres) {
      if (seedGenres.has(g)) {
        genreMatches++;
        const df = genreDf.get(g) ?? 1;
        genreScore += 1 + Math.log(totalN / (1 + df));
      }
    }

    let moodRoomScore = 0;
    let structuralMatch = false;
    const tSubfilters = t.playlist_subfilters ?? {};
    for (const p of t.playlists) {
      if (isEraPlaylist(p) || !seedRooms.has(p)) continue;
      if (STRUCTURAL_ROOMS.has(p)) {
        structuralMatch = true;
        moodRoomScore += 0.5;
      } else {
        moodRoomScore += 3.5;
        if (seedSubfilters[p] && tSubfilters[p] && seedSubfilters[p] === tSubfilters[p]) {
          moodRoomScore += 4.5;
        }
      }
    }

    // Require at least 1 shared genre OR 1 shared mood room (never match solely on structural room)
    if (genreMatches === 0 && moodRoomScore < 3.5) continue;

    let score = genreScore + moodRoomScore;
    if (structuralMatch && genreMatches > 0) score += 1;

    const tYear = Number(t.year) || 0;
    if (seedYear > 0 && tYear > 0 && Math.abs(seedYear - tYear) <= 5) {
      score += 1.5;
    }

    const stat = trackStats[t.id];
    if (stat?.skips) score -= stat.skips * 3;
    if (!stat || stat.plays === 0) score += 1.2;

    if (score > 0) scored.push({ track: t, score });
  }

  scored.sort((a, b) => b.score - a.score);

  // Deduplicate by primary artist; keep seed's own artist out of top 5 slots
  const picked: Track[] = [];
  const seenArtists = new Set<string>();
  const deferredSeedArtist: Track[] = [];
  for (const { track: t } of scored) {
    const aKey = getPrimaryArtistKey(t.artist);
    if (aKey && seenArtists.has(aKey)) continue;
    if (aKey && aKey === seedArtist && picked.length < 5) {
      if (deferredSeedArtist.length === 0) deferredSeedArtist.push(t);
      continue;
    }
    if (aKey) seenArtists.add(aKey);
    picked.push(t);
    if (picked.length >= limit) break;
  }
  for (const t of deferredSeedArtist) {
    if (picked.length >= limit) break;
    const aKey = getPrimaryArtistKey(t.artist);
    if (aKey && seenArtists.has(aKey)) continue;
    if (aKey) seenArtists.add(aKey);
    picked.push(t);
  }
  // Banded shuffle: preserve top-5 sonic fidelity (and seed-artist exclusion) while keeping spins fresh
  return [
    ...artistSpacedShuffle(picked.slice(0, 5)),
    ...artistSpacedShuffle(picked.slice(5, 12)),
    ...artistSpacedShuffle(picked.slice(12)),
  ];
}

/**
 * Partial Fisher-Yates O(k) random sampling + artist-spaced anti-clumping pass.
 */
export function sampleRandomTracks(pool: Track[], count: number): Track[] {
  if (pool.length <= count) return artistSpacedShuffle(pool);
  const copy = [...pool];
  const n = copy.length;
  const limit = Math.min(count, n);
  for (let i = 0; i < limit; i++) {
    const j = i + Math.floor(Math.random() * (n - i));
    const tmp = copy[i];
    const swap = copy[j];
    if (tmp && swap) {
      copy[i] = swap;
      copy[j] = tmp;
    }
  }
  return artistSpacedShuffle(copy.slice(0, limit));
}

/**
 * Deterministic 1-track-per-day selection matching boot.json & full catalog.json.
 */
export function selectDailyPressing(
  tracks: Track[],
  dailyIds: string[],
  date = new Date(),
): { track: Track; issue: number } | null {
  const start = Date.UTC(date.getUTCFullYear(), 0, 0);
  const doy = Math.floor(
    (Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()) - start) / 86_400_000,
  );
  if (dailyIds.length > 0) {
    const targetId = dailyIds[doy % dailyIds.length];
    const found = tracks.find((t) => t.id === targetId && !t.hidden);
    if (found) return { track: found, issue: doy };
  }
  const globalPool = tracks.filter(isGlobalTrack);
  if (!globalPool.length) return null;
  const pick = globalPool[doy % globalPool.length];
  return pick ? { track: pick, issue: doy } : null;
}

export function foldSearchText(input: string): string {
  return (input || '')
    .toLowerCase()
    .replace(/[\u06F0-\u06F9]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[\u0660-\u0669]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[\u04E7\u043E]/g, 'o')
    .normalize('NFD')
    .replace(/[\u0300-\u036f\u064B-\u065F\u0670]/g, '')
    .replace(/[\u064A\u06CC\u0626]/g, '\u06CC')
    .replace(/[\u0643\u06A9]/g, '\u06A9')
    .replace(/[\u0623\u0625\u0622]/g, '\u0627')
    .replace(/[\u0629\u06C0]/g, '\u0647')
    .replace(/\u0624/g, '\u0648')
    .replace(/\u200c/g, ' ')
    .replace(/['\u2018\u2019`]/g, '')
    .replace(/\br\s*&\s*b\b/g, 'rnb')
    .replace(/&/g, ' and ')
    .replace(
      /(^|\s)([a-z](?:\.[a-z])+\.?)(?=\s|$)/g,
      (_, sp: string, acro: string) => sp + acro.replace(/\./g, ''),
    )
    .replace(/\s+/g, ' ')
    .trim();
}
