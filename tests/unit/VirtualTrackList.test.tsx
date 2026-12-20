import type { Track } from '@shared/types';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { VirtualTrackList } from '@/components/lists/VirtualTrackList';
import { useLibraryStore } from '@/stores/libraryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';

const TRACKS: Track[] = [
  {
    id: 'vt1',
    message_id: 1,
    title: 'EARFQUAKE',
    artist: 'Tyler, The Creator',
    album: 'IGOR',
    year: 2019,
    duration: 190,
    duration_formatted: '3:10',
    cover_url: '',
    playlists: ['Poetic & Nocturnal Rap'],
    genres: ['Hip-Hop'],
    sub_filter: '',
    hidden: false,
  },
  {
    id: 'vt2',
    message_id: 2,
    title: 'After Hours',
    artist: 'The Weeknd',
    album: 'After Hours',
    year: 2020,
    duration: 361,
    duration_formatted: '6:01',
    cover_url: '',
    playlists: ['Velvet Soul & R&B'],
    genres: ['R&B'],
    sub_filter: '',
    hidden: false,
  },
];

afterEach(() => {
  cleanup();
});

describe('VirtualTrackList', () => {
  beforeEach(() => {
    usePlayerStore.setState({
      queue: [],
      originalQueue: [],
      currentIndex: -1,
      isPlaying: false,
      currentTime: 0,
      duration: 0,
    });
    useLibraryStore.setState({ favorites: [] });
    useUiStore.setState({ addToPlaylistTrack: null, toastMessage: null });
  });

  it('renders comma-artist links intact, zero nested buttons, and triggers Play, Play Next & Like', () => {
    const { container } = render(
      <MemoryRouter>
        <VirtualTrackList tracks={TRACKS} sourceLabel="Test Room" sourcePlaylist="Test Room" />
      </MemoryRouter>,
    );

    expect(container.querySelector('button button')).toBeNull();
    expect(screen.getByRole('button', { name: 'Tyler, The Creator' })).toBeTruthy();

    // Play track 1
    fireEvent.click(screen.getByRole('button', { name: 'Play EARFQUAKE by Tyler, The Creator' }));
    expect(usePlayerStore.getState().queue[0]?.id).toBe('vt1');

    // Play Next track 2
    fireEvent.click(screen.getByRole('button', { name: 'Play After Hours next' }));
    expect(usePlayerStore.getState().queue.map((t) => t.id)).toEqual(['vt1', 'vt2']);

    // Like track 1
    const likeBtn = screen.getByRole('button', { name: 'Like EARFQUAKE' });
    fireEvent.click(likeBtn);
    expect(useLibraryStore.getState().favorites).toContain('vt1');
    expect(screen.getByRole('button', { name: 'Unlike EARFQUAKE' })).toBeTruthy();
  });

  it('renders emptyMessage and Reset filter action when tracks are empty', () => {
    let resetCalled = false;
    render(
      <MemoryRouter>
        <VirtualTrackList
          tracks={[]}
          emptyMessage="Nothing here"
          onEmptyReset={() => {
            resetCalled = true;
          }}
        />
      </MemoryRouter>,
    );

    expect(screen.getByText('Nothing here')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Reset filter' }));
    expect(resetCalled).toBe(true);
  });
});
