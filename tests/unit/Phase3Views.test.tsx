import type { HydratedCatalog } from '@shared/types';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlaylistDetailPage } from '@/routes/DetailPages';
import { LibraryPage } from '@/routes/LibraryPage';
import { SearchPage } from '@/routes/SearchPage';
import { VaultPage } from '@/routes/VaultPage';
import { useLibraryStore } from '@/stores/libraryStore';

const MOCK_CATALOG: HydratedCatalog = {
  v: 3,
  tracks: [
    {
      id: 't1',
      message_id: 1,
      title: 'Wash Off',
      artist: 'Foals',
      album: 'Everything Not Saved',
      year: 2019,
      duration: 271,
      duration_formatted: '4:31',
      cover_url: '',
      playlists: ['Kinetic Indie', '2019'],
      genres: ['Indie Rock'],
      playlist_subfilters: { 'Kinetic Indie': 'Arena & Anthemic Indie' },
      sub_filter: 'Arena & Anthemic Indie',
      hidden: false,
    },
    {
      id: 't2',
      message_id: 2,
      title: 'Spanish Sahara',
      artist: 'Foals',
      album: 'Total Life Forever',
      year: 2010,
      duration: 410,
      duration_formatted: '6:50',
      cover_url: '',
      playlists: ['Kinetic Indie', '2010'],
      genres: ['Indie Rock'],
      playlist_subfilters: { 'Kinetic Indie': '2010s Alt-Indie' },
      sub_filter: '2010s Alt-Indie',
      hidden: false,
    },
  ],
  all_artists: [{ name: 'Foals', count: 2, img: '' }],
  daily_ids: ['t1'],
  playlists: { 'Kinetic Indie': 2, '2019': 1, '2010': 1 },
  genres: { 'Indie Rock': { count: 2, desc: 'Guitar-driven indie anthems' } },
  years: { '2019': 1, '2010': 1 },
  playlist_config: {
    'Kinetic Indie': {
      cover: '/assets/covers/kinetic_indie.jpg',
      desc: 'Kinetic guitars',
      color: '#f6b856',
    },
    '2019': { cover: '/assets/covers/2019.jpg', desc: '2019 Era', color: '#1e293b' },
  },
  collections: {
    'The Riff Drops': { tagline: 'Guitars & Indie', playlists: ['Kinetic Indie'] },
  },
};

vi.mock('@/hooks/useCatalog', () => ({
  useCatalog: () => ({ catalog: MOCK_CATALOG, isLoading: false, isFullReady: true }),
}));

vi.mock('@/hooks/useVisuals', () => ({
  useVisuals: () => ({ data: { live: [], videos: [] }, isLoading: false }),
}));

afterEach(() => {
  cleanup();
});

function wrap(ui: React.ReactNode, initialPath = '/') {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={qc}>
      <MemoryRouter initialEntries={[initialPath]}>{ui}</MemoryRouter>
    </QueryClientProvider>,
  );
}

describe('Phase 3 Views (Vault, Detail, Search, Library)', () => {
  it('renders unified 3-tab VaultPage with Rooms chapters, collection taglines, and Grid toggle', () => {
    wrap(<VaultPage />);
    expect(screen.getByRole('heading', { name: /Sound Vault/i })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Rooms' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Eras' })).toBeTruthy();
    expect(screen.getByRole('tab', { name: 'Visuals' })).toBeTruthy();
    expect(screen.getByText('The Riff Drops')).toBeTruthy();
    expect(screen.getByText('Guitars & Indie')).toBeTruthy();
    expect(screen.getAllByRole('button', { name: /Open Kinetic Indie/i }).length).toBeGreaterThan(
      0,
    );

    // Switching to flat Grid view still renders all rooms
    fireEvent.click(screen.getByRole('button', { name: /All rooms grid view/i }));
    expect(screen.getAllByRole('button', { name: /Open Kinetic Indie/i }).length).toBeGreaterThan(
      0,
    );

    // Searching by artist or track title surfaces matching rooms
    const roomSearch = screen.getByLabelText('Filter listening rooms');
    fireEvent.change(roomSearch, { target: { value: 'Foals' } });
    expect(screen.getAllByRole('button', { name: /Open Kinetic Indie/i }).length).toBeGreaterThan(
      0,
    );
    fireEvent.change(roomSearch, { target: { value: 'Spanish Sahara' } });
    expect(screen.getAllByRole('button', { name: /Open Kinetic Indie/i }).length).toBeGreaterThan(
      0,
    );
  });

  it('renders PlaylistDetailPage with sub-filter pills and virtualized tracks', () => {
    wrap(
      <Routes>
        <Route path="/playlist/:name" element={<PlaylistDetailPage />} />
      </Routes>,
      '/playlist/Kinetic%20Indie',
    );
    expect(screen.getByRole('heading', { name: 'Kinetic Indie' })).toBeTruthy();
    expect(screen.getByText('Wash Off')).toBeTruthy();
    expect(screen.getByText('Spanish Sahara')).toBeTruthy();

    // Filter by sub-filter pill
    fireEvent.click(screen.getByRole('button', { name: /Arena & Anthemic Indie/i }));
    expect(screen.getByText('Wash Off')).toBeTruthy();
    expect(screen.queryByText('Spanish Sahara')).toBeNull();
  });

  it('renders SearchPage with Sonic Compass, Genre browse grid, Top Result, and worker search', async () => {
    wrap(<SearchPage />);
    expect(screen.getByText('Sonic Compass')).toBeTruthy();
    expect(screen.getByText('Browse by Genre')).toBeTruthy();
    expect(screen.getByText('Indie Rock')).toBeTruthy();

    const input = screen.getByLabelText(/Search tracks, artists/i);
    fireEvent.change(input, { target: { value: 'Wash Off' } });
    const hits = await screen.findAllByText('Wash Off');
    expect(hits.length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('Top Track')).toBeTruthy();
  });

  it('renders LibraryPage with Pinned Rooms, Liked tracks, and safe personal crate creation', () => {
    useLibraryStore.setState({
      favorites: ['t1'],
      pinnedRooms: ['Kinetic Indie'],
      personalPlaylists: [],
      dailyStamps: [],
      recentPlaylists: [],
      recentSearches: [],
      tasteProfile: { version: 2, trackStats: {}, blindReveals: 0, dailyStamps: 0 },
    });
    wrap(<LibraryPage />);
    expect(screen.getByRole('heading', { name: /Collector Library/i })).toBeTruthy();
    expect(screen.getByText('Pinned Rooms')).toBeTruthy();
    expect(screen.getByRole('button', { name: /Open Kinetic Indie/i })).toBeTruthy();
    expect(screen.getByText('Wash Off')).toBeTruthy();
  });
});
