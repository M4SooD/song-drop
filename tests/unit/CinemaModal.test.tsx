import type { VisualItem } from '@shared/types';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { CinemaModal } from '@/components/overlays/CinemaModal';
import { useUiStore } from '@/stores/uiStore';

vi.mock('@/hooks/useCatalog', () => ({
  useCatalog: () => ({ catalog: null, isLoading: false, isFullReady: true }),
}));

const VIDEOS: VisualItem[] = [
  { id: 'vid_1', t: 'Radiohead - Present Tense', d: '5:27', g: 'Indie & Alt' },
  { id: 'vid_2', t: 'Jungle - Back On 74', d: '3:01', g: 'Pop & Electronic' },
  { id: 'vid_3', t: 'Muse - Hysteria', d: '3:47', g: 'Rock & Metal' },
];

describe('CinemaModal — Persistent YT.Player, Next-Track & Minimize Perf', () => {
  let lastEvents: {
    onReady?: (e: { target: unknown }) => void;
    onStateChange?: (e: { data: number; target: unknown }) => void;
    onError?: (e: { data: number; target: unknown }) => void;
  } | null = null;
  let mockPlayer: {
    playVideo: ReturnType<typeof vi.fn>;
    pauseVideo: ReturnType<typeof vi.fn>;
    mute: ReturnType<typeof vi.fn>;
    unMute: ReturnType<typeof vi.fn>;
    isMuted: ReturnType<typeof vi.fn>;
    seekTo: ReturnType<typeof vi.fn>;
    loadVideoById: ReturnType<typeof vi.fn>;
    getCurrentTime: ReturnType<typeof vi.fn>;
    getDuration: ReturnType<typeof vi.fn>;
    destroy: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    lastEvents = null;
    mockPlayer = {
      playVideo: vi.fn(),
      pauseVideo: vi.fn(),
      mute: vi.fn(),
      unMute: vi.fn(),
      isMuted: vi.fn(() => false),
      seekTo: vi.fn(),
      loadVideoById: vi.fn(),
      getCurrentTime: vi.fn(() => 12),
      getDuration: vi.fn(() => 200),
      destroy: vi.fn(),
    };

    class MockYTPlayer {
      constructor(_el: unknown, opts: { events?: typeof lastEvents }) {
        lastEvents = opts.events ?? null;
        Object.assign(this, mockPlayer);
      }
    }

    (window as { YT?: unknown }).YT = { Player: MockYTPlayer };
    useUiStore.setState({
      toastMessage: null,
      cinema: {
        open: true,
        minimized: false,
        items: VIDEOS,
        originalItems: VIDEOS,
        index: 0,
        category: 'live',
        shuffled: false,
        activeGenre: null,
      },
    });
  });

  afterEach(() => {
    cleanup();
    delete (window as { YT?: unknown }).YT;
    vi.restoreAllMocks();
  });

  it('reuses persistent YT.Player across Next clicks and keeps onStateChange auto-advance alive', async () => {
    render(
      <MemoryRouter>
        <CinemaModal />
      </MemoryRouter>,
    );

    await act(async () => {
      await Promise.resolve();
    });

    expect(lastEvents).toBeTruthy();
    act(() => {
      lastEvents?.onReady?.({ target: mockPlayer });
    });

    // Click Next screening -> loads vid_2 on same player without destroying it
    fireEvent.click(screen.getByRole('button', { name: 'Next screening' }));
    expect(mockPlayer.loadVideoById).toHaveBeenCalledWith('vid_2');
    expect(mockPlayer.destroy).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Jungle - Back On 74' })).toBeTruthy();

    // Ended event (0) MUST still auto-advance after switching tracks
    act(() => {
      lastEvents?.onStateChange?.({ data: 0, target: mockPlayer });
    });
    expect(useUiStore.getState().cinema.index).toBe(2);
    expect(mockPlayer.loadVideoById).toHaveBeenCalledWith('vid_3');
  });

  it('skips unavailable videos on YT onError without hanging on spinner', async () => {
    render(
      <MemoryRouter>
        <CinemaModal />
      </MemoryRouter>,
    );

    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      lastEvents?.onReady?.({ target: mockPlayer });
      lastEvents?.onError?.({ data: 150, target: mockPlayer });
    });

    expect(useUiStore.getState().cinema.index).toBe(1);
    expect(useUiStore.getState().toastMessage).toContain('Skipping to next');
  });

  it('minimizes and expands without destroying YT.Player or animating layout properties (no transition-all)', async () => {
    render(
      <MemoryRouter>
        <CinemaModal />
      </MemoryRouter>,
    );

    await act(async () => {
      await Promise.resolve();
    });

    const dialog = screen.getByRole('dialog');
    expect(dialog.className).not.toContain('transition-all');

    fireEvent.click(screen.getByRole('button', { name: 'Minimize to corner mini-player' }));
    expect(useUiStore.getState().cinema.minimized).toBe(true);
    expect(mockPlayer.destroy).not.toHaveBeenCalled();

    const expandButtons = screen.getAllByRole('button', { name: 'Expand video player' });
    fireEvent.click(expandButtons[expandButtons.length - 1] as HTMLElement);
    expect(useUiStore.getState().cinema.minimized).toBe(false);
    expect(mockPlayer.destroy).not.toHaveBeenCalled();
  });

  it('does not flash Paused · Tap to Resume on transient YT pause event during Next switch, but shows it on manual pause', async () => {
    render(
      <MemoryRouter>
        <CinemaModal />
      </MemoryRouter>,
    );

    await act(async () => {
      await Promise.resolve();
    });

    act(() => {
      lastEvents?.onReady?.({ target: mockPlayer });
      lastEvents?.onStateChange?.({ data: 1, target: mockPlayer });
    });

    const pauseCurtain = () =>
      screen.getByText('Paused · Tap to Resume').closest('[aria-hidden]') as HTMLElement;

    expect(pauseCurtain().getAttribute('aria-hidden')).toBe('true');

    // Click Next -> triggers loadVideoById; transient YT PAUSED (2) must be ignored
    fireEvent.click(screen.getByRole('button', { name: 'Next screening' }));
    act(() => {
      lastEvents?.onStateChange?.({ data: 2, target: mockPlayer });
    });
    expect(pauseCurtain().getAttribute('aria-hidden')).toBe('true');

    // Video starts playing (1)
    act(() => {
      lastEvents?.onStateChange?.({ data: 1, target: mockPlayer });
    });
    expect(pauseCurtain().getAttribute('aria-hidden')).toBe('true');

    // Manual pause click MUST show the pause curtain immediately
    const pauseButtons = screen.getAllByRole('button', { name: 'Pause video' });
    fireEvent.click(pauseButtons[0] as HTMLElement);
    expect(pauseCurtain().getAttribute('aria-hidden')).toBe('false');
  });
});
