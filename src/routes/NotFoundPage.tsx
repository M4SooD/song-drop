import { Disc3, Home } from 'lucide-react';
import { useNavigate } from 'react-router';

export function NotFoundPage() {
  const navigate = useNavigate();

  return (
    <section className="mx-auto my-8 max-w-md rounded-3xl border border-white/10 bg-obsidian-900/80 p-8 text-center space-y-5">
      <div className="mx-auto inline-flex h-14 w-14 items-center justify-center rounded-2xl border border-amber-gold/30 bg-amber-gold/10 text-amber-gold">
        <Disc3 className="h-7 w-7" aria-hidden="true" />
      </div>
      <div className="space-y-1.5">
        <p className="text-[11px] font-mono font-bold uppercase tracking-[0.22em] text-amber-gold/80">
          404 · SIDE B MISSING
        </p>
        <h1 className="text-xl font-black tracking-tight text-white">
          This pressing isn&apos;t in the vault
        </h1>
        <p className="text-xs leading-relaxed text-slate-400">
          The route you requested doesn&apos;t exist or may have moved.
        </p>
      </div>
      <div className="flex flex-col sm:flex-row items-center justify-center gap-2.5 pt-1">
        <button
          type="button"
          onClick={() => navigate('/')}
          className="inline-flex min-h-[42px] w-full sm:w-auto items-center justify-center gap-2 rounded-full bg-matte-ivory px-5 text-xs font-extrabold text-obsidian-950 hover:bg-amber-gold transition-colors cursor-pointer"
        >
          <Home className="h-3.5 w-3.5" aria-hidden="true" />
          <span>Return Home</span>
        </button>
        <button
          type="button"
          onClick={() => navigate('/vault')}
          className="inline-flex min-h-[42px] w-full sm:w-auto items-center justify-center gap-2 rounded-full border border-white/12 bg-white/5 px-5 text-xs font-bold text-slate-200 hover:bg-white/10 transition-colors cursor-pointer"
        >
          <span>Explore Sound Vault</span>
        </button>
      </div>
    </section>
  );
}
