import type {
  ArtistSummary,
  CompactCatalogV3,
  HydratedCatalog,
  SearchResultBundle,
  Track,
} from '@shared/types';

const DZ1 = 'https://cdn-images.dzcdn.net/images/cover/';
const DZ2 = 'https://e-cdns-images.dzcdn.net/images/cover/';

export const PERSIAN_PLAYLIST_NAMES = new Set([
  'Persian Classics',
  'Persian Indie & Alt',
  'Persian Rap',
  'Made in Iran',
]);

const ERA_REGEX = /^(20\d{2}|2000s|90s|Classics)(\s+Highlights?)?$|^80s\s*&\s*Earlier$/i;

const PERSIAN_SEARCH_ALIASES: Record<string, string[]> = {
  شجریان: ['shajarian', 'mohammadreza shajarian', 'homayoun shajarian'],
  گوگوش: ['googoosh'],
  هایده: ['haydeh', 'hayedeh'],
  داریوش: ['dariush'],
  ابی: ['ebi'],
  قمیشی: ['siavash ghomayshi', 'ghomayshi'],
  چاوشی: ['mohsen chavoshi', 'chavoshi'],
  نامجو: ['mohsen namjoo', 'namjoo'],
  سورنا: ['ali sorena', 'sorena'],
  بهرام: ['bahram'],
  هیچکس: ['hichkas'],
  فدایی: ['fadaei'],
  پیشرو: ['reza pishro', 'pishro'],
  یاس: ['yas'],
  شایع: ['shayea'],
  قاف: ['quf'],
  تتلو: ['tataloo'],
  بمرانی: ['bomrani'],
  کاکوبند: ['kako band'],
  دنگ‌شو: ['dang show'],
  پالت: ['pallett'],
};

export function unpackCoverUrl(raw: string): string {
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

export function splitTrackArtists(artist: string): string[] {
  const parts = (artist || '')
    .split(/[;,]/)
    .map((p) => p.trim())
    .filter(Boolean);
  return [...new Set(parts)];
}

export function formatArtistList(artist: string): string {
  return splitTrackArtists(artist).join(', ');
}

export function getPrimaryArtistKey(artist: string): string {
  return (
    (artist || '')
      .split(/[;,]|(?:\s+(?:feat\.?|ft\.?|featuring|with)\s+)/i)[0]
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

  return {
    v: 3,
    is_boot: raw.is_boot,
    tracks,
    all_artists,
    daily_ids: raw.daily_ids ?? [],
    playlists: raw.playlists ?? {},
    genres: raw.genres ?? {},
    years: raw.years ?? {},
    playlist_config: raw.playlist_config ?? {},
    collections: raw.collections ?? {},
  };
}

/**
 * Unbiased Fisher-Yates shuffle with artist anti-clumping pass so the same
 * primary artist never appears back-to-back when alternatives exist.
 */
export function artistSpacedShuffle(tracks: Track[]): Track[] {
  const arr = [...tracks];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    const tmp = arr[i];
    const swap = arr[j];
    if (tmp && swap) {
      arr[i] = swap;
      arr[j] = tmp;
    }
  }
  for (let i = 1; i < arr.length - 1; i++) {
    const prev = arr[i - 1];
    const cur = arr[i];
    if (!prev || !cur) continue;
    if (getPrimaryArtistKey(prev.artist) === getPrimaryArtistKey(cur.artist)) {
      for (let k = i + 1; k < Math.min(arr.length, i + 12); k++) {
        const cand = arr[k];
        if (cand && getPrimaryArtistKey(cand.artist) !== getPrimaryArtistKey(prev.artist)) {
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
]);

/**
 * Echoes 3.1 — Genre-first + Mood-Room + Sub-filter + Era-proximity Sonic Graph.
 * Down-weights structural/format rooms (e.g. Grand Odysseys) so a 7-min dance-punk track
 * never matches metal or psytrance purely for being >7 minutes long.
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

  const scored: Array<{ track: Track; score: number }> = [];
  for (const t of allTracks) {
    if (t.hidden || t.id === seed.id) continue;
    const isPersian = !isGlobalTrack(t);
    if (isPersian !== seedIsPersian) continue;

    let genreMatches = 0;
    for (const g of t.genres) {
      if (seedGenres.has(g)) genreMatches++;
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

    let score = genreMatches * 4 + moodRoomScore;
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
      deferredSeedArtist.push(t);
      continue;
    }
    if (aKey) seenArtists.add(aKey);
    picked.push(t);
    if (picked.length >= limit) break;
  }
  for (const t of deferredSeedArtist) {
    if (picked.length >= limit) break;
    picked.push(t);
  }
  return artistSpacedShuffle(picked);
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

const PERSIAN_DIGITS = '۰۱۲۳۴۵۶۷۸۹';
const ARABIC_DIGITS = '٠١٢٣٤٥٦٧٨٩';

export function foldSearchText(input: string): string {
  return (input || '')
    .toLowerCase()
    .replace(/[۰-۹]/g, (d) => String(PERSIAN_DIGITS.indexOf(d)))
    .replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d)))
    .replace(/[ӧо]/g, 'o')
    .normalize('NFD')
    .replace(/[\u0300-\u036f\u064B-\u065F\u0670]/g, '')
    .replace(/[يیئ]/g, 'ی')
    .replace(/[كک]/g, 'ک')
    .replace(/[أإآ]/g, 'ا')
    .replace(/[ةۀ]/g, 'ه')
    .replace(/ؤ/g, 'و')
    .replace(/\u200c/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

const FOLDED_PERSIAN_ALIASES: Array<[string, string[]]> = Object.entries(
  PERSIAN_SEARCH_ALIASES,
).map(([fa, aliases]) => [foldSearchText(fa), aliases.map(foldSearchText)]);

interface IndexedTrack {
  track: Track;
  titleF: string;
  artistF: string;
  albumF: string;
  yearS: string;
  playlistsF: string[];
  genresF: string[];
  combined: string;
}

interface IndexedArtist {
  artist: ArtistSummary;
  nameF: string;
  strippedF: string;
}

interface IndexedPlaylist {
  name: string;
  nameF: string;
  count: number;
}

interface IndexedGenre {
  name: string;
  nameF: string;
  count: number;
}

interface CatalogSearchIndex {
  tracks: IndexedTrack[];
  artists: IndexedArtist[];
  playlists: IndexedPlaylist[];
  genres: IndexedGenre[];
}

const searchIndexCache = new WeakMap<HydratedCatalog, CatalogSearchIndex>();

function getSearchIndex(catalog: HydratedCatalog): CatalogSearchIndex {
  const existing = searchIndexCache.get(catalog);
  if (existing) return existing;

  const tracks: IndexedTrack[] = [];
  for (const t of catalog.tracks) {
    if (t.hidden) continue;
    const titleF = foldSearchText(t.title);
    const artistF = foldSearchText(t.artist);
    const albumF = foldSearchText(t.album);
    const yearS = String(t.year || '');
    const playlistsF = t.playlists.map(foldSearchText);
    const genresF = t.genres.map(foldSearchText);
    const combined = `${titleF} ${artistF} ${albumF} ${yearS} ${playlistsF.join(' ')} ${genresF.join(' ')}`;
    tracks.push({ track: t, titleF, artistF, albumF, yearS, playlistsF, genresF, combined });
  }

  const artists: IndexedArtist[] = catalog.all_artists.map((artist) => {
    const nameF = foldSearchText(artist.name);
    const strippedF = nameF.startsWith('the ') ? nameF.slice(4) : nameF;
    return { artist, nameF, strippedF };
  });

  const playlists: IndexedPlaylist[] = Object.entries(catalog.playlists)
    .filter(([, count]) => count > 0)
    .map(([name, count]) => ({ name, nameF: foldSearchText(name), count }));

  const genres: IndexedGenre[] = Object.entries(catalog.genres)
    .filter(([, info]) => info.count > 0)
    .map(([name, info]) => ({ name, nameF: foldSearchText(name), count: info.count }));

  const built: CatalogSearchIndex = { tracks, artists, playlists, genres };
  searchIndexCache.set(catalog, built);
  return built;
}

function expandTermAliases(term: string): string[] {
  const out = new Set<string>([term]);
  for (const [fa, aliases] of FOLDED_PERSIAN_ALIASES) {
    if (term.includes(fa)) {
      for (const a of aliases) out.add(a);
    }
  }
  return [...out];
}

function hasWordPrefix(haystack: string, needle: string): boolean {
  if (haystack.startsWith(needle)) return true;
  return haystack.includes(` ${needle}`);
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  if (!a.length) return b.length;
  if (!b.length) return a.length;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  const curr = new Array<number>(b.length + 1).fill(0);
  for (let i = 1; i <= a.length; i++) {
    curr[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      curr[j] = Math.min((prev[j] ?? 0) + 1, (curr[j - 1] ?? 0) + 1, (prev[j - 1] ?? 0) + cost);
    }
    for (let j = 0; j <= b.length; j++) prev[j] = curr[j] ?? 0;
  }
  return prev[b.length] ?? 0;
}

export function searchCatalog(
  catalog: HydratedCatalog,
  rawQuery: string,
  limit = 60,
): SearchResultBundle {
  const q = foldSearchText(rawQuery);
  if (!q) return { tracks: [], artists: [], playlists: [], genres: [], didYouMean: null };

  const idx = getSearchIndex(catalog);
  const terms = expandTermAliases(q);
  const rawTokens = q.split(' ').filter(Boolean);
  const tokenVariants = rawTokens.length > 1 ? rawTokens.map(expandTermAliases) : null;

  const scoredTracks: Array<{ track: Track; score: number }> = [];
  for (const item of idx.tracks) {
    let score = 0;

    for (const term of terms) {
      if (item.titleF === term) score = Math.max(score, 130);
      else if (item.artistF === term) score = Math.max(score, 120);
      else if (item.titleF.startsWith(term)) score = Math.max(score, 96);
      else if (item.artistF.startsWith(term)) score = Math.max(score, 92);
      else if (hasWordPrefix(item.titleF, term)) score = Math.max(score, 82);
      else if (hasWordPrefix(item.artistF, term)) score = Math.max(score, 76);
      else if (item.titleF.includes(term)) score = Math.max(score, 68);
      else if (item.artistF.includes(term)) score = Math.max(score, 64);
      else if (item.albumF.includes(term)) score = Math.max(score, 46);
      else if (item.yearS === term) score = Math.max(score, 42);
      else if (item.playlistsF.some((p) => p.includes(term))) score = Math.max(score, 36);
      else if (item.genresF.some((g) => g.includes(term))) score = Math.max(score, 30);
    }

    // Multi-word cross-field AND matching (e.g. "radiohead 1997", "daft punk discovery", "شجریان 1999")
    if (tokenVariants) {
      let allMatched = true;
      let tokenScore = 0;
      for (const variants of tokenVariants) {
        let bestTok = 0;
        for (const tok of variants) {
          if (!item.combined.includes(tok)) continue;
          if (item.titleF === tok || item.artistF === tok) bestTok = Math.max(bestTok, 38);
          else if (hasWordPrefix(item.titleF, tok) || hasWordPrefix(item.artistF, tok))
            bestTok = Math.max(bestTok, 30);
          else if (item.titleF.includes(tok) || item.artistF.includes(tok))
            bestTok = Math.max(bestTok, 24);
          else if (item.yearS === tok) bestTok = Math.max(bestTok, 22);
          else if (item.albumF.includes(tok)) bestTok = Math.max(bestTok, 20);
          else bestTok = Math.max(bestTok, 14);
        }
        if (bestTok === 0) {
          allMatched = false;
          break;
        }
        tokenScore += bestTok;
      }
      if (allMatched) {
        score = Math.max(score, Math.min(115, 25 + tokenScore));
      }
    }

    if (score > 0) scoredTracks.push({ track: item.track, score });
  }
  scoredTracks.sort((a, b) => b.score - a.score);

  const scoredArtists: Array<{ artist: ArtistSummary; score: number }> = [];
  for (const a of idx.artists) {
    let best = 0;
    for (const term of terms) {
      if (a.nameF === term || a.strippedF === term) best = Math.max(best, 100);
      else if (a.nameF.startsWith(term) || a.strippedF.startsWith(term)) best = Math.max(best, 80);
      else if (hasWordPrefix(a.nameF, term)) best = Math.max(best, 60);
      else if (a.nameF.includes(term)) best = Math.max(best, 40);
    }
    if (best === 0 && tokenVariants) {
      const ok = tokenVariants.every((vs) => vs.some((tok) => a.nameF.includes(tok)));
      if (ok) best = 50;
    }
    if (best > 0) scoredArtists.push({ artist: a.artist, score: best });
  }
  scoredArtists.sort((a, b) => b.score - a.score || b.artist.count - a.artist.count);
  const artists = scoredArtists.slice(0, 12).map((s) => s.artist);

  const scoredPlaylists: Array<{ name: string; score: number; count: number }> = [];
  for (const p of idx.playlists) {
    let best = 0;
    for (const term of terms) {
      if (p.nameF === term) best = Math.max(best, 100);
      else if (p.nameF.startsWith(term)) best = Math.max(best, 80);
      else if (hasWordPrefix(p.nameF, term)) best = Math.max(best, 60);
      else if (p.nameF.includes(term)) best = Math.max(best, 40);
    }
    if (best === 0 && tokenVariants) {
      const ok = tokenVariants.every((vs) => vs.some((tok) => p.nameF.includes(tok)));
      if (ok) best = 50;
    }
    if (best > 0) scoredPlaylists.push({ name: p.name, score: best, count: p.count });
  }
  scoredPlaylists.sort((a, b) => b.score - a.score || b.count - a.count);
  const playlists = scoredPlaylists.slice(0, 10).map((s) => s.name);

  const scoredGenres: Array<{ name: string; score: number; count: number }> = [];
  for (const g of idx.genres) {
    let best = 0;
    for (const term of terms) {
      if (g.nameF === term) best = Math.max(best, 100);
      else if (g.nameF.startsWith(term)) best = Math.max(best, 80);
      else if (g.nameF.includes(term)) best = Math.max(best, 50);
    }
    if (best > 0) scoredGenres.push({ name: g.name, score: best, count: g.count });
  }
  scoredGenres.sort((a, b) => b.score - a.score || b.count - a.count);
  const genres = scoredGenres.slice(0, 6).map((s) => s.name);

  let didYouMean: string | null = null;
  if (
    scoredTracks.length === 0 &&
    artists.length === 0 &&
    playlists.length === 0 &&
    q.length >= 3
  ) {
    let bestDist = 3;
    for (const a of idx.artists) {
      for (const cand of a.strippedF !== a.nameF ? [a.nameF, a.strippedF] : [a.nameF]) {
        if (Math.abs(cand.length - q.length) > 2) continue;
        const d = levenshtein(q, cand);
        if (d < bestDist) {
          bestDist = d;
          didYouMean = a.artist.name;
        }
      }
    }
    if (!didYouMean) {
      for (const p of idx.playlists) {
        if (Math.abs(p.nameF.length - q.length) > 2) continue;
        const d = levenshtein(q, p.nameF);
        if (d < bestDist) {
          bestDist = d;
          didYouMean = p.name;
        }
      }
    }
  }

  return {
    tracks: scoredTracks.slice(0, limit).map((s) => s.track),
    artists,
    playlists,
    genres,
    didYouMean,
  };
}
