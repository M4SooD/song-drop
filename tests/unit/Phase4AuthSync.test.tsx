import type { UserSyncPayload } from '@shared/types';
import { cleanup, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it } from 'vitest';
import { ProfilePassportSheet } from '@/components/overlays/ProfilePassportSheet';
import { mergeSyncPayloads } from '@/services/cloudSync';
import { useAuthStore } from '@/stores/authStore';
import { useLibraryStore } from '@/stores/libraryStore';
import { useUiStore } from '@/stores/uiStore';

afterEach(() => {
  cleanup();
});

describe('Phase 4 — Cloud Sync Merge & Vinyl Passport ProfileSheet', () => {
  it('merges local and remote sync payloads without losing likes, playlists, or higher play counts', () => {
    const local: UserSyncPayload = {
      favorites: ['t1', 't2'],
      personalPlaylists: [
        { id: 'pl_1', name: 'Old Name', trackIds: ['t1'], createdAt: 10, updatedAt: 100 },
      ],
      dailyStamps: ['2026-12-10'],
      recentPlaylists: ['Jupiter Jazz'],
      tasteProfile: {
        version: 2,
        trackStats: { t1: { plays: 2, lastPlayedAt: 100, skips: 0 } },
        blindReveals: 1,
        dailyStamps: 1,
      },
      updatedAt: 100,
    };
    const remote: UserSyncPayload = {
      favorites: ['t2', 't3'],
      personalPlaylists: [
        { id: 'pl_1', name: 'Updated Name', trackIds: ['t1', 't3'], createdAt: 10, updatedAt: 250 },
        { id: 'pl_2', name: 'Rainy', trackIds: ['t2'], createdAt: 20, updatedAt: 200 },
      ],
      dailyStamps: ['2026-12-11'],
      recentPlaylists: ['Kinetic Indie'],
      tasteProfile: {
        version: 2,
        trackStats: { t1: { plays: 5, lastPlayedAt: 250, skips: 1 } },
        blindReveals: 3,
        dailyStamps: 2,
      },
      updatedAt: 250,
    };

    const merged = mergeSyncPayloads(local, remote);
    expect(merged.favorites).toEqual(['t1', 't2', 't3']);
    expect(merged.dailyStamps).toEqual(['2026-12-10', '2026-12-11']);
    expect(merged.personalPlaylists).toHaveLength(2);
    expect(merged.personalPlaylists.find((p) => p.id === 'pl_1')?.name).toBe('Updated Name');
    expect(merged.tasteProfile.trackStats.t1?.plays).toBe(5);
    expect(merged.tasteProfile.blindReveals).toBe(3);
  });

  it('renders Vinyl Passport ProfileSheet with 1-Tap Telegram Connect CTA for guests', () => {
    useAuthStore.setState({ user: null, sessionToken: null, lastSyncedAt: null });
    useLibraryStore.setState({
      favorites: ['t1', 't2'],
      personalPlaylists: [],
      dailyStamps: ['2026-12-12'],
      recentPlaylists: [],
      recentSearches: [],
      tasteProfile: { version: 2, trackStats: {}, blindReveals: 0, dailyStamps: 1 },
    });
    useUiStore.setState({ profileSheetOpen: true });

    render(
      <MemoryRouter>
        <ProfilePassportSheet />
      </MemoryRouter>,
    );

    expect(screen.getByText(/VINYL PASSPORT/i)).toBeTruthy();
    expect(screen.getByText(/1-Tap Connect with Telegram/i)).toBeTruthy();
    expect(screen.getByText('Export JSON')).toBeTruthy();
  });
});
