import { Component, type ErrorInfo, lazy, type ReactNode, Suspense, useEffect } from 'react';
import { Route, Routes, useLocation } from 'react-router';
import { AppShell } from '@/components/layout/AppShell';
import { useDeepLinkTrack } from '@/hooks/useDeepLinkTrack';
import { useGlobalShortcuts } from '@/hooks/useGlobalShortcuts';
import { HomePage } from '@/routes/HomePage';
import { audioEngine } from '@/services/audioEngine';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';

const MiniPlayer = lazy(() =>
  import('@/components/player/MiniPlayer').then((m) => ({ default: m.MiniPlayer })),
);

const FullscreenPlayer = lazy(() =>
  import('@/components/player/FullscreenPlayer').then((m) => ({ default: m.FullscreenPlayer })),
);
const CinemaModal = lazy(() =>
  import('@/components/overlays/CinemaModal').then((m) => ({ default: m.CinemaModal })),
);
const AddToPlaylistDialog = lazy(() =>
  import('@/components/overlays/AddToPlaylistDialog').then((m) => ({
    default: m.AddToPlaylistDialog,
  })),
);
const ProfilePassportSheet = lazy(() =>
  import('@/components/overlays/ProfilePassportSheet').then((m) => ({
    default: m.ProfilePassportSheet,
  })),
);
const AdminPage = lazy(() => import('@/routes/AdminPage').then((m) => ({ default: m.AdminPage })));
const VaultPage = lazy(() => import('@/routes/VaultPage').then((m) => ({ default: m.VaultPage })));
const SearchPage = lazy(() =>
  import('@/routes/SearchPage').then((m) => ({ default: m.SearchPage })),
);
const LibraryPage = lazy(() =>
  import('@/routes/LibraryPage').then((m) => ({ default: m.LibraryPage })),
);
const PlaylistDetailPage = lazy(() =>
  import('@/routes/DetailPages').then((m) => ({ default: m.PlaylistDetailPage })),
);
const ArtistDetailPage = lazy(() =>
  import('@/routes/DetailPages').then((m) => ({ default: m.ArtistDetailPage })),
);
const GenreDetailPage = lazy(() =>
  import('@/routes/DetailPages').then((m) => ({ default: m.GenreDetailPage })),
);

function RouteFallback() {
  return <div className="h-48 rounded-3xl bg-white/5 animate-pulse" />;
}

function ScrollToTop() {
  const { pathname } = useLocation();
  useEffect(() => {
    if (pathname) window.scrollTo(0, 0);
  }, [pathname]);
  return null;
}

function FullscreenFallback() {
  return (
    <div
      role="status"
      aria-live="polite"
      aria-label="Loading player"
      className="fixed inset-0 z-[70] flex items-center justify-center bg-obsidian-950/95 backdrop-blur-2xl"
    >
      <div className="h-10 w-10 rounded-full border-2 border-amber-gold/30 border-t-amber-gold animate-spin" />
    </div>
  );
}

/** Idle-warm MiniPlayer, Hero engine, and FullscreenPlayer chunks right after first paint */
function useIdleWarmPlayer(hasActiveTrack: boolean) {
  useEffect(() => {
    const t = setTimeout(() => {
      audioEngine.syncOfflineIds();
      void import('@/components/player/MiniPlayer').catch(() => {});
      void import('@/services/heroSessionEngine').catch(() => {});
    }, 650);
    return () => clearTimeout(t);
  }, []);

  useEffect(() => {
    if (!hasActiveTrack) return;
    // Warm FullscreenPlayer immediately once a track is active so tapping MiniPlayer opens in <50ms
    void import('@/components/player/FullscreenPlayer').catch(() => {});
  }, [hasActiveTrack]);
}

class RouteErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean }> {
  state = { hasError: false };

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Handled by fallback UI
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="rounded-3xl border border-white/10 bg-obsidian-900/90 p-8 text-center space-y-3">
          <p className="text-sm font-bold text-white">Connection hiccup while loading this view.</p>
          <button
            type="button"
            onClick={() => {
              this.setState({ hasError: false });
              window.location.reload();
            }}
            className="inline-flex items-center rounded-full bg-matte-ivory px-4 py-2 text-xs font-extrabold text-obsidian-950 hover:bg-amber-gold transition-colors cursor-pointer"
          >
            Reload View
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

export function App() {
  useGlobalShortcuts();
  useDeepLinkTrack();
  const hasActiveTrack = usePlayerStore((s) => s.currentIndex >= 0 && s.queue.length > 0);
  useIdleWarmPlayer(hasActiveTrack);
  const fullscreenOpen = useUiStore((s) => s.fullscreenOpen);
  const cinemaOpen = useUiStore((s) => s.cinema.open);
  const hasAddToPlaylist = useUiStore((s) => Boolean(s.addToPlaylistTrack));
  const profileSheetOpen = useUiStore((s) => s.profileSheetOpen);

  return (
    <>
      <ScrollToTop />
      <AppShell>
        <RouteErrorBoundary>
          <Suspense fallback={<RouteFallback />}>
            <Routes>
              <Route path="/" element={<HomePage />} />
              <Route path="/vault" element={<VaultPage />} />
              <Route path="/search" element={<SearchPage />} />
              <Route path="/library" element={<LibraryPage />} />
              <Route path="/playlist/:name" element={<PlaylistDetailPage />} />
              <Route path="/artist/:name" element={<ArtistDetailPage />} />
              <Route path="/genre/:name" element={<GenreDetailPage />} />
              <Route path="/admin" element={<AdminPage />} />
              <Route path="*" element={<HomePage />} />
            </Routes>
          </Suspense>
        </RouteErrorBoundary>
      </AppShell>

      {hasActiveTrack && (
        <Suspense fallback={null}>
          <MiniPlayer />
        </Suspense>
      )}

      {fullscreenOpen && (
        <RouteErrorBoundary>
          <Suspense fallback={<FullscreenFallback />}>
            <FullscreenPlayer />
          </Suspense>
        </RouteErrorBoundary>
      )}

      {cinemaOpen && (
        <Suspense fallback={null}>
          <CinemaModal />
        </Suspense>
      )}

      {hasAddToPlaylist && (
        <Suspense fallback={null}>
          <AddToPlaylistDialog />
        </Suspense>
      )}

      {profileSheetOpen && (
        <Suspense fallback={null}>
          <ProfilePassportSheet />
        </Suspense>
      )}
    </>
  );
}
