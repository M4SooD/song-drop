import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { App } from '@/App';
import { usePlayerStore } from '@/stores/playerStore';

vi.mock('@/services/catalogClient', () => {
  const mockCatalog = {
    v: 3,
    is_boot: 1,
    tracks: [
      {
        id: 'track_1',
        message_id: 101,
        title: 'Wash Off',
        artist: 'Foals',
        album: 'Everything Not Saved',
        year: 2019,
        duration: 271,
        duration_formatted: '4:31',
        cover_url: '',
        playlists: ['Kinetic Indie', '2019'],
        genres: ['Indie Rock'],
        sub_filter: '',
        hidden: false,
      },
      {
        id: 'track_2',
        message_id: 102,
        title: 'Rockit',
        artist: 'Gorillaz',
        album: 'D-Sides',
        year: 2007,
        duration: 213,
        duration_formatted: '3:33',
        cover_url: '',
        playlists: ['Indie Euphoria', '2000s'],
        genres: ['Indie Dance & Pop-Rock'],
        sub_filter: '',
        hidden: false,
      },
    ],
    all_artists: [],
    daily_ids: ['track_2'],
    playlists: { 'Kinetic Indie': 120, 'Indie Euphoria': 85, '2019': 40, '2000s': 90 },
    genres: { 'Indie Rock': { count: 120 } },
    years: { '2019': 40, '2007': 90 },
    playlist_config: {
      'Kinetic Indie': { cover: '/assets/covers/kinetic_indie.jpg', desc: '', color: '#f6b856' },
      'Indie Euphoria': { cover: '/assets/covers/indie_euphoria.jpg', desc: '', color: '#f6b856' },
      '2019': { cover: '/assets/covers/2019.jpg', desc: '', color: '#1e293b' },
      '2000s': { cover: '/assets/covers/2000s.jpg', desc: '', color: '#1e293b' },
    },
    collections: {},
  };
  return {
    fetchBootCatalog: vi.fn().mockResolvedValue(mockCatalog),
    fetchFullCatalog: vi.fn().mockResolvedValue({ ...mockCatalog, is_boot: 0 }),
  };
});

afterEach(() => {
  cleanup();
});

describe('<App /> Phase 2 HomePage & Navigation', () => {
  it('renders AppShell, Hero Spotlight, Daily Pressing liner-note credits, Fresh Drops, and Blind Listen', async () => {
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    render(
      <QueryClientProvider client={queryClient}>
        <MemoryRouter initialEntries={['/']}>
          <App />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(await screen.findByText(/THE DAILY PRESSING/i)).toBeTruthy();
    expect(screen.getAllByText('Rockit').length).toBeGreaterThan(0);
    expect(screen.getByText('ROOM')).toBeTruthy();
    expect(screen.getByText('YEAR')).toBeTruthy();
    expect(screen.getByText('GENRE')).toBeTruthy();
    expect(screen.getByText('Fresh Drops')).toBeTruthy();
    expect(await screen.findByText('Blind Listen', undefined, { timeout: 3000 })).toBeTruthy();

    // Switching context pill updates Hero heading
    const focusTab = screen.getByRole('tab', { name: /Deep Focus/i });
    fireEvent.click(focusTab);
    expect(screen.getByRole('heading', { name: /Deep Code & Focus/i })).toBeTruthy();

    // Keyboard ArrowRight transfers selection and focus to Coffee & Calm
    fireEvent.keyDown(focusTab, { key: 'ArrowRight' });
    const coffeeTab = screen.getByRole('tab', { name: /Coffee & Calm/i });
    expect(coffeeTab.getAttribute('aria-selected')).toBe('true');
    expect(document.activeElement).toBe(coffeeTab);

    // Blind Listen uses h2 heading (no h1->h3 skip)
    expect(screen.getByRole('heading', { level: 2, name: /Blind Listen/i })).toBeTruthy();

    // Fresh Drops isolated favorite toggle updates aria-pressed cleanly
    const likeBtn = screen.getByRole('button', { name: /Like Wash Off/i });
    expect(likeBtn.getAttribute('aria-pressed')).toBe('false');
    fireEvent.click(likeBtn);
    expect(likeBtn.getAttribute('aria-pressed')).toBe('true');

    // Fresh Drops click loads track into playerStore cleanly
    const playFresh = screen.getByRole('button', { name: /Play Wash Off by Foals/i });
    fireEvent.click(playFresh);
    const ps = usePlayerStore.getState();
    expect(ps.queue[ps.currentIndex]?.id).toBe('track_1');
    expect(ps.sourceLabel).toBe('Fresh Drops');
  });
});
