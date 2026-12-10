import { useQuery } from '@tanstack/react-query';
import { Disc3 } from 'lucide-react';
import { Route, Routes } from 'react-router';
import { fetchBootCatalog, fetchFullCatalog } from '@/services/catalogClient';

function Phase1BootShell() {
  const bootQuery = useQuery({
    queryKey: ['catalog', 'boot'],
    queryFn: fetchBootCatalog,
  });

  const fullQuery = useQuery({
    queryKey: ['catalog', 'full'],
    queryFn: fetchFullCatalog,
    enabled: Boolean(bootQuery.data?.is_boot),
  });

  const catalog = fullQuery.data ?? bootQuery.data;

  return (
    <main className="min-h-screen bg-obsidian-950 text-ivory-bright flex flex-col items-center justify-center p-6">
      <div className="max-w-md w-full rounded-3xl border border-white/10 bg-obsidian-900/90 p-6 space-y-3 text-center">
        <div className="inline-flex items-center justify-center w-12 h-12 rounded-2xl bg-amber-gold/15 text-amber-gold mx-auto">
          <Disc3 className="w-6 h-6" aria-hidden="true" />
        </div>
        <h1 className="text-xl font-extrabold tracking-tight">The Song Drop v2</h1>
        <p className="text-xs text-slate-400">
          React 19 · TypeScript · Vite 6 · Tailwind v4 · React Router v7 · Zustand · TanStack Query
          · Web Worker
        </p>
        <div className="pt-2 text-xs font-mono text-amber-soft">
          {catalog
            ? `${catalog.tracks.length.toLocaleString()} tracks hydrated (${catalog.is_boot ? 'boot.json fast-path' : 'full catalog ready'})`
            : 'Hydrating catalog in Web Worker…'}
        </div>
      </div>
    </main>
  );
}

export function App() {
  return (
    <Routes>
      <Route path="*" element={<Phase1BootShell />} />
    </Routes>
  );
}
