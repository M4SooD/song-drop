import * as Slider from '@radix-ui/react-slider';
import { useEffect, useState } from 'react';
import { audioEngine } from '@/services/audioEngine';
import { usePlayerStore } from '@/stores/playerStore';
import { formatDuration } from '@/workers/catalogEngine';

/**
 * Isolated 4Hz scrubber leaf component with thumb-tracking floating scrub preview
 * and touch-dismiss guard (zero parent re-renders).
 */
export function PlayerScrubber({
  fallbackDuration,
  locked = false,
}: {
  fallbackDuration: number;
  locked?: boolean;
}) {
  const currentTime = usePlayerStore((s) => s.currentTime);
  const duration = usePlayerStore((s) => s.duration);
  const seek = usePlayerStore((s) => s.seek);
  const trackId = usePlayerStore((s) => s.queue[s.currentIndex]?.id ?? '');

  const [scrubPreview, setScrubPreview] = useState<number | null>(null);

  useEffect(() => {
    void trackId;
    void locked;
    setScrubPreview(null);
  }, [trackId, locked]);
  const displayTime = locked ? currentTime : (scrubPreview ?? currentTime);
  const maxDur = duration > 0 ? duration : fallbackDuration || 1;
  const pct = Math.max(0, Math.min(100, (displayTime / maxDur) * 100));
  const isDragging = !locked && scrubPreview !== null;

  let bufferedEnd = 0;
  try {
    const { buffered } = audioEngine.getElement();
    if (buffered && buffered.length > 0) {
      for (let i = 0; i < buffered.length; i++) {
        if (buffered.start(i) <= currentTime + 0.5 && buffered.end(i) >= bufferedEnd) {
          bufferedEnd = buffered.end(i);
        }
      }
      if (bufferedEnd === 0) {
        bufferedEnd = buffered.end(buffered.length - 1);
      }
    }
  } catch {
    bufferedEnd = 0;
  }
  const bufferedPct = Math.max(0, Math.min(100, (bufferedEnd / maxDur) * 100));

  return (
    <div className="relative w-full space-y-1.5 pt-1" data-no-dismiss="true">
      {isDragging && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-7 -translate-x-1/2 rounded-full border border-white/15 bg-obsidian-900/95 px-2.5 py-0.5 text-[11px] font-mono font-bold tabular-nums shadow-lg backdrop-blur-md"
          style={{
            color: 'var(--player-accent)',
            left: `clamp(28px, ${pct.toFixed(1)}%, calc(100% - 28px))`,
          }}
        >
          {formatDuration(scrubPreview)}
        </div>
      )}
      <Slider.Root
        data-no-dismiss="true"
        disabled={locked}
        className={`group relative flex h-6 w-full touch-none select-none items-center ${
          locked ? 'cursor-not-allowed opacity-75' : 'cursor-pointer'
        }`}
        value={[Math.min(maxDur, Math.max(0, displayTime))]}
        max={maxDur}
        step={0.5}
        aria-label={locked ? 'Seeking locked during Blind Listen' : 'Audio progress'}
        onValueChange={(vals) => {
          if (locked) return;
          if (typeof vals[0] === 'number') setScrubPreview(vals[0]);
        }}
        onValueCommit={(vals) => {
          if (locked) return;
          if (typeof vals[0] === 'number') seek(vals[0]);
          setScrubPreview(null);
        }}
      >
        <Slider.Track
          className={`relative grow rounded-full bg-white/12 overflow-hidden transition-[height] duration-150 ${
            isDragging ? 'h-2' : 'h-1.5 group-hover:h-2'
          }`}
        >
          {bufferedPct > 0 && (
            <span
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 left-0 rounded-full bg-white/18 transition-[width] duration-300"
              style={{ width: `${bufferedPct.toFixed(1)}%` }}
            />
          )}
          <Slider.Range
            className="absolute h-full rounded-full"
            style={{ background: 'var(--player-accent)' }}
          />
        </Slider.Track>
        {!locked && (
          <Slider.Thumb className="block h-3.5 w-3.5 rounded-full bg-ivory-bright shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60 transition-transform hover:scale-125 active:scale-125" />
        )}
      </Slider.Root>
      <div className="flex justify-between text-[11px] font-mono tabular-nums text-slate-400">
        <span>{formatDuration(displayTime)}</span>
        <span>{formatDuration(maxDur)}</span>
      </div>
    </div>
  );
}
