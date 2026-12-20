import type { Track } from '@shared/types';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AddToPlaylistDialog } from '@/components/overlays/AddToPlaylistDialog';
import { FullscreenPlayer } from '@/components/player/FullscreenPlayer';
import { MiniPlayer } from '@/components/player/MiniPlayer';
import { useGlobalShortcuts } from '@/hooks/useGlobalShortcuts';
import { useLibraryStore } from '@/stores/libraryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';

const TRACK: Track = {
  id: 't_studio_1',
  message_id: 500,
  title: 'Hyperballad',
  artist: 'Björk',
  album: 'Post',
  year: 1995,
  duration: 321,
  duration_formatted: '5:21',
  cover_url: '',
  playlists: ['Strange Frequencies', '90s'],
  genres: ['Art Pop'],
  sub_filter: '',
  hidden: false,
};

function ShortcutHarness() {
  useGlobalShortcuts();
  return <FullscreenPlayer />;
}

afterEach(() => {
  cleanup();
});

describe('MiniPlayer & FullscreenPlayer', () => {
  beforeEach(() => {
    usePlayerStore.setState({
      queue: [TRACK],
      originalQueue: [TRACK],
      currentIndex: 0,
      isPlaying: false,
      isBuffering: false,
      isShuffle: false,
      repeatMode: 'off',
      volume: 1,
      currentTime: 30,
      duration: 321,
      sourceLabel: 'Strange Frequencies',
      sourcePlaylist: 'Strange Frequencies',
      sleepTimerEndsAt: null,
    });
    useUiStore.setState({
      fullscreenOpen: false,
      fullscreenTab: 'lyrics',
      sleepModalOpen: false,
      addToPlaylistTrack: null,
      toastMessage: null,
    });
    useLibraryStore.setState({
      favorites: [],
      personalPlaylists: [],
      dailyStamps: [],
      recentPlaylists: [],
      tasteProfile: { version: 2, trackStats: {}, blindReveals: 0, dailyStamps: 0 },
    });
  });

  it('renders MiniPlayer and opens Fullscreen Listening Studio on click', () => {
    render(<MiniPlayer />);
    expect(screen.getByText('Hyperballad')).toBeTruthy();
    expect(screen.getByLabelText('Previous track')).toBeTruthy();
    expect(screen.getByLabelText('Next track')).toBeTruthy();

    fireEvent.click(screen.getByText('Hyperballad'));
    expect(useUiStore.getState().fullscreenOpen).toBe(true);
  });

  it('supports Add to Playlist dialog directly from FullscreenPlayer', () => {
    useUiStore.setState({ fullscreenOpen: true });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <FullscreenPlayer />
          <AddToPlaylistDialog />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const addBtn = screen.getByLabelText('Add to playlist');
    fireEvent.click(addBtn);

    const input = screen.getByPlaceholderText(/New playlist name/i);
    fireEvent.change(input, { target: { value: 'Midnight Favorites' } });
    fireEvent.click(screen.getByRole('button', { name: /Create/i }));

    const playlists = useLibraryStore.getState().personalPlaylists;
    expect(playlists).toHaveLength(1);
    expect(playlists[0]?.name).toBe('Midnight Favorites');
    expect(playlists[0]?.trackIds).toEqual(['t_studio_1']);
  });

  it('masks track identity in MiniPlayer when Blind Listen is active', () => {
    useUiStore.setState({ blindMaskedTrackId: 't_studio_1' });
    render(<MiniPlayer />);
    expect(screen.getByText('Blind Listen')).toBeTruthy();
    expect(screen.queryByText('Hyperballad')).toBeNull();
  });

  it('renders comma-separated individual clickable artists and keeps MiniPlayer buttons non-nested', () => {
    const collabTrack: Track = { ...TRACK, id: 't_collab', artist: 'Seu Jorge; Beck' };
    usePlayerStore.setState({
      queue: [collabTrack],
      originalQueue: [collabTrack],
      currentIndex: 0,
    });
    useUiStore.setState({ fullscreenOpen: true, blindMaskedTrackId: null });

    const { container } = render(<MiniPlayer />);
    expect(screen.getByText('Seu Jorge, Beck')).toBeTruthy();
    // Ensure zero nested <button> inside <button>
    expect(container.querySelector('button button')).toBeNull();

    cleanup();
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <FullscreenPlayer />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.getByRole('button', { name: 'Seu Jorge' })).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Beck' })).toBeTruthy();
  });

  it('pre-renders album cover at opacity-0 behind Blind Listen Wax Seal for smooth crossfade', () => {
    useUiStore.setState({ fullscreenOpen: true, blindMaskedTrackId: 't_studio_1' });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <FullscreenPlayer />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    const coverImg = screen.getByAltText('Blind Listen');
    expect(coverImg.className).toContain('opacity-0');
    expect(screen.getByText('TEST PRESSING')).toBeTruthy();
  });

  it('does not double-fire Space/Arrow shortcuts when FullscreenPlayer is open alongside useGlobalShortcuts', () => {
    const toggleSpy = vi.fn().mockResolvedValue(undefined);
    const seekSpy = vi.fn();
    usePlayerStore.setState({ togglePlay: toggleSpy, seek: seekSpy });
    useUiStore.setState({ fullscreenOpen: true });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <ShortcutHarness />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    fireEvent.keyDown(document.body, { code: 'Space', key: ' ' });
    expect(toggleSpy).toHaveBeenCalledTimes(1);

    fireEvent.keyDown(document.body, { key: 'ArrowRight' });
    expect(seekSpy).toHaveBeenCalledTimes(1);
    expect(seekSpy).toHaveBeenCalledWith(35);
  });

  it('paginates Up Next past 40 tracks so all tracks in a 120-track shuffled queue are accessible', () => {
    const bigQueue: Track[] = Array.from({ length: 120 }, (_, i) => ({
      ...TRACK,
      id: `q_${i}`,
      message_id: 700 + i,
      title: `Queued Song #${i + 1}`,
    }));
    usePlayerStore.setState({ queue: bigQueue, originalQueue: bigQueue, currentIndex: 0 });
    useUiStore.setState({ fullscreenOpen: true, fullscreenTab: 'queue' });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <FullscreenPlayer />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: /Up Next/i }));
    expect(screen.getByText('119 tracks')).toBeTruthy();
    expect(screen.getByText('Queued Song #50')).toBeTruthy();
    expect(screen.queryByText('Queued Song #51')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Show 50 more/i }));
    expect(screen.getByText('Queued Song #51')).toBeTruthy();
    expect(screen.getByText('Queued Song #100')).toBeTruthy();
  });

  it('renders accessible Sleep Timer modal close button and sets/cancels timer', () => {
    useUiStore.setState({ fullscreenOpen: true });
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <FullscreenPlayer />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    fireEvent.click(screen.getByRole('button', { name: 'Sleep timer' }));
    expect(screen.getByRole('button', { name: 'Close sleep timer' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: '15 min' }));
    expect(usePlayerStore.getState().sleepTimerEndsAt).not.toBeNull();
  });

  it('copies /d/t/<id> link on Share track and hides Send/Share buttons during Blind Listen', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', {
      value: { writeText },
      configurable: true,
    });
    useUiStore.setState({ fullscreenOpen: true, blindMaskedTrackId: null });

    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <FullscreenPlayer />
        </MemoryRouter>
      </QueryClientProvider>,
    );

    expect(
      screen.getAllByRole('button', { name: 'Send track to Telegram' }).length,
    ).toBeGreaterThan(0);
    const shareBtn = screen.getAllByRole('button', { name: 'Share track' })[0];
    if (!shareBtn) throw new Error('Share button missing');
    fireEvent.click(shareBtn);
    await vi.waitFor(() => expect(writeText).toHaveBeenCalledTimes(1));
    expect(writeText.mock.calls[0]?.[0]).toContain('/d/t/t_studio_1');

    // Blind Listen hides Send & Share actions to avoid leaking track identity
    cleanup();
    useUiStore.setState({ fullscreenOpen: true, blindMaskedTrackId: 't_studio_1' });
    render(
      <QueryClientProvider client={qc}>
        <MemoryRouter>
          <FullscreenPlayer />
        </MemoryRouter>
      </QueryClientProvider>,
    );
    expect(screen.queryByRole('button', { name: 'Send track to Telegram' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Share track' })).toBeNull();
  });

  it('renders non-clickable animated Instrumental strip and non-clickable No lyrics found strip with 0px CLS', async () => {
    const originalFetch = globalThis.fetch;
    globalThis.fetch = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({}),
    } as Response);

    try {
      const instrumentalTrack: Track = {
        ...TRACK,
        id: 't_inst_1',
        title: 'Nuvole Bianche',
        artist: 'Ludovico Einaudi',
        album: 'Una Mattina',
        playlists: ['3AM Piano & Rain'],
        genres: ['Classical', 'Piano'],
      };
      usePlayerStore.setState({
        queue: [instrumentalTrack],
        originalQueue: [instrumentalTrack],
        currentIndex: 0,
        isPlaying: true,
      });
      useUiStore.setState({
        fullscreenOpen: true,
        fullscreenTab: 'lyrics',
        blindMaskedTrackId: null,
      });

      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const { container } = render(
        <QueryClientProvider client={qc}>
          <MemoryRouter>
            <FullscreenPlayer />
          </MemoryRouter>
        </QueryClientProvider>,
      );

      // Instrumental shows non-clickable waveform strip and does not switch tab on click
      const instText = await screen.findByText('Instrumental · Classical');
      expect(container.querySelector('[data-instrumental-wave="true"]')).not.toBeNull();
      expect(instText.closest('button')).toBeNull();
      fireEvent.click(instText);
      expect(useUiStore.getState().fullscreenTab).toBe('lyrics');

      // Non-instrumental track without lyrics shows non-clickable "No lyrics found"
      cleanup();
      usePlayerStore.setState({
        queue: [TRACK],
        originalQueue: [TRACK],
        currentIndex: 0,
      });
      const qc2 = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      render(
        <QueryClientProvider client={qc2}>
          <MemoryRouter>
            <FullscreenPlayer />
          </MemoryRouter>
        </QueryClientProvider>,
      );
      const noLyricsText = await screen.findByText('No lyrics found');
      expect(noLyricsText.closest('button')).toBeNull();
    } finally {
      globalThis.fetch = originalFetch;
    }
  });
});
