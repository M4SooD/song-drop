import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { describe, expect, it, vi } from 'vitest';
import { App } from '@/App';

vi.mock('@/services/catalogClient', () => ({
  fetchBootCatalog: vi.fn().mockResolvedValue({
    v: 3,
    is_boot: 1,
    tracks: [
      {
        id: 'track_1',
        message_id: 1,
        title: 'Wash Off',
        artist: 'Foals',
        album: 'Everything Not Saved',
        year: 2019,
        duration: 271,
        duration_formatted: '4:31',
        cover_url: '',
        playlists: ['Kinetic Indie'],
        genres: ['Indie Rock'],
        sub_filter: '',
        hidden: false,
      },
    ],
    all_artists: [],
    daily_ids: ['track_1'],
    playlists: { 'Kinetic Indie': 1 },
    genres: {},
    years: {},
    playlist_config: {},
    collections: {},
  }),
  fetchFullCatalog: vi.fn().mockResolvedValue({
    v: 3,
    tracks: [],
    all_artists: [],
    daily_ids: [],
    playlists: {},
    genres: {},
    years: {},
    playlist_config: {},
    collections: {},
  }),
}));

describe('<App /> Phase 1 boot shell', () => {
  it('renders The Song Drop v2 shell and hydrates boot catalog', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter>
          <App />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(screen.getByRole('heading', { name: /The Song Drop v2/i })).toBeTruthy();
    expect(await screen.findByText(/tracks hydrated/i)).toBeTruthy();
  });
});
