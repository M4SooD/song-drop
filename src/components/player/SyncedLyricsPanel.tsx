import type { Track } from '@shared/types';
import { Loader2, Mic2, Share2, Sparkles } from 'lucide-react';
import { memo, useEffect, useRef, useState } from 'react';
import type { ParsedLyricLine } from '@/hooks/useTrackLyrics';
import { triggerHaptic } from '@/services/telegram';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';
import { isRtlText } from '@/utils/textDirection';

const INSTRUMENTAL_GENRE_RE =
  /\b(ambient|classical|neoclassical|piano|soundtrack|score|post-rock|jazz|instrumental|minimalism)\b/i;
const INSTRUMENTAL_ROOMS = new Set(['3AM Piano & Rain', 'Cinema & Score', 'Jupiter Jazz']);

export function isInstrumentalTrack(track: Track): boolean {
  if (/\binstrumental\b/i.test(track.title)) return true;
  if (track.playlists.some((p) => INSTRUMENTAL_ROOMS.has(p))) return true;
  return track.genres.some((g) => INSTRUMENTAL_GENRE_RE.test(g));
}

export function findActiveLyricIndex(lines: ParsedLyricLine[], time: number): number {
  if (!lines.length) return -1;
  let active = -1;
  for (let i = 0; i < lines.length; i++) {
    if ((lines[i]?.time ?? 0) <= time + 0.25) active = i;
    else break;
  }
  return active;
}

/**
 * Permanent fixed-height (h-10) "Liner-Note Whisper" strip above the mobile dock.
 * Guarantees 0px CLS while loading:
 * - Lyrics available: clickable button opening Lyrics modal
 * - Instrumental: non-clickable strip with 4-bar CSS animated waveform
 * - No lyrics found: non-clickable muted status strip
 */
export const MobileLyricWhisper = memo(function MobileLyricWhisper({
  track,
  isLoading,
  isPlaying,
  syncedLines,
  hasPlainLyrics = false,
  onOpenLyrics,
}: {
  track: Track;
  isLoading: boolean;
  isPlaying: boolean;
  syncedLines: ParsedLyricLine[];
  hasPlainLyrics?: boolean;
  onOpenLyrics: () => void;
}) {
  const activeIdx = usePlayerStore((s) => findActiveLyricIndex(syncedLines, s.currentTime));
  const hasLyrics = syncedLines.length > 0 || hasPlainLyrics;
  const activeLine = syncedLines.length
    ? activeIdx >= 0
      ? syncedLines[activeIdx]
      : syncedLines[0]
    : null;

  if (!isLoading && hasLyrics) {
    const displayText = activeLine ? activeLine.text || '• • •' : 'Liner notes & lyrics';
    const rtl = isRtlText(displayText);
    return (
      <button
        type="button"
        onClick={() => {
          triggerHaptic('light');
          onOpenLyrics();
        }}
        dir={rtl ? 'rtl' : 'ltr'}
        aria-label="Open synced lyrics"
        className="lg:hidden flex h-10 w-full items-center gap-2.5 rounded-2xl border border-white/10 bg-white/[0.045] px-3.5 text-start backdrop-blur-md hover:bg-white/[0.08] active:scale-[0.99] transition-all cursor-pointer"
      >
        <span
          aria-hidden="true"
          className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${activeLine ? 'animate-pulse' : ''}`}
          style={{ background: 'var(--player-accent)' }}
        />
        <span className="min-w-0 flex-1 truncate text-xs font-semibold text-ivory-bright/92">
          {displayText}
        </span>
        <Mic2 className="h-3.5 w-3.5 flex-shrink-0 text-slate-400" aria-hidden="true" />
      </button>
    );
  }

  const instrumental = !isLoading && isInstrumentalTrack(track);
  const label = isLoading
    ? 'Checking liner notes…'
    : instrumental
      ? track.genres[0]
        ? `Instrumental · ${track.genres[0]}`
        : 'Instrumental'
      : 'No lyrics found';

  return (
    <div
      aria-live={isLoading ? 'polite' : undefined}
      className="lg:hidden flex h-10 w-full items-center gap-2.5 rounded-2xl border border-white/8 bg-white/[0.03] px-3.5 backdrop-blur-md select-none cursor-default"
    >
      {instrumental ? (
        <>
          <span
            aria-hidden="true"
            data-instrumental-wave="true"
            className="flex h-3.5 items-end gap-[2.5px] flex-shrink-0"
          >
            {[
              { h: 'h-2', delay: '0ms' },
              { h: 'h-3.5', delay: '180ms' },
              { h: 'h-2.5', delay: '360ms' },
              { h: 'h-3', delay: '120ms' },
            ].map((bar) => (
              <span
                key={bar.delay}
                className={`mini-eq-bar w-[2.5px] rounded-full ${bar.h}`}
                style={{
                  background: 'var(--player-accent)',
                  animationDelay: bar.delay,
                  animationPlayState: isPlaying ? 'running' : 'paused',
                }}
              />
            ))}
          </span>
          <span className="min-w-0 flex-1 truncate text-xs font-semibold text-slate-300">
            {label}
          </span>
        </>
      ) : (
        <>
          <span
            aria-hidden="true"
            className={`h-1.5 w-1.5 flex-shrink-0 rounded-full ${isLoading ? 'animate-pulse' : ''}`}
            style={{ background: 'rgba(255,255,255,0.28)' }}
          />
          <span className="min-w-0 flex-1 truncate text-xs font-medium text-slate-400">
            {label}
          </span>
          {!isLoading && (
            <Mic2 className="h-3.5 w-3.5 flex-shrink-0 text-slate-500" aria-hidden="true" />
          )}
        </>
      )}
    </div>
  );
});

/**
 * Isolated 4Hz Synced Lyrics leaf component so FullscreenPlayer artwork & controls
 * never re-render on audio timeupdate ticks.
 * Uses GPU-friendly opacity + translate3d/scale (no expensive multi-layer filter blur on iOS).
 */
export const SyncedLyricsBody = memo(function SyncedLyricsBody({
  track,
  isBlindMasked,
  isLoading,
  syncedLines,
  plainLyrics,
}: {
  track: Track;
  isBlindMasked: boolean;
  isLoading: boolean;
  syncedLines: ParsedLyricLine[];
  plainLyrics: string | null;
}) {
  const activeLyricIdx = usePlayerStore((s) => findActiveLyricIndex(syncedLines, s.currentTime));
  const seek = usePlayerStore((s) => s.seek);
  const showToast = useUiStore((s) => s.showToast);

  const containerRef = useRef<HTMLDivElement | null>(null);
  const activeRef = useRef<HTMLElement | null>(null);
  const userScrollUntilRef = useRef<number>(0);
  const [isUserBrowsing, setIsUserBrowsing] = useState(false);
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIndices, setSelectedIndices] = useState<number[]>([]);
  const [sharing, setSharing] = useState(false);

  useEffect(() => {
    void track.id;
    setSelectMode(false);
    setSelectedIndices([]);
    setIsUserBrowsing(false);
    userScrollUntilRef.current = 0;
  }, [track.id]);

  useEffect(() => {
    if (!isUserBrowsing) return;
    const t = setInterval(() => {
      if (Date.now() >= userScrollUntilRef.current) setIsUserBrowsing(false);
    }, 500);
    return () => clearInterval(t);
  }, [isUserBrowsing]);

  useEffect(() => {
    void activeLyricIdx;
    if (selectMode || isUserBrowsing) return;
    if (Date.now() < userScrollUntilRef.current) return;
    const container = containerRef.current;
    const activeEl = activeRef.current;
    if (!container || !activeEl) return;
    const targetTop = Math.max(
      0,
      activeEl.offsetTop - container.clientHeight * 0.38 + activeEl.clientHeight / 2,
    );
    if (Math.abs(container.scrollTop - targetTop) < 8) return;
    if (typeof container.scrollTo === 'function') {
      container.scrollTo({ top: targetTop, behavior: 'smooth' });
    }
  }, [activeLyricIdx, selectMode, isUserBrowsing]);

  const pauseAutoScrollForBrowse = () => {
    userScrollUntilRef.current = Date.now() + 4500;
    if (!isUserBrowsing) setIsUserBrowsing(true);
  };

  const toggleLineSelection = (idx: number) => {
    triggerHaptic('selection');
    setSelectedIndices((prev) => {
      if (prev.includes(idx)) return prev.filter((i) => i !== idx);
      if (prev.length >= 5) {
        showToast('Select up to 5 lines for a quote card');
        return prev;
      }
      return [...prev, idx].sort((a, b) => a - b);
    });
  };

  const handleExportQuote = async () => {
    if (!selectedIndices.length || sharing) return;
    setSharing(true);
    triggerHaptic('medium');
    try {
      const linesToShare = selectedIndices.map((i) => syncedLines[i]?.text ?? '').filter(Boolean);
      const { shareLyricQuoteCard } = await import('@/utils/shareLyricCard');
      const res = await shareLyricQuoteCard(track, linesToShare);
      if (res === 'shared') showToast('Lyric card shared');
      else if (res === 'downloaded') showToast('Lyric card saved as PNG');
      else if (res === 'copied') showToast('Lyrics copied');
      if (res !== 'cancelled') {
        setSelectMode(false);
        setSelectedIndices([]);
      }
    } catch {
      showToast('Could not generate lyric card');
    } finally {
      setSharing(false);
    }
  };

  if (isBlindMasked) {
    return (
      <div className="flex h-full items-center justify-center text-center text-xs text-slate-400 px-6">
        Blind Listen active — lyrics stay sealed until reveal.
      </div>
    );
  }
  if (isLoading) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-2 text-xs text-slate-400">
        <Loader2 className="h-4 w-4 animate-spin" style={{ color: 'var(--player-accent)' }} />
        <span>Fetching liner notes…</span>
      </div>
    );
  }
  if (syncedLines.length > 0) {
    return (
      <div className="relative flex h-full flex-col overflow-hidden">
        <div
          ref={containerRef}
          data-native-scroll="true"
          onWheel={pauseAutoScrollForBrowse}
          onTouchStart={pauseAutoScrollForBrowse}
          className="relative flex-1 min-h-0 overflow-y-auto overscroll-contain [-webkit-overflow-scrolling:touch] lyrics-fade-mask px-5 pt-10 pb-36 space-y-4"
        >
          {syncedLines.map((line, i) => {
            const isActive = i === activeLyricIdx;
            if (!line.text) {
              if (selectMode) return null;
              return (
                <div
                  // biome-ignore lint/suspicious/noArrayIndexKey: static parsed LRC interlude per track
                  key={`interlude-${line.time}-${i}`}
                  ref={
                    isActive
                      ? (el) => {
                          activeRef.current = el;
                        }
                      : undefined
                  }
                  role="img"
                  aria-label="Instrumental interlude"
                  className={`flex items-center gap-2 pl-3.5 py-2 transition-[opacity,transform] duration-[480ms] ease-[cubic-bezier(0.19,1,0.22,1)] ${
                    isActive ? 'opacity-100 scale-100' : 'opacity-20 scale-90'
                  }`}
                >
                  {[0, 180, 360].map((delay) => (
                    <span
                      key={delay}
                      aria-hidden="true"
                      className={`h-2 w-2 rounded-full ${isActive ? 'animate-pulse' : ''}`}
                      style={{
                        background: isActive ? 'var(--player-accent)' : 'rgba(248, 244, 236, 0.5)',
                        animationDelay: `${delay}ms`,
                      }}
                    />
                  ))}
                </div>
              );
            }
            const dist = activeLyricIdx >= 0 ? i - activeLyricIdx : 99;
            const absDist = Math.abs(dist);
            const isNext = dist === 1;
            const isPast = dist < 0;
            const isSelected = selectedIndices.includes(i);
            const rtl = isRtlText(line.text);
            const staggerMs = selectMode || isUserBrowsing ? 0 : Math.min(4, absDist) * 24;
            const translateY =
              selectMode || isUserBrowsing || isActive ? 0 : isPast ? -2 : Math.min(5, dist * 1.5);

            return (
              <button
                // biome-ignore lint/suspicious/noArrayIndexKey: static parsed LRC lines per track
                key={`${line.time}-${i}`}
                ref={
                  isActive
                    ? (el) => {
                        activeRef.current = el;
                      }
                    : undefined
                }
                type="button"
                dir={rtl ? 'rtl' : 'ltr'}
                onClick={() => {
                  if (selectMode) {
                    toggleLineSelection(i);
                  } else {
                    triggerHaptic('selection');
                    userScrollUntilRef.current = 0;
                    setIsUserBrowsing(false);
                    seek(line.time);
                  }
                }}
                style={
                  selectMode && isSelected
                    ? {
                        borderColor:
                          'rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.55)',
                        background: 'rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.16)',
                      }
                    : !selectMode
                      ? {
                          transitionDelay: `${staggerMs}ms`,
                          transform: `translate3d(0, ${translateY}px, 0) scale(${
                            isActive ? 1 : isNext ? 0.96 : absDist === 1 ? 0.94 : 0.92
                          })`,
                          textShadow: isActive
                            ? '0 0 28px rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.45)'
                            : undefined,
                        }
                      : undefined
                }
                className={`group relative block w-full text-start text-[20px] sm:text-[23px] font-extrabold tracking-tight leading-[1.42] ${
                  rtl ? 'origin-right pr-3.5' : 'origin-left pl-3.5'
                } transition-[transform,opacity,color,background-color,border-color] duration-[480ms] ease-[cubic-bezier(0.19,1,0.22,1)] cursor-pointer ${
                  selectMode
                    ? `rounded-2xl border px-3.5 py-2 ${
                        isSelected
                          ? 'text-ivory-bright opacity-100 scale-100'
                          : 'border-transparent text-ivory-bright/75 opacity-55 hover:opacity-90'
                      }`
                    : isActive
                      ? 'text-ivory-bright opacity-100'
                      : isNext
                        ? 'text-ivory-bright/95 opacity-60 hover:opacity-95'
                        : isPast
                          ? 'text-ivory-bright/80 opacity-[0.28] hover:opacity-80'
                          : 'text-ivory-bright/80 opacity-[0.24] hover:opacity-80'
                }`}
              >
                {!selectMode && (
                  <span
                    aria-hidden="true"
                    style={{
                      background: 'var(--player-accent)',
                      boxShadow: isActive
                        ? '0 0 14px rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.75)'
                        : 'none',
                    }}
                    className={`pointer-events-none absolute top-1 bottom-1 w-[3px] rounded-full transition-[opacity,transform] duration-[480ms] ease-[cubic-bezier(0.19,1,0.22,1)] ${
                      rtl ? 'right-0' : 'left-0'
                    } ${isActive ? 'opacity-100 scale-y-100' : 'opacity-0 scale-y-50'}`}
                  />
                )}
                {line.text}
              </button>
            );
          })}
        </div>

        {/* Floating Quote-Share Dock */}
        <div className="pointer-events-none absolute inset-x-4 bottom-3 flex items-center justify-end gap-2">
          {selectMode ? (
            <div className="pointer-events-auto flex w-full items-center justify-between gap-2 rounded-2xl border border-white/12 bg-obsidian-950/92 px-3 py-2 backdrop-blur-xl shadow-2xl">
              <button
                type="button"
                onClick={() => {
                  setSelectMode(false);
                  setSelectedIndices([]);
                }}
                className="rounded-xl px-2.5 py-1.5 text-[11px] font-bold text-slate-400 hover:text-white transition-colors cursor-pointer"
              >
                Cancel
              </button>
              <span className="text-[11px] font-semibold text-slate-300">
                {selectedIndices.length > 0
                  ? `${selectedIndices.length}/5 selected`
                  : 'Tap lines to select'}
              </span>
              <button
                type="button"
                disabled={selectedIndices.length === 0 || sharing}
                onClick={() => void handleExportQuote()}
                style={
                  selectedIndices.length > 0
                    ? { background: 'var(--player-accent)', color: '#07080c' }
                    : undefined
                }
                className={`inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-[11px] font-extrabold transition-all ${
                  selectedIndices.length > 0
                    ? 'cursor-pointer hover:brightness-110'
                    : 'bg-white/10 text-slate-500 cursor-not-allowed'
                }`}
              >
                {sharing ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                ) : (
                  <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
                )}
                <span>Share Card</span>
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                setSelectMode(true);
                if (activeLyricIdx >= 0 && syncedLines[activeLyricIdx]?.text) {
                  setSelectedIndices([activeLyricIdx]);
                }
              }}
              className="pointer-events-auto inline-flex items-center gap-1.5 rounded-full border border-white/12 bg-obsidian-950/88 px-3.5 py-1.5 text-[11px] font-bold text-slate-200 hover:border-white/25 hover:text-white backdrop-blur-xl shadow-lg transition-colors cursor-pointer"
            >
              <Share2
                className="h-3 w-3"
                style={{ color: 'var(--player-accent)' }}
                aria-hidden="true"
              />
              <span>Share Quote</span>
            </button>
          )}
        </div>
      </div>
    );
  }
  if (plainLyrics) {
    return (
      <div
        data-native-scroll="true"
        className="h-full overflow-y-auto overscroll-contain [-webkit-overflow-scrolling:touch] lyrics-fade-mask px-5 pt-4 pb-16 space-y-4"
      >
        <div className="border-b border-white/8 pb-3">
          <div
            className="text-[10px] font-mono font-bold uppercase tracking-widest"
            style={{ color: 'var(--player-accent)' }}
          >
            Liner Notes · {track.year || 'Archive'}
          </div>
          <div dir="auto" className="text-sm font-bold text-white mt-0.5 truncate">
            {track.title}
          </div>
        </div>
        <pre
          dir="auto"
          className="whitespace-pre-wrap font-sans text-[15px] leading-8 text-ivory-bright/85 pb-8"
        >
          {plainLyrics}
        </pre>
      </div>
    );
  }
  const instrumental = isInstrumentalTrack(track);
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 text-center px-6">
      {instrumental ? (
        <Sparkles
          className="h-5 w-5"
          style={{ color: 'var(--player-accent)' }}
          aria-hidden="true"
        />
      ) : (
        <Mic2 className="h-5 w-5 text-slate-500" aria-hidden="true" />
      )}
      <p className="text-xs font-semibold text-slate-400">
        {instrumental
          ? 'Pure instrumental pressing — let the arrangement speak.'
          : 'No synced lyrics archived for this pressing.'}
      </p>
    </div>
  );
});
