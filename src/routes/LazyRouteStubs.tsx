import { useParams } from 'react-router';

export function VaultPlaceholder() {
  return (
    <section className="rounded-3xl border border-white/10 bg-obsidian-900/70 p-6 text-center space-y-2">
      <h1 className="text-lg font-extrabold text-white">Sound Vault</h1>
      <p className="text-xs text-slate-400">
        45 Listening Rooms, 20 Eras &amp; 656 Visuals — landing in Phase 3 with TanStack Virtual.
      </p>
    </section>
  );
}

export function SearchPlaceholder() {
  return (
    <section className="rounded-3xl border border-white/10 bg-obsidian-900/70 p-6 text-center space-y-2">
      <h1 className="text-lg font-extrabold text-white">Vault Search</h1>
      <p className="text-xs text-slate-400">
        Off-main-thread Web Worker fuzzy search — landing in Phase 3.
      </p>
    </section>
  );
}

export function LibraryPlaceholder() {
  return (
    <section className="rounded-3xl border border-white/10 bg-obsidian-900/70 p-6 text-center space-y-2">
      <h1 className="text-lg font-extrabold text-white">Collector Library</h1>
      <p className="text-xs text-slate-400">
        Liked Songs, Personal Playlists, On Repeat &amp; Offline Vault — landing in Phase 3.
      </p>
    </section>
  );
}

export function DetailPlaceholder({ kind }: { kind: 'playlist' | 'artist' | 'genre' }) {
  const { name } = useParams();
  return (
    <section className="rounded-3xl border border-white/10 bg-obsidian-900/70 p-6 text-center space-y-2">
      <span className="text-[10px] font-mono uppercase tracking-widest text-amber-gold">
        {kind}
      </span>
      <h1 className="text-lg font-extrabold text-white">
        {name ? decodeURIComponent(name) : 'Collection'}
      </h1>
      <p className="text-xs text-slate-400">Virtualized detail view landing in Phase 3.</p>
    </section>
  );
}
