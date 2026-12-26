import { Loader2, Pause, Play, SkipBack, SkipForward } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { FALLBACK_COVER, getTrackCoverUrl } from '@/data/homeContexts';
import { triggerHaptic } from '@/services/telegram';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';
import {
  applyCoverAccentToRoot,
  extractCoverAccentFromImage,
  getCachedCoverAccent,
  resetCoverAccentToDefault,
} from '@/utils/coverColor';
import { formatArtistList } from '@/workers/catalogEngine';

/**
 * Isolated 4Hz progress + buffered bar leaf component so MiniPlayer artwork,
 * text, and transport buttons stay at 0 re-renders/sec during playback.
 */
function MiniProgressBar({ locked = false }: { locked?: boolean }) {
  const currentTime = usePlayerStore((s) => s.currentTime);
  const duration = usePlayerStore((s) => s.duration);
  const seek = usePlayerStore((s) => s.seek);

  const playRatio = duration > 0 ? Math.max(0, Math.min(1, currentTime / duration)) : 0;

  return (
    <div
      role="slider"
      tabIndex={locked ? -1 : 0}
      aria-label={locked ? 'Seeking locked during Blind Listen' : 'Seek audio position'}
      aria-disabled={locked}
      aria-valuemin={0}
      aria-valuemax={Math.round(duration || 0)}
      aria-valuenow={Math.round(currentTime || 0)}
      onClick={(e) => {
        if (locked) return;
        const rect = e.currentTarget.getBoundingClientRect();
        const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width));
        if (duration > 0) seek(ratio * duration);
      }}
      onKeyDown={(e) => {
        if (locked) return;
        if (e.key === 'ArrowRight') seek(Math.min(duration, currentTime + 5));
        if (e.key === 'ArrowLeft') seek(Math.max(0, currentTime - 5));
      }}
      className={`relative h-1 w-full bg-white/10 overflow-hidden before:content-[''] before:absolute before:-inset-y-2 before:inset-x-0 ${
        locked ? 'cursor-default' : 'cursor-pointer'
      }`}
    >
      {/* Played progress bar tinted with cover accent */}
      <div
        className="absolute inset-0 origin-left transition-transform duration-200 will-change-transform"
        style={{
          background: 'var(--player-accent)',
          transform: `scaleX(${playRatio})`,
        }}
      />
    </div>
  );
}

/**
 * Persistent floating Mini-Player.
 * Respects user guardrail: swipe-UP opens Fullscreen Player, NO horizontal swipe-to-skip.
 */
export function MiniPlayer() {
  const track = usePlayerStore((s) => s.queue[s.currentIndex] ?? null);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const isBuffering = usePlayerStore((s) => s.isBuffering);
  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const nextTrack = usePlayerStore((s) => s.nextTrack);
  const prevTrack = usePlayerStore((s) => s.prevTrack);

  const fullscreenOpen = useUiStore((s) => s.fullscreenOpen);
  const openFullscreen = useUiStore((s) => s.openFullscreen);
  const blindMaskedTrackId = useUiStore((s) => s.blindMaskedTrackId);

  const barRef = useRef<HTMLDivElement | null>(null);
  const thumbRef = useRef<HTMLImageElement | null>(null);
  const touchStartY = useRef<number | null>(null);
  const rafId = useRef<number | null>(null);

  const isBlindMasked = Boolean(track && blindMaskedTrackId === track.id);

  // Clean up any pending rAF on unmount
  useEffect(
    () => () => {
      if (rafId.current) cancelAnimationFrame(rafId.current);
    },
    [],
  );

  // Sync dynamic cover accent immediately from cache (or reset for Blind Listen)
  useEffect(() => {
    if (thumbRef.current) {
      delete thumbRef.current.dataset.fallback;
    }
    if (!track || isBlindMasked) {
      resetCoverAccentToDefault();
      return;
    }
    const cached = getCachedCoverAccent(track.id);
    if (cached) {
      applyCoverAccentToRoot(cached);
    } else if (thumbRef.current?.complete && thumbRef.current.naturalWidth > 0) {
      applyCoverAccentToRoot(extractCoverAccentFromImage(track.id, thumbRef.current));
    }
  }, [track, isBlindMasked]);

  if (!track) return null;

  const displayTitle = isBlindMasked ? 'Blind Listen' : track.title;
  const displayArtist = isBlindMasked
    ? 'Unmarked Pressing · Spinning…'
    : formatArtistList(track.artist);
  const displayCover = isBlindMasked ? FALLBACK_COVER : getTrackCoverUrl(track);

  const resetTouchLift = () => {
    touchStartY.current = null;
    if (rafId.current) {
      cancelAnimationFrame(rafId.current);
      rafId.current = null;
    }
    if (barRef.current) {
      barRef.current.style.transition = '';
      barRef.current.style.transform = '';
    }
  };

  return (
    <div
      ref={barRef}
      onTouchStart={(e) => {
        if ((e.target as HTMLElement).closest('[data-mini-transport], [role="slider"]')) return;
        touchStartY.current = e.touches[0]?.clientY ?? null;
        if (barRef.current) barRef.current.style.transition = 'none';
      }}
      onTouchMove={(e) => {
        if (touchStartY.current === null) return;
        const curY = e.touches[0]?.clientY ?? touchStartY.current;
        const dy = touchStartY.current - curY;
        if (dy > 4 && barRef.current) {
          const lift = Math.min(14, dy * 0.28);
          if (rafId.current) cancelAnimationFrame(rafId.current);
          rafId.current = requestAnimationFrame(() => {
            if (barRef.current) {
              barRef.current.style.transform = `translate3d(0, -${lift.toFixed(1)}px, 0)`;
            }
          });
        }
      }}
      onTouchEnd={(e) => {
        const endY = e.changedTouches[0]?.clientY ?? null;
        const startY = touchStartY.current;
        resetTouchLift();
        if (startY !== null && endY !== null && startY - endY > 34) {
          triggerHaptic('light');
          openFullscreen();
        }
      }}
      onTouchCancel={resetTouchLift}
      style={{
        borderColor: 'rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.24)',
      }}
      className={`fixed inset-x-2 sm:inset-x-4 bottom-[calc(66px+env(safe-area-inset-bottom))] md:bottom-4 z-40 mx-auto max-w-4xl overflow-hidden rounded-2xl border bg-obsidian-900/95 shadow-[0_14px_40px_rgba(0,0,0,0.65)] backdrop-blur-xl transition-[transform,opacity] duration-300 ease-[cubic-bezier(0.22,1,0.36,1)] ${
        fullscreenOpen
          ? 'opacity-0 translate-y-3 scale-[0.97] pointer-events-none'
          : 'opacity-100 translate-y-0 scale-100'
      }`}
    >
      <MiniProgressBar locked={isBlindMasked} />

      <div className="flex items-center justify-between gap-3 px-3 py-2">
        <button
          type="button"
          aria-label={`Open fullscreen player for ${displayTitle}`}
          onClick={() => {
            triggerHaptic('light');
            openFullscreen();
          }}
          className="flex items-center gap-3 min-w-0 flex-1 text-left cursor-pointer rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/60"
        >
          <div className="relative h-11 w-11 rounded-xl overflow-hidden flex-shrink-0 border border-white/10 bg-obsidian-800">
            <img
              ref={thumbRef}
              src={displayCover}
              width={44}
              height={44}
              decoding="async"
              alt={displayTitle}
              onLoad={(e) => {
                if (!isBlindMasked && !e.currentTarget.dataset.fallback) {
                  applyCoverAccentToRoot(extractCoverAccentFromImage(track.id, e.currentTarget));
                }
              }}
              onError={(e) => {
                const img = e.currentTarget;
                if (!img.dataset.fallback) {
                  img.dataset.fallback = '1';
                  img.src = FALLBACK_COVER;
                }
              }}
              className="h-full w-full object-cover"
            />
            {isPlaying && !isBuffering && (
              <span
                aria-hidden="true"
                className="absolute inset-x-0 bottom-0 flex items-end justify-center gap-[2px] bg-gradient-to-t from-black/75 to-transparent pb-1 pt-2"
              >
                <span
                  className="mini-eq-bar h-2.5 w-[2.5px] rounded-full"
                  style={{ background: 'var(--player-accent)', animationDelay: '0ms' }}
                />
                <span
                  className="mini-eq-bar h-3.5 w-[2.5px] rounded-full"
                  style={{ background: 'var(--player-accent)', animationDelay: '220ms' }}
                />
                <span
                  className="mini-eq-bar h-2 w-[2.5px] rounded-full"
                  style={{ background: 'var(--player-accent)', animationDelay: '440ms' }}
                />
              </span>
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div dir="auto" className="text-xs sm:text-sm font-bold text-white truncate">
              {displayTitle}
            </div>
            <div dir="auto" className="text-[11px] text-slate-400 truncate">
              {displayArtist}
            </div>
          </div>
        </button>

        <div data-mini-transport="1" className="flex items-center gap-1 sm:gap-1.5 flex-shrink-0">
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
            <SkipBack className="h-4 w-4 fill-current" aria-hidden="true" />
          </button>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              triggerHaptic('medium');
              void togglePlay();
            }}
            aria-label={isPlaying ? 'Pause' : 'Play'}
            className="inline-flex h-10 w-10 items-center justify-center rounded-full bg-matte-ivory text-obsidian-950 hover:bg-white transition-transform active:scale-95 cursor-pointer"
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
            <SkipForward className="h-4 w-4 fill-current" aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
