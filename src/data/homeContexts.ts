import type { Track } from '@shared/types';
import { isEraPlaylist, isPersianPlaylist } from '@/workers/catalogEngine';

export const COVER_VERSION = 'v=12';

export type MoodGenreTag = string | readonly [label: string, slug: string];

export interface HomeContextSpec {
  key: string;
  eyebrow: string;
  title: string;
  sub: string;
  rooms: string[];
  genres: readonly MoodGenreTag[];
}

export function getLocalTimeSlot(hour = new Date().getHours()): HomeContextSpec {
  if (hour >= 5 && hour < 12) {
    return {
      key: 'morning',
      eyebrow: 'Morning Spin',
      title: 'Morning Vinyl',
      sub: 'Warm light and easy rhythms to ease into the day.',
      rooms: [
        'City Pop',
        'Jupiter Jazz',
        'Sunlit Sirens',
        'Heartstrings',
        'Chansons',
        'Organic Electronica',
        'One-Take & Studio Sessions',
        'Bedroom Reverie',
        'Indie Euphoria',
        'Quietude',
        'Avant-Latino',
        'Reimagined',
      ],
      genres: [
        ['City Pop', 'Japanese City Pop & Funk'],
        'Jazz & Blues',
        ['Indie Folk', 'Indie Folk & Acoustic'],
      ],
    };
  }
  if (hour >= 12 && hour < 17) {
    return {
      key: 'afternoon',
      eyebrow: 'Afternoon Flow',
      title: 'Afternoon Session',
      sub: 'Crisp grooves, indie guitar lines, and effortless momentum.',
      rooms: [
        'Kinetic Indie',
        'Albion & Britrock',
        'Velvet Soul & R&B',
        'Parisian Touch',
        'Trip The Light Fantastic',
        'Classic Rock & Roots',
        'Concrete & Cadence',
        'Punk & 90s Alt',
        'Avant-Latino',
        'Neon & New Wave',
        'Astral & Psychedelic',
        'One-Take & Studio Sessions',
      ],
      genres: ['Indie Rock', 'Britpop', ['Neo-Soul', 'Neo-Soul & Dark R&B']],
    };
  }
  if (hour >= 17 && hour < 20) {
    return {
      key: 'golden',
      eyebrow: 'Golden Hour',
      title: 'Golden Hour Spin',
      sub: 'Warm analog shimmer as the light drops across the city.',
      rooms: [
        'City Pop',
        'Jupiter Jazz',
        'Sunlit Sirens',
        'Chansons',
        'Haze & Shoegaze',
        'Velvet Soul & R&B',
        'Parisian Touch',
        'Indie Euphoria',
        'Duets & Broken Hearts',
        'Bedroom Reverie',
        'Strange Frequencies',
        'Reimagined',
      ],
      genres: [
        ['Dream Pop', 'Dream Pop & Ethereal'],
        ['City Pop', 'Japanese City Pop & Funk'],
        ['French Touch', 'French Touch & Electronic'],
      ],
    };
  }
  if (hour >= 20 && hour < 23) {
    return {
      key: 'evening',
      eyebrow: 'Evening Session',
      title: 'After Dusk',
      sub: 'Velvet grooves, smoky jazz noir, and rich late-evening cuts.',
      rooms: [
        'Velvet Soul & R&B',
        'Rain & Cigarettes',
        'Jupiter Jazz',
        'Afterhours 2AM',
        'Shadowplay',
        'Poetic & Nocturnal Rap',
        'Dark Americana',
        'Velvet Dancefloor',
        'Neon & New Wave',
        'Duets & Broken Hearts',
        'Concrete & Cadence',
        'Grand Odysseys',
      ],
      genres: [
        ['Jazz Noir', 'Jazz Noir & Midnight Piano'],
        'Trip-Hop',
        ['Dark R&B', 'Neo-Soul & Dark R&B'],
      ],
    };
  }
  return {
    key: 'latenight',
    eyebrow: 'Late Night Session',
    title: 'Midnight Sanctuary',
    sub: 'Low lamplight, quiet solitude, and deep nocturnal cuts.',
    rooms: [
      'Rain & Cigarettes',
      '3AM Piano & Rain',
      'Tears of Solitude',
      'Subterranean 3AM',
      'Afterhours 2AM',
      'Melancholic Muses',
      'Dark Americana',
      'Shadowplay',
      'Bedroom Reverie',
      'Haze & Shoegaze',
      'Poetic & Nocturnal Rap',
      'Quietude',
    ],
    genres: [
      ['Slowcore', 'Slowcore & Melancholia'],
      ['Jazz Noir', 'Jazz Noir & Midnight Piano'],
      ['Post-Rock', 'Post-Rock & Ambient'],
    ],
  };
}

export type HomeContextKey = 'auto' | 'focus' | 'coffee' | 'drive' | 'groove' | 'jazz' | 'guitar';

export const HOME_CONTEXTS: Record<Exclude<HomeContextKey, 'auto'>, HomeContextSpec> = {
  focus: {
    key: 'focus',
    eyebrow: 'Deep Focus',
    title: 'Deep Code & Focus',
    sub: 'Low-distraction textural rooms for steady flow and deep work.',
    rooms: [
      'Quietude',
      '3AM Piano & Rain',
      'Organic Electronica',
      'Cinema & Scores',
      'Haze & Shoegaze',
      'Astral & Psychedelic',
      'Bedroom Reverie',
    ],
    genres: [
      ['Post-Rock', 'Post-Rock & Ambient'],
      ['IDM & Ambient', 'IDM & Ambient Electronic'],
      ['Film Scores', 'Original Soundtrack & Score'],
    ],
  },
  coffee: {
    key: 'coffee',
    eyebrow: 'Coffee & Calm',
    title: 'Analog Café',
    sub: 'Warm acoustics, French chansons, and unhurried afternoon vinyl.',
    rooms: [
      'Parisian Touch',
      'Chansons',
      'Sunlit Sirens',
      'Heartstrings',
      'One-Take & Studio Sessions',
      'Reimagined',
      'Duets & Broken Hearts',
    ],
    genres: [
      'Chanson',
      ['Acoustic Folk', 'Acoustic & Coffeehouse Folk'],
      ['Songwriter', 'Singer-Songwriter'],
    ],
  },
  drive: {
    key: 'drive',
    eyebrow: 'Night Drive',
    title: 'Open Road & Neon',
    sub: 'Nocturnal neon, rain on glass, and late-night highway momentum.',
    rooms: [
      'Neon & New Wave',
      'Afterhours 2AM',
      'Subterranean 3AM',
      'Shadowplay',
      'Rain & Cigarettes',
    ],
    genres: [['Darkwave', 'Post-Punk & Darkwave'], 'Synth-Pop', 'Trip-Hop'],
  },
  groove: {
    key: 'groove',
    eyebrow: 'Groove & Dance',
    title: 'Kinetic Pulse',
    sub: 'Club warmth, Tokyo boogie, disco basslines, and upbeat motion.',
    rooms: [
      'Velvet Dancefloor',
      'Afterhours 2AM',
      'City Pop',
      'Avant-Latino',
      'Indie Euphoria',
      'Kinetic Indie',
    ],
    genres: [
      ['Deep House', 'Deep House & Club'],
      ['Disco', 'Disco & Dance-Pop'],
      ['City Pop', 'Japanese City Pop & Funk'],
    ],
  },
  jazz: {
    key: 'jazz',
    eyebrow: 'Jazz & Soul',
    title: 'Velvet & Brass',
    sub: 'Smoky late-night jazz, neo-soul, poetic cadence, and intimate vocals.',
    rooms: [
      'Jupiter Jazz',
      'Velvet Soul & R&B',
      'Concrete & Cadence',
      'Poetic & Nocturnal Rap',
      'Dark Americana',
      'Melancholic Muses',
      'Tears of Solitude',
    ],
    genres: ['Jazz & Blues', ['Neo-Soul', 'Neo-Soul & Dark R&B'], ['Hip-Hop', 'Conscious Hip-Hop']],
  },
  guitar: {
    key: 'guitar',
    eyebrow: 'Guitar & Riff',
    title: 'Amplified & Raw',
    sub: 'Classic rock, desert fuzz, Britrock, post-punk, and long-form epics.',
    rooms: [
      'Classic Rock & Roots',
      'Albion & Britrock',
      'Desert Fuzz',
      'Punk & 90s Alt',
      'Obsidian Mass',
      'The Prog Odyssey',
      'Grand Odysseys',
      'Trip The Light Fantastic',
    ],
    genres: [
      ['Classic Rock', 'Blues & Classic Rock'],
      ['Prog Rock', 'Progressive Rock'],
      'Post-Punk',
    ],
  },
};

export function getActiveContextSpec(ctx: HomeContextKey): HomeContextSpec {
  if (ctx === 'auto') return getLocalTimeSlot();
  return HOME_CONTEXTS[ctx];
}

/**
 * Deterministic daily rotation (FNV-1a + Mulberry32 + Fisher-Yates) keyed by
 * local calendar date (`YYYY-MM-DD`) and context seed.
 * Keeps Curated Rooms stable during a session/day, then refreshes every night at midnight.
 */
export function rotateRoomsForDay(
  rooms: readonly string[],
  seedKey: string,
  date = new Date(),
): string[] {
  const out = [...rooms];
  if (out.length <= 1) return out;

  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  const str = `${y}-${m}-${d}:${seedKey}`;

  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let state = h >>> 0;
  const nextRand = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  for (let i = out.length - 1; i > 0; i--) {
    const j = Math.floor(nextRand() * (i + 1));
    const tmp = out[i];
    const swap = out[j];
    if (tmp !== undefined && swap !== undefined) {
      out[i] = swap;
      out[j] = tmp;
    }
  }
  return out;
}

export function getEraSortKey(name: string): number {
  const m = name.match(/^(20\d{2})/);
  if (m?.[1]) return Number(m[1]);
  if (/^2000s/i.test(name)) return 2000;
  if (/^90s/i.test(name)) return 1990;
  if (/^Classics|80s/i.test(name)) return 1980;
  return 0;
}

export const FALLBACK_COVER = '/assets/logo.png?v=6';

export function handleCoverImageError(img: HTMLImageElement, fullUrl?: string): void {
  if (!img.dataset.fallback && fullUrl && img.src !== fullUrl) {
    img.dataset.fallback = '1';
    img.src = fullUrl;
  } else if (img.dataset.fallback !== '2') {
    img.dataset.fallback = '2';
    img.src = FALLBACK_COVER;
  }
}

export function getPlaylistCoverUrl(coverPath?: string): string {
  if (!coverPath) return FALLBACK_COVER;
  if (coverPath.startsWith('http')) return `/api/cover?url=${encodeURIComponent(coverPath)}`;
  return coverPath.includes('?') ? coverPath : `${coverPath}?${COVER_VERSION}`;
}

export function getPlaylistCoverThumbUrl(coverPath?: string): string {
  if (!coverPath) return FALLBACK_COVER;
  const match = coverPath.match(/^\/assets\/covers\/([^/?]+)\.(jpg|jpeg|png)$/i);
  if (match?.[1]) {
    return `/assets/covers/thumb/${match[1]}.webp?${COVER_VERSION}`;
  }
  return getPlaylistCoverUrl(coverPath);
}

export function getTrackCoverUrl(track: Track | null | undefined): string {
  if (!track?.cover_url) return FALLBACK_COVER;
  if (track.cover_url.startsWith('http')) {
    return `/api/cover?url=${encodeURIComponent(track.cover_url)}`;
  }
  return track.cover_url;
}

export function getPrimaryRoom(track: Track): string {
  return track.playlists.find((p) => !isEraPlaylist(p) && !isPersianPlaylist(p)) ?? '';
}

export function resolveTrackEraPlaylist(track: Track): string {
  const explicit = track.playlists.find(isEraPlaylist);
  if (explicit) return explicit;
  const yr = Number.parseInt(String(track.year ?? ''), 10);
  if (Number.isNaN(yr)) return '';
  if (yr < 1990) return 'Classics';
  if (yr < 2000) return '90s';
  if (yr < 2010) return '2000s';
  return String(yr);
}
