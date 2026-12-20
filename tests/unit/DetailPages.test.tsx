import type { HydratedCatalog, Track } from '@shared/types';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ArtistDetailPage,
  GenreDetailPage,
  getSignatureArtists,
  makeLegibleAccent,
  mixWithIvory,
  PlaylistDetailPage,
} from '@/routes/DetailPages';
import { useLibraryStore } from '@/stores/libraryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';

const makeTrack = (overrides: Partial<Track> & { id: string }): Track => ({
  message_id: 100,
  title: 'Track',
  artist: 'Artist',
  album: 'Album',
  year: 2020,
  duration: 210,
  duration_formatted: '3:30',
  cover_url: 'https://cdn.example.com/c.jpg',
  playlists: ['Kinetic Indie'],
  genres: ['Indie Rock'],
  sub_filter: 'Anthems',
  playlist_subfilters: { 'Kinetic Indie': 'Anthems' },
  hidden: false,
  ...overrides,
});

const MOCK_TRACKS: Track[] = [
  makeTrack({ id: 'm1', title: 'Knights of Cydonia', artist: 'Muse', year: 2006 }),
  makeTrack({ id: 'm2', title: 'Hysteria', artist: 'Muse', year: 2003 }),
  makeTrack({ id: 'm3', title: 'Starlight', artist: 'Muse', year: 2006 }),
  makeTrack({ id: 'm4', title: 'Reptilia', artist: 'The Strokes', year: 2003 }),
  makeTrack({ id: 'm5', title: 'Last Nite', artist: 'The Strokes', year: 2001 }),
  makeTrack({
    id: 'ty1',
    title: 'EARFQUAKE',
    artist: 'Tyler, The Creator',
    year: 2019,
    playlists: ['Poetic & Nocturnal Rap'],
    genres: ['Hip-Hop'],
    playlist_subfilters: { 'Poetic & Nocturnal Rap': 'Soulful' },
  }),
  makeTrack({
    id: 'ty2',
    title: 'See You Again',
    artist: 'Tyler, The Creator;Kali Uchis',
    year: 2017,
    playlists: ['Poetic & Nocturnal Rap'],
    genres: ['Hip-Hop'],
    playlist_subfilters: { 'Poetic & Nocturnal Rap': 'Soulful' },
  }),
  makeTrack({
    id: 'ka1',
    title: 'Telepatía',
    artist: 'Kali Uchis',
    year: 2020,
    playlists: ['Poetic & Nocturnal Rap'],
    genres: ['R&B'],
  }),
];

const MOCK_CATALOG: HydratedCatalog = {
  v: 3,
  years: { '2020': 2, '2019': 1, '2017': 1, '2006': 2, '2003': 2, '2001': 1 },
  tracks: MOCK_TRACKS,
  playlists: {
    'Kinetic Indie': 5,
    'Poetic & Nocturnal Rap': 3,
    '90s': 1,
    '2000s': 5,
  },
  playlist_config: {
    'Kinetic Indie': {
      col: 'Riff Drops',
      desc: 'Sharp guitars and restless kinetic energy • Blur, Kasabian, Arctic Monkeys',
      cover: 'kinetic.jpg',
      color: '#f6b856',
    },
    'Poetic & Nocturnal Rap': {
      col: 'Crate Drops',
      desc: 'Late-night lyricism • Saba',
      cover: 'rap.jpg',
      color: '#e4c08a',
    },
    '90s': { col: 'Eras', desc: '1990s classics', cover: '', color: '#f6b856' },
    '2000s': { col: 'Eras', desc: '2000s anthems', cover: '', color: '#f6b856' },
  },
  collections: {
    'Riff Drops': { playlists: ['Kinetic Indie'], color: '#f6b856' },
    'Crate Drops': { playlists: ['Poetic & Nocturnal Rap'], color: '#e4c08a' },
  },
  genres: {
    'Indie Rock': { desc: 'Guitar-driven indie archive', count: 5 },
    'Hip-Hop': { desc: 'Nocturnal rap', count: 2 },
  },
  all_artists: [
    { name: 'Muse', count: 3, img: 'muse.jpg' },
    { name: 'The Strokes', count: 2, img: 'strokes.jpg' },
    { name: 'Tyler, The Creator', count: 2, img: 'tyler.jpg' },
    { name: 'Kali Uchis', count: 2, img: 'kali.jpg' },
  ],
  daily_ids: ['m1'],
};

const mocks = vi.hoisted(() => ({
  catalog: null as HydratedCatalog | null,
}));

vi.mock('@/hooks/useCatalog', () => ({
  useCatalog: () => ({
    catalog: mocks.catalog,
    isLoading: false,
    isFullReady: true,
  }),
  useVisuals: () => ({
    data: {
      live: [{ id: 'vid1', t: 'Tyler, The Creator - Tiny Desk Concert', d: '18:00' }],
      videos: [],
    },
  }),
}));

afterEach(() => {
  cleanup();
});

describe('DetailPages (Playlist, Artist, Genre)', () => {
  beforeEach(() => {
    mocks.catalog = MOCK_CATALOG;
    usePlayerStore.setState({
      queue: [],
      originalQueue: [],
      currentIndex: -1,
      isPlaying: false,
      sourceLabel: '',
      sourcePlaylist: '',
    });
    useLibraryStore.setState({
      favorites: [],
      pinnedRooms: [],
      recentPlaylists: [],
      personalPlaylists: [],
      dailyStamps: [],
      tasteProfile: { version: 2, trackStats: {}, blindReveals: 0, dailyStamps: 0 },
    });
    useUiStore.setState({ toastMessage: null });
  });

  it('getSignatureArtists ranks real room anchors and ignores stale 0-track desc ghosts', () => {
    const kinetic = MOCK_TRACKS.filter((t) => t.playlists.includes('Kinetic Indie'));
    const sig = getSignatureArtists(kinetic, 5);
    expect(sig[0]).toEqual({ name: 'Muse', count: 3 });
    expect(sig[1]).toEqual({ name: 'The Strokes', count: 2 });
    expect(sig.some((s) => s.name === 'Blur' || s.name === 'Kasabian')).toBe(false);
  });

  it('PlaylistDetailPage shows live signature artists without counts, supports Pin Room, Cover Lightbox & Offline Download', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/playlist/Kinetic%20Indie']}>
          <Routes>
            <Route path="/playlist/:name" element={<PlaylistDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    // Live signature artists render cleanly without counts; 0-track Blur/Kasabian from desc MUST NOT appear
    expect(screen.getAllByRole('button', { name: 'Muse' }).length).toBeGreaterThan(0);
    expect(screen.queryByRole('button', { name: /Blur/ })).toBeNull();

    // Pin Room toggles pinnedRooms
    fireEvent.click(screen.getByRole('button', { name: 'Pin Kinetic Indie to crate' }));
    expect(useLibraryStore.getState().pinnedRooms).toContain('Kinetic Indie');

    // Offline Download playlist button is present
    expect(screen.getByRole('button', { name: 'Download playlist for offline' })).toBeTruthy();

    // Clicking hero cover opens Cover Lightbox and Close button dismisses it
    fireEvent.click(
      screen.getByRole('button', { name: 'View full cover artwork for Kinetic Indie' }),
    );
    expect(screen.getByRole('button', { name: 'Close cover preview' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Close cover preview' }));
    expect(screen.queryByRole('button', { name: 'Close cover preview' })).toBeNull();
  });

  it('ArtistDetailPage matches comma-bearing "Tyler, The Creator", keeps Screening Room above tracks, and renders Sonic Neighbors', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/artist/Tyler%2C%20The%20Creator']}>
          <Routes>
            <Route path="/artist/:name" element={<ArtistDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByRole('heading', { name: 'Tyler, The Creator' })).toBeTruthy();
    expect(screen.getByText('2 curated drops')).toBeTruthy();
    expect(screen.getByText('EARFQUAKE')).toBeTruthy();
    expect(screen.getByText('See You Again')).toBeTruthy();
    // Screening Room stays above the track list
    const screening = screen.getByLabelText('Screening Room appearances');
    const filterInput = screen.getByLabelText('Filter tracks');
    expect(
      Boolean(screening.compareDocumentPosition(filterInput) & Node.DOCUMENT_POSITION_FOLLOWING),
    ).toBe(true);
    // Sonic Neighbors shows Kali Uchis
    const neighbors = screen.getByLabelText('Sonic neighbors');
    expect(neighbors.textContent).toContain('Kali Uchis');
  });

  it('ArtistDetailPage handles literal % in route params without throwing URIError', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/artist/100%25']}>
          <Routes>
            <Route path="/artist/:name" element={<ArtistDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByRole('heading', { name: '100%' })).toBeTruthy();
  });

  it('GenreDetailPage renders mosaic, signature voices, and decade filters', () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter initialEntries={['/genre/Indie%20Rock']}>
          <Routes>
            <Route path="/genre/:name" element={<GenreDetailPage />} />
          </Routes>
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByRole('heading', { name: 'Indie Rock' })).toBeTruthy();
    expect(screen.getByText('5 curated drops')).toBeTruthy();
    expect(screen.getByRole('button', { name: /2000s/i })).toBeTruthy();
  });

  it('makeLegibleAccent lifts dark blues, purples, and near-blacks to WCAG-legible highlights', () => {
    const relLum = (hex: string): number => {
      const clean = hex.replace('#', '');
      const toLin = (c: number) => {
        const s = c / 255;
        return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
      };
      const r = toLin(Number.parseInt(clean.slice(0, 2), 16));
      const g = toLin(Number.parseInt(clean.slice(2, 4), 16));
      const b = toLin(Number.parseInt(clean.slice(4, 6), 16));
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };

    for (const darkHex of ['#3b82f6', '#1e3a8a', '#4c1d95', '#18181b']) {
      const lifted = makeLegibleAccent(darkHex);
      expect(lifted).toMatch(/^#[0-9a-f]{6}$/);
      // Contrast ratio against #0b0d15 (relLum ~ 0.0049) should easily exceed 7:1
      const contrast = (relLum(lifted) + 0.05) / (0.0049 + 0.05);
      expect(contrast).toBeGreaterThan(7);
    }

    expect(makeLegibleAccent('invalid')).toBe('#f6b856');

    const ivoryMixed = mixWithIvory('#3b82f6');
    expect(ivoryMixed).toMatch(/^#[0-9a-f]{6}$/);
    const mixedContrast = (relLum(ivoryMixed) + 0.05) / (0.0049 + 0.05);
    expect(mixedContrast).toBeGreaterThan(12);
  });
});
