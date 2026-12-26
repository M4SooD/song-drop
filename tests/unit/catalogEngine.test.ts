import type { CompactCatalogV3 } from '@shared/types';
import { describe, expect, it } from 'vitest';
import { applyCatalogOverrides } from '@/services/catalogOverrides';
import {
  artistSpacedShuffle,
  foldSearchText,
  hydrateCompactCatalog,
  isEraPlaylist,
  isGlobalTrack,
  isPersianTrack,
  sampleRandomTracks,
  selectDailyPressing,
  splitTrackArtists,
} from '@/workers/catalogEngine';
import { searchCatalog } from '@/workers/catalogSearch';

const SAMPLE_COMPACT: CompactCatalogV3 = {
  v: 3,
  pl_names: ['Kinetic Indie', '2019', 'Persian Classics', 'Jupiter Jazz'],
  g_names: ['Indie Rock', 'Jazz & Blues', 'Persian Traditional'],
  t_rows: [
    [
      'track_1',
      101,
      'Wash Off',
      'Foals',
      'Everything Not Saved',
      2019,
      271,
      'dz:abc123/500x500.jpg',
      [0, 1],
      [0],
      { '0': 'Arena & Anthemic Indie' },
      'Arena & Anthemic Indie',
      0,
    ],
    [
      'track_2',
      102,
      'Morgh-e Sahar',
      'Mohammadreza Shajarian',
      'Live',
      1999,
      360,
      'https://i.scdn.co/image/xyz',
      [2],
      [2],
      { '2': 'Traditional Masters' },
      'Traditional Masters',
      0,
    ],
    [
      'track_3',
      103,
      'Hyperballad',
      'Bjӧrk',
      'Post',
      1995,
      321,
      'ez:def456/500x500.jpg',
      [3],
      [1],
      { '3': 'Modern (1981+)' },
      'Modern (1981+)',
      0,
    ],
  ],
  a_rows: [
    ['Foals', 12, 'dz:artist1/250x250.jpg'],
    ['Mohammadreza Shajarian', 25, ''],
    ['Bjӧrk', 18, ''],
  ],
  daily_ids: ['track_1', 'track_3'],
  playlists: { 'Kinetic Indie': 1, '2019': 1, 'Persian Classics': 1, 'Jupiter Jazz': 1 },
  genres: { 'Indie Rock': { count: 1 } },
  years: { '2019': 1 },
  playlist_config: {},
  collections: {},
};

describe('catalogEngine', () => {
  it('hydrates Compact Catalog v3 rows, unpacks Deezer URLs, and maps sub-filters', () => {
    const hydrated = hydrateCompactCatalog(SAMPLE_COMPACT);
    expect(hydrated.tracks).toHaveLength(3);
    expect(hydrated.tracks[0]?.cover_url).toBe(
      'https://cdn-images.dzcdn.net/images/cover/abc123/500x500.jpg',
    );
    expect(hydrated.tracks[0]?.duration_formatted).toBe('4:31');
    expect(hydrated.tracks[0]?.playlist_subfilters?.['Kinetic Indie']).toBe(
      'Arena & Anthemic Indie',
    );
    expect(hydrated.tracks[2]?.cover_url).toBe(
      'https://e-cdns-images.dzcdn.net/images/cover/def456/500x500.jpg',
    );
  });

  it('enforces Persian quarantine and Era playlist detection', () => {
    const hydrated = hydrateCompactCatalog(SAMPLE_COMPACT);
    const foals = hydrated.tracks[0];
    const shajarian = hydrated.tracks[1];
    expect(foals && isGlobalTrack(foals)).toBe(true);
    expect(shajarian && isPersianTrack(shajarian)).toBe(true);
    expect(shajarian && isGlobalTrack(shajarian)).toBe(false);
    expect(isEraPlaylist('2019')).toBe(true);
    expect(isEraPlaylist('Classics')).toBe(true);
    expect(isEraPlaylist('Kinetic Indie')).toBe(false);
  });

  it('supports Persian aliases, Cyrillic folding (Bjӧrk), and Levenshtein didYouMean', () => {
    const hydrated = hydrateCompactCatalog(SAMPLE_COMPACT);
    expect(foldSearchText('Bjӧrk')).toBe('bjork');

    const persianHit = searchCatalog(hydrated, 'شجریان');
    expect(persianHit.tracks[0]?.id).toBe('track_2');

    const cyrillicHit = searchCatalog(hydrated, 'bjork');
    expect(cyrillicHit.tracks[0]?.id).toBe('track_3');

    const typoHit = searchCatalog(hydrated, 'foalz');
    expect(typoHit.tracks).toHaveLength(0);
    expect(typoHit.didYouMean).toBe('Foals');
  });

  it('supports multi-token cross-field queries, Persian numerals, and ranked genre matches', () => {
    const hydrated = hydrateCompactCatalog(SAMPLE_COMPACT);

    // Multi-word cross-field: artist + year
    const multiHit = searchCatalog(hydrated, 'foals 2019');
    expect(multiHit.tracks).toHaveLength(1);
    expect(multiHit.tracks[0]?.id).toBe('track_1');

    // Persian numerals + Persian alias combined
    expect(foldSearchText('شجریان ۱۹۹۹')).toBe('شجریان 1999');
    const persianMulti = searchCatalog(hydrated, 'شجریان ۱۹۹۹');
    expect(persianMulti.tracks).toHaveLength(1);
    expect(persianMulti.tracks[0]?.id).toBe('track_2');

    // Genre matching
    const genreHit = searchCatalog(hydrated, 'indie');
    expect(genreHit.genres).toContain('Indie Rock');
    expect(genreHit.playlists).toContain('Kinetic Indie');
  });

  it('selects deterministic Daily Pressing by calendar date', () => {
    const hydrated = hydrateCompactCatalog(SAMPLE_COMPACT);
    const dayA = selectDailyPressing(hydrated.tracks, hydrated.daily_ids, new Date('2026-12-10'));
    const dayB = selectDailyPressing(hydrated.tracks, hydrated.daily_ids, new Date('2026-12-10'));
    expect(dayA?.track.id).toBe(dayB?.track.id);
    expect(dayA?.issue).toBeGreaterThan(300);
  });

  it('samples and artist-spaces tracks without mutating input array', () => {
    const hydrated = hydrateCompactCatalog(SAMPLE_COMPACT);
    const originalIds = hydrated.tracks.map((t) => t.id);
    const shuffled = artistSpacedShuffle(hydrated.tracks);
    expect(shuffled).toHaveLength(3);
    expect(hydrated.tracks.map((t) => t.id)).toEqual(originalIds);
    expect(sampleRandomTracks(hydrated.tracks, 2)).toHaveLength(2);
  });

  it('evenly spreads dominant artists and avoids avoidFirstArtistKey at index 0', () => {
    const base = hydrateCompactCatalog(SAMPLE_COMPACT).tracks[0];
    expect(base).toBeDefined();
    if (!base) return;
    const pool = [
      ...Array.from({ length: 10 }, (_, i) => ({
        ...base,
        id: `a_${i}`,
        artist: 'Dominant Artist',
      })),
      ...Array.from({ length: 20 }, (_, i) => ({
        ...base,
        id: `b_${i}`,
        artist: `Other Artist ${i}`,
      })),
    ];
    for (let run = 0; run < 10; run++) {
      const shuffled = artistSpacedShuffle(pool, 'dominant artist');
      expect(shuffled).toHaveLength(30);
      expect(shuffled[0]?.artist).not.toBe('Dominant Artist');
      for (let i = 1; i < shuffled.length; i++) {
        expect(
          shuffled[i]?.artist === 'Dominant Artist' &&
            shuffled[i - 1]?.artist === 'Dominant Artist',
        ).toBe(false);
      }
    }
  });

  it('preserves comma-bearing artist names like Tyler, The Creator and Black Country, New Road', () => {
    expect(splitTrackArtists('Tyler, The Creator')).toEqual(['Tyler, The Creator']);
    expect(splitTrackArtists('Black Country, New Road')).toEqual(['Black Country, New Road']);
    expect(splitTrackArtists('Tyler, The Creator;Pharrell Williams')).toEqual([
      'Tyler, The Creator',
      'Pharrell Williams',
    ]);
    expect(splitTrackArtists('Radiohead, Thom Yorke')).toEqual(['Radiohead', 'Thom Yorke']);
  });

  it('applies live KV track overrides for playlists, genres, year and deletion', () => {
    const hydrated = hydrateCompactCatalog(SAMPLE_COMPACT);
    const merged = applyCatalogOverrides(hydrated, {
      track_1: {
        playlists: ['Velvet Dancefloor'],
        genres: ['Synth Pop'],
        year: 2020,
      },
      track_3: {
        hidden: true,
      },
    });

    expect(merged.tracks.map((t) => t.id)).toEqual(['track_1', 'track_2']);
    const t1 = merged.tracks.find((t) => t.id === 'track_1');
    expect(t1?.playlists).toEqual(['Velvet Dancefloor']);
    expect(t1?.genres).toEqual(['Synth Pop']);
    expect(t1?.year).toBe(2020);
    expect(merged.playlists['Velvet Dancefloor']).toBe(1);
    expect(merged.playlists['Kinetic Indie']).toBeUndefined();
    expect(merged.genres['Synth Pop']?.count).toBe(1);
    expect(merged.years['2020']).toBe(1);
  });
});
