import { Pause, Play } from 'lucide-react';
import { getPlaylistCoverThumbUrl, getPlaylistCoverUrl } from '@/data/homeContexts';

interface RoomCardProps {
  name: string;
  count: number;
  cover?: string;
  isSpinning: boolean;
  eager?: boolean;
  compact?: boolean;
  onOpen: () => void;
  onPlay: () => void;
}

/**
 * Boutique Full-Bleed Option A Room Card.
 * - Zero nested interactive elements (WCAG 4.1.2 stretched-button sibling pattern).
 * - Top-right frosted glass Play/Pause trigger so bottom-left cover typography is NEVER covered.
 * - Live Active Spinning state (amber border, frosted SPINNING + EQ pill, Pause toggle).
 */
export function RoomCard({
  name,
  count,
  cover,
  isSpinning,
  eager = false,
  compact = false,
  onOpen,
  onPlay,
}: RoomCardProps) {
  const thumbUrl = getPlaylistCoverThumbUrl(cover);
  const fullUrl = getPlaylistCoverUrl(cover);

  return (
    <article
      className={`group relative flex-shrink-0 text-left ${
        compact ? 'w-28 sm:w-32' : 'w-36 sm:w-44'
      }`}
    >
      <div
        className={`relative aspect-square overflow-hidden rounded-2xl border bg-obsidian-800 transition-all duration-300 ${
          isSpinning
            ? 'border-amber-gold/55 shadow-[0_0_24px_rgba(246,184,86,0.22)]'
            : 'border-white/10 group-hover:border-white/25'
        }`}
      >
        <img
          loading={eager ? 'eager' : 'lazy'}
          fetchPriority={eager ? 'high' : 'auto'}
          decoding="async"
          width={400}
          height={400}
          src={thumbUrl}
          alt={name}
          onError={(e) => {
            const img = e.currentTarget;
            if (!img.dataset.fallback) {
              img.dataset.fallback = '1';
              img.src = fullUrl;
            }
          }}
          className="h-full w-full object-cover transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-105"
        />

        {/* Active Spinning frosted pill (top-left) */}
        {isSpinning && (
          <div className="pointer-events-none absolute top-2 left-2 z-10 inline-flex items-center gap-1.5 rounded-full border border-amber-gold/40 bg-obsidian-950/80 px-2 py-0.5 backdrop-blur-md">
            <span aria-hidden="true" className="inline-flex items-end gap-[2px] h-2.5">
              <span
                className="mini-eq-bar w-[2px] h-full rounded-full bg-amber-gold"
                style={{ animationDelay: '0ms' }}
              />
              <span
                className="mini-eq-bar w-[2px] h-full rounded-full bg-amber-gold"
                style={{ animationDelay: '180ms' }}
              />
              <span
                className="mini-eq-bar w-[2px] h-full rounded-full bg-amber-gold"
                style={{ animationDelay: '340ms' }}
              />
            </span>
            <span className="text-[8.5px] font-mono font-bold uppercase tracking-widest text-amber-gold">
              Spinning
            </span>
          </div>
        )}

        {/* Top-right frosted glass Play/Pause button (never overlaps bottom-left cover typography!) */}
        <button
          type="button"
          onClick={onPlay}
          aria-label={isSpinning ? `Pause ${name}` : `Play ${name}`}
          className={`absolute top-2 right-2 z-20 inline-flex items-center justify-center rounded-full backdrop-blur-md transition-all cursor-pointer before:content-[''] before:absolute before:-inset-1.5 ${
            compact ? 'h-7 w-7' : 'h-8 w-8 sm:h-9 sm:w-9'
          } ${
            isSpinning
              ? 'bg-amber-gold text-obsidian-950 border border-amber-gold shadow-lg opacity-100'
              : 'bg-obsidian-950/70 text-ivory-bright border border-white/20 shadow-lg opacity-90 [@media(hover:hover)]:opacity-0 [@media(hover:hover)]:group-hover:opacity-100 [@media(hover:hover)]:group-focus-within:opacity-100 hover:bg-amber-gold hover:text-obsidian-950 hover:border-amber-gold'
          }`}
        >
          {isSpinning ? (
            <Pause className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
          ) : (
            <Play className="h-3.5 w-3.5 fill-current ml-0.5" aria-hidden="true" />
          )}
        </button>
      </div>

      {/* Stretched primary open button (sits below z-20 Play trigger via ::after) */}
      <button
        type="button"
        onClick={onOpen}
        aria-label={`Open ${name} (${count} tracks)`}
        className="mt-1.5 block w-full px-0.5 text-left cursor-pointer after:content-[''] after:absolute after:inset-0 after:z-10 rounded-xl focus-visible:outline-none"
      >
        <div
          dir="auto"
          className={`text-xs font-bold truncate transition-colors ${
            isSpinning ? 'text-amber-gold' : 'text-white group-hover:text-amber-gold'
          }`}
        >
          {name}
        </div>
        <div className="text-[10px] text-slate-400 mt-0.5 tabular-nums">{count} tracks</div>
      </button>
    </article>
  );
}
