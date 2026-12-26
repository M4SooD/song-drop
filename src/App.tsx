import {
  Component,
  type ErrorInfo,
  lazy,
  type ReactNode,
  Suspense,
  useEffect,
  useState,
} from 'react';
import { Route, Routes, useLocation, useNavigationType } from 'react-router';
import { AppShell } from '@/components/layout/AppShell';
import { useDeepLinkTrack, useSealedDrop } from '@/hooks/useDeepLinkTrack';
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
const SealedDropOverlay = lazy(() =>
  import('@/components/overlays/SealedDropOverlay').then((m) => ({
    default: m.SealedDropOverlay,
  })),
);
const AdminPage = lazy(() => import('@/routes/AdminPage').then((m) => ({ default: m.AdminPage })));
const NotFoundPage = lazy(() =>
  import('@/routes/NotFoundPage').then((m) => ({ default: m.NotFoundPage })),
);
const VaultPage = lazy(() => import('@/routes/VaultPage').then((m) => ({ default: m.VaultPage })));
const SearchPage = lazy(() =>
  import('@/routes/SearchPage').then((m) => ({ default: m.SearchPage })),
);
const LibraryPage = lazy(() =>
  import('@/routes/LibraryPage').then((m) => ({ default: m.LibraryPage })),
);
const PlaylistDetailPage = lazy(() =>
  import('@/routes/PlaylistDetailPage').then((m) => ({ default: m.PlaylistDetailPage })),
);
const ArtistDetailPage = lazy(() =>
  import('@/routes/ArtistDetailPage').then((m) => ({ default: m.ArtistDetailPage })),
);
const GenreDetailPage = lazy(() =>
  import('@/routes/GenreDetailPage').then((m) => ({ default: m.GenreDetailPage })),
);

function RouteFallback() {
  return <div className="h-48 rounded-3xl bg-white/5 animate-pulse" />;
}

function ScrollToTop() {
  const { pathname } = useLocation();
  const navigationType = useNavigationType();
  useEffect(() => {
    if (pathname && navigationType !== 'POP') window.scrollTo(0, 0);
  }, [pathname, navigationType]);
  return null;
}

/** Idle-warm MiniPlayer, global shortcuts, and PWA lifecycle after first paint (without competing for LCP) */
function useIdleWarmPlayer(hasActiveTrack: boolean) {
  useEffect(() => {
    let disposed = false;
    let cleanupPwa: (() => void) | undefined;
    let cleanupShortcuts: (() => void) | undefined;
    const warm = () => {
      if (disposed) return;
      audioEngine.syncOfflineIds();
      void import('@/components/player/MiniPlayer').catch(() => {});
      void import('@/hooks/useGlobalShortcuts')
        .then(({ registerGlobalShortcuts }) => {
          if (!disposed) cleanupShortcuts = registerGlobalShortcuts();
        })
        .catch(() => {});
      void import('@/services/pwa')
        .then(({ initPwaLifecycle }) => {
          if (!disposed)
            cleanupPwa = initPwaLifecycle((msg) => useUiStore.getState().showToast(msg));
        })
        .catch(() => {});
    };

    const ric = typeof window !== 'undefined' ? window.requestIdleCallback : undefined;
    const idleId = ric ? ric(warm, { timeout: 1500 }) : undefined;
    const timerId = ric ? undefined : setTimeout(warm, 900);

    return () => {
      disposed = true;
      if (idleId !== undefined) window.cancelIdleCallback?.(idleId);
      if (timerId !== undefined) clearTimeout(timerId);
      cleanupPwa?.();
      cleanupShortcuts?.();
    };
  }, []);

  useEffect(() => {
    if (!hasActiveTrack) return;
    void import('@/components/player/FullscreenPlayer').catch(() => {});
  }, [hasActiveTrack]);
}

class RouteErrorBoundary extends Component<{ children: ReactNode }, { hasError: boolean }> {
  state = { hasError: false };

  static getDerivedStateFromError(): { hasError: boolean } {
    return { hasError: true };
  }

  componentDidCatch(error: Error, _info: ErrorInfo): void {
    console.error('[RouteErrorBoundary]', error);
    // Auto-recover once if a stale lazy chunk 404s right after a new deploy
    const msg = error?.message || '';
    if (
      typeof window !== 'undefined' &&
      /Failed to fetch dynamically imported module|Importing a module script failed|text\/html/i.test(
        msg,
      ) &&
      !sessionStorage.getItem('sd_chunk_reload')
    ) {
      sessionStorage.setItem('sd_chunk_reload', '1');
      window.location.reload();
    }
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

function LazyOverlay({ children }: { children: ReactNode }) {
  return (
    <RouteErrorBoundary>
      <Suspense fallback={null}>{children}</Suspense>
    </RouteErrorBoundary>
  );
}

export function App() {
  const { pathname } = useLocation();
  useDeepLinkTrack();
  useEffect(() => {
    try {
      sessionStorage.removeItem('sd_chunk_reload');
    } catch {
      // Ignore storage access errors in restricted contexts
    }
  }, []);
  const hasActiveTrack = usePlayerStore((s) => s.currentIndex >= 0 && s.queue.length > 0);
  useIdleWarmPlayer(hasActiveTrack);
  const fullscreenOpen = useUiStore((s) => s.fullscreenOpen);
  const cinemaOpen = useUiStore((s) => s.cinema.open);
  const [cinemaEverOpened, setCinemaEverOpened] = useState(false);
  useEffect(() => {
    if (cinemaOpen) setCinemaEverOpened(true);
  }, [cinemaOpen]);
  const hasAddToPlaylist = useUiStore((s) => Boolean(s.addToPlaylistTrack));
  const profileSheetOpen = useUiStore((s) => s.profileSheetOpen);
  const hasSealedDrop = Boolean(useSealedDrop());

  return (
    <>
      <ScrollToTop />
      <AppShell>
        <RouteErrorBoundary key={pathname}>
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
              <Route path="*" element={<NotFoundPage />} />
            </Routes>
          </Suspense>
        </RouteErrorBoundary>
      </AppShell>

      {hasActiveTrack && (
        <LazyOverlay>
          <MiniPlayer />
        </LazyOverlay>
      )}

      {fullscreenOpen && (
        <LazyOverlay>
          <FullscreenPlayer />
        </LazyOverlay>
      )}

      {(cinemaOpen || cinemaEverOpened) && (
        <LazyOverlay>
          <CinemaModal />
        </LazyOverlay>
      )}

      {hasAddToPlaylist && (
        <LazyOverlay>
          <AddToPlaylistDialog />
        </LazyOverlay>
      )}

      {profileSheetOpen && (
        <LazyOverlay>
          <ProfilePassportSheet />
        </LazyOverlay>
      )}

      {hasSealedDrop && (
        <LazyOverlay>
          <SealedDropOverlay />
        </LazyOverlay>
      )}
    </>
  );
}
