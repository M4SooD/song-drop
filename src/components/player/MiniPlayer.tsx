import { Loader2, Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import { useRef } from 'react';
import { getTrackCoverUrl } from '@/data/homeContexts';
import { triggerHaptic } from '@/services/telegram';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';

/**
 * Floating Mini-Player Bar.
 * Guardrail: Swipe-UP opens Fullscreen Studio; NEVER add horizontal swipe-to-skip.
 */
export function MiniPlayer() {
  const track = usePlayerStore((s) => s.queue[s.currentIndex] ?? null);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const isBuffering = usePlayerStore((s) => s.isBuffering);
  const currentTime = usePlayerStore((s) => s.currentTime);
  const duration = usePlayerStore((s) => s.duration);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const nextTrack = usePlayerStore((s) => s.nextTrack);
  const prevTrack = usePlayerStore((s) => s.prevTrack);
  const seek = usePlayerStore((s) => s.seek);
  const openFullscreen = useUiStore((s) => s.openFullscreen);
  const blindMaskedTrackId = useUiStore((s) => s.blindMaskedTrackId);

  const touchStartY = useRef<number | null>(null);

  if (!track) return null;

  const isBlindMasked = blindMaskedTrackId === track.id;
  const remBlind = Math.max(0, 30 - Math.floor(currentTime));
  const displayTitle = isBlindMasked ? 'Blind Listen' : track.title;
  const displayArtist = isBlindMasked ? `Revealing in ${remBlind}s…` : track.artist;
  const displayCover = isBlindMasked ? '/assets/logo.png?v=5' : getTrackCoverUrl(track);
  const pct = duration > 0 ? Math.min(100, (currentTime / duration) * 100) : 0;

  return (
    <section
      aria-label="Mini player"
      onTouchStart={(e) => {
        touchStartY.current = e.touches[0]?.clientY ?? null;
      }}
      onTouchEnd={(e) => {
        if (touchStartY.current === null) return;
        const endY = e.changedTouches[0]?.clientY ?? touchStartY.current;
        const dy = touchStartY.current - endY;
        touchStartY.current = null;
        if (dy > 36) {
          triggerHaptic('light');
          openFullscreen();
        }
      }}
      className="fixed inset-x-2 sm:inset-x-4 bottom-[calc(66px+env(safe-area-inset-bottom))] md:bottom-4 z-40 mx-auto max-w-4xl overflow-hidden rounded-2xl border border-white/12 bg-obsidian-900/94 shadow-2xl backdrop-blur-xl"
    >
      {/* Seekable Top Progress Bar (compositor-only scaleX) */}
      <div
        role="slider"
        tabIndex={0}
        aria-label="Seek audio position"
        aria-valuemin={0}
        aria-valuemax={Math.round(duration || 0)}
        aria-valuenow={Math.round(currentTime || 0)}
        onClick={(e) => {
          const rect = e.currentTarget.getBoundingClientRect();
          const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
          if (duration > 0) seek(ratio * duration);
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowRight') seek(Math.min(duration, currentTime + 5));
          if (e.key === 'ArrowLeft') seek(Math.max(0, currentTime - 5));
        }}
        className="h-1.5 w-full cursor-pointer bg-white/8"
      >
        <div
          className="h-full w-full origin-left bg-gradient-to-r from-amber-gold to-amber-soft transition-transform duration-200 will-change-transform"
          style={{ transform: `scaleX(${Math.max(0, Math.min(1, pct / 100))})` }}
        />
      </div>

      <div
        role="button"
        tabIndex={0}
        onClick={(e) => {
          if (!(e.target as HTMLElement).closest('button')) {
            triggerHaptic('light');
            openFullscreen();
          }
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault();
            triggerHaptic('light');
            openFullscreen();
          }
        }}
        className="flex items-center justify-between gap-3 px-3 py-2 cursor-pointer"
      >
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <img
            src={displayCover}
            width={44}
            height={44}
            decoding="async"
            alt={displayTitle}
            onError={(e) => {
              const img = e.currentTarget;
              if (!img.dataset.fallback) {
                img.dataset.fallback = '1';
                img.src = '/assets/logo.png?v=5';
              }
            }}
            className="h-11 w-11 rounded-xl object-cover flex-shrink-0 border border-white/10 bg-obsidian-800"
          />
          <div className="min-w-0 flex-1">
            <div dir="auto" className="text-xs sm:text-sm font-bold text-white truncate">
              {displayTitle}
            </div>
            <div dir="auto" className="text-[11px] text-slate-400 truncate">
              {displayArtist}
            </div>
          </div>
        </div>

        <div className="flex items-center gap-1 sm:gap-1.5 flex-shrink-0">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              triggerHaptic('light');
              prevTrack();
            }}
            aria-label="Previous track"
            className="inline-flex h-10 w-10 items-center justify-center rounded-full text-slate-300 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
          >
            <SkipBack className="h-4 w-4" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              triggerHaptic('light');
              void togglePlay();
            }}
            aria-label={isPlaying ? 'Pause' : 'Play'}
            className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-matte-ivory text-obsidian-950 hover:bg-white active:scale-95 transition-all cursor-pointer"
          >
            {isBuffering ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : isPlaying ? (
              <Pause className="h-4 w-4 fill-current" aria-hidden="true" />
            ) : (
              <Play className="h-4 w-4 fill-current ml-0.5" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              triggerHaptic('light');
              nextTrack();
            }}
            aria-label="Next track"
            className="inline-flex h-10 w-10 items-center justify-center rounded-full text-slate-300 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
          >
            <SkipForward className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>
      </div>
    </section>
  );
}
