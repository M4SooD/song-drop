import { Pause, Play } from 'lucide-react';
import { memo, useSyncExternalStore } from 'react';
import { useNavigate } from 'react-router';
import {
  getPlaylistCoverThumbUrl,
  getPlaylistCoverUrl,
  handleCoverImageError,
} from '@/data/homeContexts';
import { triggerHaptic } from '@/services/telegram';

type CoverArtistMap = Record<string, string | readonly string[]>;
let cachedCoverArtists: CoverArtistMap | null = null;
let coverArtistsPromise: Promise<CoverArtistMap> | null = null;
const coverListeners = new Set<() => void>();

function loadCoverArtists(): void {
  if (cachedCoverArtists || coverArtistsPromise) return;
  coverArtistsPromise = import('@/data/playlistCoverArtists')
    .then((m) => {
      cachedCoverArtists = m.PLAYLIST_COVER_ARTISTS;
      for (const cb of coverListeners) cb();
      return cachedCoverArtists;
    })
    .catch(() => ({}));
}

function subscribeCoverArtists(cb: () => void): () => void {
  coverListeners.add(cb);
  loadCoverArtists();
  return () => {
    coverListeners.delete(cb);
  };
}

function getCoverArtistsSnapshot(): CoverArtistMap | null {
  return cachedCoverArtists;
}

interface RoomCardProps {
  name: string;
  count: number;
  cover?: string;
  isSpinning: boolean;
  eager?: boolean;
  compact?: boolean;
  fluid?: boolean;
  onOpen: () => void;
  onPlay: () => void;
}

/**
 * Boutique Full-Bleed Option A Room Card.
 * - Zero nested interactive elements (WCAG 4.1.2 stretched-button scoped to the sleeve box).
 * - Top-right frosted glass Play/Pause trigger so bottom-left cover typography is NEVER covered.
 * - Restores clickable "Feat. <Artist>" credit beneath the cover art.
 */
export const RoomCard = memo(function RoomCard({
  name,
  count,
  cover,
  isSpinning,
  eager = false,
  compact = false,
  fluid = false,
  onOpen,
  onPlay,
}: RoomCardProps) {
  const navigate = useNavigate();
  const thumbUrl = getPlaylistCoverThumbUrl(cover);
  const fullUrl = getPlaylistCoverUrl(cover);
  const artistMap = useSyncExternalStore(
    subscribeCoverArtists,
    getCoverArtistsSnapshot,
    getCoverArtistsSnapshot,
  );

  const rawFeat = artistMap?.[name];
  const featuredArtists = !rawFeat ? [] : typeof rawFeat === 'string' ? [rawFeat] : rawFeat;

  return (
    <article
      className={`group text-left space-y-1.5 ${
        fluid ? 'w-full min-w-0' : `flex-shrink-0 ${compact ? 'w-28 sm:w-32' : 'w-36 sm:w-44'}`
      }`}
    >
      <div
        className={`relative aspect-square overflow-hidden rounded-2xl border bg-obsidian-800 transition-all duration-300 ${
          isSpinning
            ? 'border-amber-gold/55 shadow-[0_10px_28px_rgba(0,0,0,0.55),0_0_24px_rgba(246,184,86,0.24)]'
            : 'border-white/10 shadow-[0_10px_28px_rgba(0,0,0,0.52)] group-hover:border-white/25'
        }`}
      >
        <img
          loading={eager ? 'eager' : 'lazy'}
          fetchPriority="auto"
          decoding="async"
          width={400}
          height={400}
          src={thumbUrl}
          alt={name}
          onError={(e) => handleCoverImageError(e.currentTarget, fullUrl)}
          className="h-full w-full object-cover transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] group-hover:scale-[1.035]"
        />
        {/* Inner specular sleeve edge keeps dark covers crisp on Warm Obsidian */}
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute inset-0 z-10 rounded-2xl ring-1 ring-inset transition-colors duration-300 ${
            isSpinning ? 'ring-amber-gold/50' : 'ring-white/[0.12] group-hover:ring-white/[0.22]'
          }`}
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
            <span className="text-[10px] leading-none font-mono font-bold uppercase tracking-wider text-amber-gold">
              Spinning
            </span>
          </div>
        )}

        {/* Full-sleeve open button (scoped strictly to sleeve box so Feat. link below stays independent) */}
        <button
          type="button"
          onClick={onOpen}
          aria-label={`Open ${name} (${count} tracks)`}
          className="absolute inset-0 z-10 rounded-2xl cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-amber-gold/80"
        />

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

      {/* Editorial "Feat. <Artist>" clickable cover credit (fixed 20px height for zero CLS & WCAG AA contrast) */}
      <div className="h-5 flex items-center gap-1 px-0.5 text-[11px] leading-none text-slate-400 min-w-0 max-w-full overflow-hidden">
        {featuredArtists.length > 0 && (
          <>
            <span className="text-slate-400 font-medium flex-shrink-0">Feat.</span>
            <div className="min-w-0 flex-1 flex items-center overflow-hidden">
              {featuredArtists.map((artist, i) => (
                <span key={artist} className="inline-flex items-center min-w-0 max-w-full">
                  {i > 0 && <span className="text-slate-400 mx-0.5 flex-shrink-0">&amp;</span>}
                  <button
                    type="button"
                    title={artist}
                    aria-label={`View artist ${artist}`}
                    onClick={() => {
                      triggerHaptic('light');
                      navigate(`/artist/${encodeURIComponent(artist)}`);
                    }}
                    className="block min-w-0 max-w-full truncate py-1 font-semibold text-slate-300 hover:text-amber-gold transition-colors cursor-pointer"
                  >
                    {artist}
                  </button>
                </span>
              ))}
            </div>
          </>
        )}
      </div>
    </article>
  );
});
