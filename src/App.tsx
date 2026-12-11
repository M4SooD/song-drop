import { lazy, Suspense } from 'react';
import { Route, Routes } from 'react-router';
import { AppShell } from '@/components/layout/AppShell';
import { MiniPlayer } from '@/components/player/MiniPlayer';
import { useGlobalShortcuts } from '@/hooks/useGlobalShortcuts';
import { HomePage } from '@/routes/HomePage';
import { useUiStore } from '@/stores/uiStore';

const FullscreenPlayer = lazy(() =>
  import('@/components/player/FullscreenPlayer').then((m) => ({ default: m.FullscreenPlayer })),
);
const CinemaModal = lazy(() =>
  import('@/components/overlays/CinemaModal').then((m) => ({ default: m.CinemaModal })),
);
const VaultPlaceholder = lazy(() =>
  import('@/routes/LazyRouteStubs').then((m) => ({ default: m.VaultPlaceholder })),
);
const SearchPlaceholder = lazy(() =>
  import('@/routes/LazyRouteStubs').then((m) => ({ default: m.SearchPlaceholder })),
);
const LibraryPlaceholder = lazy(() =>
  import('@/routes/LazyRouteStubs').then((m) => ({ default: m.LibraryPlaceholder })),
);
const DetailPlaceholder = lazy(() =>
  import('@/routes/LazyRouteStubs').then((m) => ({ default: m.DetailPlaceholder })),
);

function RouteFallback() {
  return <div className="h-48 rounded-3xl bg-white/5 animate-pulse" />;
}

export function App() {
  useGlobalShortcuts();
  const fullscreenOpen = useUiStore((s) => s.fullscreenOpen);
  const cinemaOpen = useUiStore((s) => s.cinema.open);

  return (
    <AppShell>
      <Suspense fallback={<RouteFallback />}>
        <Routes>
          <Route path="/" element={<HomePage />} />
          <Route path="/vault" element={<VaultPlaceholder />} />
          <Route path="/search" element={<SearchPlaceholder />} />
          <Route path="/library" element={<LibraryPlaceholder />} />
          <Route path="/playlist/:name" element={<DetailPlaceholder kind="playlist" />} />
          <Route path="/artist/:name" element={<DetailPlaceholder kind="artist" />} />
          <Route path="/genre/:name" element={<DetailPlaceholder kind="genre" />} />
          <Route path="*" element={<HomePage />} />
        </Routes>
      </Suspense>

      <MiniPlayer />

      {fullscreenOpen && (
        <Suspense fallback={null}>
          <FullscreenPlayer />
        </Suspense>
      )}

      {cinemaOpen && (
        <Suspense fallback={null}>
          <CinemaModal />
        </Suspense>
      )}
    </AppShell>
  );
}
