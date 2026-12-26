import { Lock, RefreshCw, ShieldCheck } from 'lucide-react';
import { useState } from 'react';
import { useCatalog } from '@/hooks/useCatalog';
import { useAuthStore } from '@/stores/authStore';
import { useUiStore } from '@/stores/uiStore';

/**
 * Isolated Lazy-Loaded Curator Admin Console (/admin).
 * Never downloaded by regular listeners unless they navigate to /admin.
 */
export function AdminPage() {
  const { catalog } = useCatalog();
  const showToast = useUiStore((s) => s.showToast);

  const [secret, setSecret] = useState(() => sessionStorage.getItem('poabm_admin_secret') ?? '');
  const [unlocked, setUnlocked] = useState(false);
  const [loading, setLoading] = useState(false);
  const [overrideCount, setOverrideCount] = useState(0);
  const [newTrackCount, setNewTrackCount] = useState(0);

  const verifyAdmin = async (pass: string) => {
    setLoading(true);
    try {
      const res = await fetch('/api/admin', {
        headers: { 'X-Admin-Secret': pass },
      });
      if (!res.ok) {
        showToast('Invalid curator passcode');
        return;
      }
      const data = (await res.json()) as {
        catalog_overrides?: { track_overrides?: Record<string, unknown> };
        new_tracks?: unknown[];
      };
      sessionStorage.setItem('poabm_admin_secret', pass);
      setOverrideCount(Object.keys(data.catalog_overrides?.track_overrides ?? {}).length);
      setNewTrackCount((data.new_tracks ?? []).length);
      useAuthStore.getState().setIsAdmin(true);
      setUnlocked(true);
      showToast('Curator Console unlocked');
    } catch {
      showToast('Admin API unreachable');
    } finally {
      setLoading(false);
    }
  };

  if (!unlocked) {
    return (
      <section className="mx-auto max-w-sm rounded-3xl border border-white/10 bg-obsidian-900/90 p-6 space-y-4">
        <div className="flex items-center gap-2.5">
          <span className="inline-flex h-10 w-10 items-center justify-center rounded-2xl bg-amber-gold/15 text-amber-gold">
            <Lock className="h-5 w-5" aria-hidden="true" />
          </span>
          <div>
            <h1 className="text-base font-black text-white">Curator Console</h1>
            <p className="text-[11px] text-slate-400">Cloudflare Workers KV Admin</p>
          </div>
        </div>
        <form
          onSubmit={(e) => {
            e.preventDefault();
            if (secret.trim()) void verifyAdmin(secret.trim());
          }}
          className="space-y-3"
        >
          <input
            type="password"
            value={secret}
            onChange={(e) => setSecret(e.target.value)}
            aria-label="Admin access secret"
            placeholder="Enter admin passcode…"
            className="w-full rounded-xl border border-white/12 bg-white/5 px-3.5 py-2.5 text-base sm:text-sm text-white placeholder:text-slate-500 focus:border-amber-gold/50 focus:outline-none"
          />
          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-xl bg-matte-ivory py-2.5 text-xs font-extrabold text-obsidian-950 hover:bg-white disabled:opacity-50 cursor-pointer"
          >
            {loading ? 'Verifying…' : 'Unlock Console'}
          </button>
        </form>
      </section>
    );
  }

  return (
    <section className="space-y-5">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-amber-gold" aria-hidden="true" />
          <h1 className="text-xl font-black text-white">Curator Console</h1>
        </div>
        <button
          type="button"
          onClick={() => void verifyAdmin(secret)}
          className="inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-white/5 px-3 py-1.5 text-xs font-bold text-slate-200 hover:bg-white/10 cursor-pointer"
        >
          <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Refresh KV</span>
        </button>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
          <div className="text-lg font-black text-white">
            {(catalog?.tracks.length ?? 0).toLocaleString()}
          </div>
          <div className="text-[11px] text-slate-400">Hydrated Tracks</div>
        </div>
        <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
          <div className="text-lg font-black text-amber-gold">
            {Object.keys(catalog?.playlists ?? {}).length}
          </div>
          <div className="text-[11px] text-slate-400">Rooms &amp; Eras</div>
        </div>
        <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
          <div className="text-lg font-black text-white">{overrideCount}</div>
          <div className="text-[11px] text-slate-400">KV Overrides</div>
        </div>
        <div className="rounded-2xl border border-white/10 bg-white/[0.03] p-4">
          <div className="text-lg font-black text-white">{newTrackCount}</div>
          <div className="text-[11px] text-slate-400">KV Pending Tracks</div>
        </div>
      </div>
    </section>
  );
}
