import type { HydratedCatalog, Track } from '@shared/types';
import { beforeEach, describe, expect, it } from 'vitest';
import { rotateRoomsForDay } from '@/data/homeContexts';
import { buildHeroSession, resetHeroSessionHistoryForTests } from '@/services/heroSessionEngine';
import { isPersianTrack } from '@/workers/catalogEngine';

function makeTrack(id: string, room: string, artist: string, duration = 220): Track {
  return {
    id,
    message_id: Number(id.replace(/\D/g, '')) || 1,
    title: `Track ${id}`,
    artist,
    album: 'Archive',
    year: 2019,
    duration,
    duration_formatted: '3:40',
    cover_url: '',
    playlists: [room, '2019'],
    genres: ['Indie'],
    sub_filter: '',
    hidden: false,
  };
}

function buildMockCatalog(): HydratedCatalog {
  const tracks: Track[] = [];
  // Core rooms for 'coffee': Parisian Touch, Chansons
  for (let i = 1; i <= 25; i++) {
    tracks.push(makeTrack(`q_${i}`, 'Parisian Touch', `Paris Artist ${i}`, i === 1 ? 620 : 210));
    tracks.push(makeTrack(`b_${i}`, 'Chansons', `Chanson Artist ${i}`, 200));
  }
  // Adjacent rooms for 'coffee' (focus/jazz): Jupiter Jazz
  for (let i = 1; i <= 15; i++) {
    tracks.push(makeTrack(`j_${i}`, 'Jupiter Jazz', `Jazz Artist ${i}`, 240));
  }
  // Persian tracks (MUST NEVER appear in Hero sessions)
  for (let i = 1; i <= 10; i++) {
    tracks.push(makeTrack(`p_${i}`, 'Persian Indie & Alt', `Persian Artist ${i}`, 220));
  }

  return {
    v: 3,
    tracks,
    playlists: {
      'Parisian Touch': 25,
      Chansons: 25,
      'Jupiter Jazz': 15,
      'Persian Indie & Alt': 10,
    },
    playlist_config: {},
    daily_ids: [],
    all_artists: [],
    genres: {},
    years: {},
    collections: {},
  };
}

describe('heroSessionEngine — Curated Hero Session Algorithm', () => {
  beforeEach(() => {
    resetHeroSessionHistoryForTests();
  });

  it('enforces Persian quarantine, excludes skipped/long openers, and includes adjacent serendipity', () => {
    const catalog = buildMockCatalog();
    const session = buildHeroSession(
      catalog,
      'coffee',
      {
        favorites: ['b_2'],
        recentPlaylists: [],
        trackStats: {
          q_2: { plays: 0, skips: 3, lastPlayedAt: 0 },
          b_1: { plays: 0, skips: 2, lastPlayedAt: 0 },
        },
      },
      40,
    );

    expect(session).toHaveLength(40);
    // Strict Persian quarantine
    expect(session.some((t) => isPersianTrack(t))).toBe(false);
    // Heavily skipped unplayed tracks excluded
    expect(session.some((t) => t.id === 'q_2' || t.id === 'b_1')).toBe(false);
    // Opener is <= 7m (never the 620s epic q_1)
    expect((session[0]?.duration ?? 0) <= 420).toBe(true);
    // Includes adjacent serendipity tracks from Jupiter Jazz
    const adjCount = session.filter((t) => t.playlists.includes('Jupiter Jazz')).length;
    expect(adjCount).toBeGreaterThanOrEqual(4);
    expect(adjCount).toBeLessThanOrEqual(10);
  });

  it('prevents repeating tracks across consecutive spins via the 100-track ring buffer', () => {
    const catalog = buildMockCatalog();
    const first = buildHeroSession(
      catalog,
      'coffee',
      { favorites: [], recentPlaylists: [], trackStats: {} },
      25,
    );
    const second = buildHeroSession(
      catalog,
      'coffee',
      { favorites: [], recentPlaylists: [], trackStats: {} },
      25,
    );

    const firstIds = new Set(first.map((t) => t.id));
    const overlap = second.filter((t) => firstIds.has(t.id)).length;
    // With 65 eligible global tracks and 25 per spin, consecutive spins should have 0 overlap
    expect(overlap).toBe(0);
    expect(first[0]?.id).not.toBe(second[0]?.id);
  });

  it('rotates Curated Rooms deterministically per day and refreshes on a new calendar date', () => {
    const rooms = [
      'Rain & Cigarettes',
      '3AM Piano & Rain',
      'Bedroom Reverie',
      'Subterranean 3AM',
      'Melancholic Muses',
      'Tears of Solitude',
    ];
    const day1A = rotateRoomsForDay(rooms, 'latenight:auto', new Date(2026, 11, 20));
    const day1B = rotateRoomsForDay(rooms, 'latenight:auto', new Date(2026, 11, 20));
    const day2 = rotateRoomsForDay(rooms, 'latenight:auto', new Date(2026, 11, 21));

    expect(day1A).toEqual(day1B);
    expect(day1A.slice().sort()).toEqual(rooms.slice().sort());
    expect(day1A).not.toEqual(day2);
  });
});
