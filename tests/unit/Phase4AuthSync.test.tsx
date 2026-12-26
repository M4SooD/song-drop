import type { UserSyncPayload } from '@shared/types';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProfilePassportSheet } from '@/components/overlays/ProfilePassportSheet';
import { mergeSyncPayloads } from '@/services/cloudSync';
import type { BeforeInstallPromptEvent } from '@/services/pwa';
import { useAuthStore } from '@/stores/authStore';
import { useLibraryStore } from '@/stores/libraryStore';
import { useUiStore } from '@/stores/uiStore';

function renderPassportSheet() {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={queryClient}>
      <MemoryRouter>
        <ProfilePassportSheet />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

afterEach(() => {
  window.__sdInstallPrompt = null;
  delete (window as { Telegram?: unknown }).Telegram;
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

    renderPassportSheet();

    expect(screen.getByText(/VINYL PASSPORT/i)).toBeTruthy();
    expect(screen.getByText(/1-Tap Connect with Telegram/i)).toBeTruthy();
    expect(screen.getByText('Export JSON')).toBeTruthy();
  });

  it('shows 1-tap PWA install card outside Telegram when beforeinstallprompt is captured and hides it in Telegram Mini App', async () => {
    const promptFn = vi.fn().mockResolvedValue(undefined);
    window.__sdInstallPrompt = {
      prompt: promptFn,
      userChoice: Promise.resolve({ outcome: 'accepted', platform: 'web' }),
    } as unknown as BeforeInstallPromptEvent;

    useAuthStore.setState({ user: null, sessionToken: null, lastSyncedAt: null });
    useUiStore.setState({ profileSheetOpen: true });

    const { unmount } = renderPassportSheet();

    expect(screen.getByText('Install Song Drop App')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Install' }));
    await waitFor(() => expect(promptFn).toHaveBeenCalledTimes(1));
    unmount();

    // Re-set prompt and simulate Telegram Mini App context -> PWA card must stay hidden
    window.__sdInstallPrompt = {
      prompt: vi.fn().mockResolvedValue(undefined),
      userChoice: Promise.resolve({ outcome: 'dismissed', platform: 'web' }),
    } as unknown as BeforeInstallPromptEvent;
    (window as { Telegram?: { WebApp?: { initData?: string } } }).Telegram = {
      WebApp: { initData: 'user=123' },
    };

    renderPassportSheet();
    expect(screen.queryByText('Install Song Drop App')).toBeNull();
  });
});
