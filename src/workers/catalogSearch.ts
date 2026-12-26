import type { ArtistSummary, HydratedCatalog, SearchResultBundle, Track } from '@shared/types';
import { foldSearchText } from './catalogEngine';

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
    if (term === fa) {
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
    if (!didYouMean) {
      for (const g of idx.genres) {
        if (Math.abs(g.nameF.length - q.length) > 2) continue;
        const d = levenshtein(q, g.nameF);
        if (d < bestDist) {
          bestDist = d;
          didYouMean = g.name;
        }
      }
    }
    if (!didYouMean) {
      let bestTrackDist = q.length >= 6 ? 4 : 3;
      for (const t of idx.tracks) {
        if (Math.abs(t.titleF.length - q.length) >= bestTrackDist) continue;
        const d = levenshtein(q, t.titleF);
        if (d < bestTrackDist) {
          bestTrackDist = d;
          didYouMean = t.track.title;
          if (d === 1) break;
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
