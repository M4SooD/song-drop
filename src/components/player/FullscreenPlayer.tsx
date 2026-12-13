import * as Dialog from '@radix-ui/react-dialog';
import * as Slider from '@radix-ui/react-slider';
import * as Tabs from '@radix-ui/react-tabs';
import type { Track } from '@shared/types';
import {
  CheckCircle2,
  ChevronDown,
  Download,
  Heart,
  ListMusic,
  ListPlus,
  Loader2,
  Mic2,
  Moon,
  Pause,
  Play,
  Radio,
  Repeat,
  Repeat1,
  Share2,
  Shuffle,
  SkipBack,
  SkipForward,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { getPrimaryRoom, getTrackCoverUrl } from '@/data/homeContexts';
import { type ParsedLyricLine, useCatalog, useTrackLyrics } from '@/hooks/useCatalog';
import { audioEngine } from '@/services/audioEngine';
import {
  buildBlindQueue,
  markBlindTrackSeen,
  pickMatchingBlindTrack,
} from '@/services/blindListenEngine';
import { downloadTrackOffline, hasOfflineTrack } from '@/services/offlineVault';
import { triggerHaptic } from '@/services/telegram';
import { useLibraryStore } from '@/stores/libraryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { type FullscreenPanelTab, useUiStore } from '@/stores/uiStore';
import {
  applyCoverAccentToRoot,
  extractCoverAccentFromImage,
  getCachedCoverAccent,
  resetCoverAccentToDefault,
} from '@/utils/coverColor';
import {
  artistSpacedShuffle,
  computeEchoesTracks,
  formatArtistList,
  formatDuration,
  isEraPlaylist,
  isPersianTrack,
  splitTrackArtists,
} from '@/workers/catalogEngine';

/** Isolated 4Hz Daily Pressing Stamp badge on FullscreenPlayer artwork (0Hz parent re-renders) */
function PlayerDailyStampBadge({
  trackId,
  fallbackDur,
  onClick,
}: {
  trackId: string;
  fallbackDur: number;
  onClick: (isStamped: boolean) => void;
}) {
  const todayKey = new Date().toISOString().slice(0, 10);
  const isStamped = useLibraryStore((s) => s.dailyStamps.includes(todayKey));
  const pct = usePlayerStore((s) => {
    if (isStamped || s.queue[s.currentIndex]?.id !== trackId) return 0;
    const dur = s.duration > 10 ? s.duration : fallbackDur || 180;
    return Math.min(99, Math.floor((s.currentTime / dur) * 100));
  });

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onClick(isStamped);
      }}
      aria-label={
        isStamped
          ? 'Daily Pressing stamped — open Vinyl Passport'
          : 'Listen to 90% of today’s pressing to stamp your Passport'
      }
      className={`absolute right-3 bottom-3 z-10 inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-[10.5px] font-extrabold uppercase tracking-wider backdrop-blur-xl shadow-lg transition-all active:scale-95 cursor-pointer ${
        isStamped
          ? 'border-amber-gold/55 bg-obsidian-950/85 text-amber-gold hover:bg-obsidian-900'
          : pct > 0
            ? 'border-amber-gold/35 bg-obsidian-950/80 text-amber-soft tabular-nums hover:bg-obsidian-900'
            : 'border-white/20 bg-obsidian-950/75 text-ivory-bright hover:bg-obsidian-900'
      }`}
    >
      <span
        aria-hidden="true"
        className={`h-1.5 w-1.5 rounded-full ${isStamped ? 'bg-amber-gold' : 'bg-amber-soft animate-pulse'}`}
      />
      <span>{isStamped ? '✓ Stamped' : pct > 0 ? `Pressing · ${pct}%` : 'Daily Stamp'}</span>
    </button>
  );
}

const SLEEP_OPTIONS = [15, 30, 45, 60];
const FALLBACK_COVER = '/assets/logo.png?v=6';

function findActiveLyricIndex(lines: ParsedLyricLine[], time: number): number {
  if (!lines.length) return -1;
  let active = -1;
  for (let i = 0; i < lines.length; i++) {
    if ((lines[i]?.time ?? 0) <= time + 0.25) active = i;
    else break;
  }
  return active;
}

function isRtlText(s: string): boolean {
  return /[\u0591-\u07FF\uFB1D-\uFDFD\uFE70-\uFEFC]/.test(s);
}

/**
 * Smooth GPU marquee for overflowing track titles (static when title fits, RTL-aware).
 */
function MarqueeTitle({ text }: { text: string }) {
  const outerRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLSpanElement | null>(null);
  const [overflowPx, setOverflowPx] = useState(0);

  useLayoutEffect(() => {
    if (!text) {
      setOverflowPx(0);
      return;
    }
    const outer = outerRef.current;
    const inner = innerRef.current;
    if (!outer || !inner) return;
    const measure = () => {
      const diff = Math.ceil(inner.scrollWidth - outer.clientWidth);
      setOverflowPx(diff > 6 ? diff + 12 : 0);
    };
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(outer);
    return () => ro.disconnect();
  }, [text]);

  const rtl = isRtlText(text);
  const durSec = Math.max(8, Math.min(18, 6 + overflowPx / 28));
  const distSigned = rtl ? -overflowPx : overflowPx;

  return (
    <div
      ref={outerRef}
      dir={rtl ? 'rtl' : 'ltr'}
      className={`overflow-hidden whitespace-nowrap ${overflowPx > 0 && !rtl ? 'title-marquee-mask' : ''}`}
    >
      <span
        ref={innerRef}
        className={`text-lg sm:text-xl font-extrabold tracking-tight text-white ${
          overflowPx > 0 ? 'title-marquee-active' : 'block truncate'
        }`}
        style={
          overflowPx > 0
            ? ({
                '--marquee-dist': `${distSigned}px`,
                '--marquee-dur': `${durSec.toFixed(1)}s`,
              } as React.CSSProperties)
            : undefined
        }
      >
        {text}
      </span>
    </div>
  );
}

/**
 * Isolated 4Hz scrubber leaf component with zero CLS floating preview and touch-dismiss guard.
 */
function PlayerScrubber({
  fallbackDuration,
  locked = false,
}: {
  fallbackDuration: number;
  locked?: boolean;
}) {
  const currentTime = usePlayerStore((s) => s.currentTime);
  const duration = usePlayerStore((s) => s.duration);
  const seek = usePlayerStore((s) => s.seek);

  const [scrubPreview, setScrubPreview] = useState<number | null>(null);
  const displayTime = locked ? currentTime : (scrubPreview ?? currentTime);
  const maxDur = duration > 0 ? duration : fallbackDuration || 1;

  return (
    <div className="relative w-full space-y-1.5 pt-1" data-no-dismiss="true">
      {!locked && scrubPreview !== null && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-6 left-1/2 -translate-x-1/2 rounded-full border border-white/12 bg-obsidian-900/95 px-2.5 py-0.5 text-[11px] font-mono font-bold tabular-nums shadow-lg"
          style={{ color: 'var(--player-accent)' }}
        >
          {formatDuration(scrubPreview)}
        </div>
      )}
      <Slider.Root
        data-no-dismiss="true"
        disabled={locked}
        className={`relative flex h-6 w-full touch-none select-none items-center ${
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
        <Slider.Track className="relative h-1.5 grow rounded-full bg-white/12 overflow-hidden">
          <Slider.Range
            className="absolute h-full rounded-full"
            style={{ background: 'var(--player-accent)' }}
          />
        </Slider.Track>
        {!locked && (
          <Slider.Thumb className="block h-3.5 w-3.5 rounded-full bg-ivory-bright shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60 transition-transform hover:scale-125" />
        )}
      </Slider.Root>
      <div className="flex justify-between text-[11px] font-mono tabular-nums text-slate-400">
        <span>{formatDuration(displayTime)}</span>
        <span>{formatDuration(maxDur)}</span>
      </div>
    </div>
  );
}

/** Mounted only during Blind Listen; updates at 1Hz instead of 4Hz. */
function BlindCountdownSubtitle() {
  const sec = usePlayerStore((s) => Math.floor(s.currentTime));
  const rem = Math.max(0, 30 - sec);
  return (
    <p className="text-xs sm:text-sm font-semibold text-slate-400 truncate mt-0.5 tabular-nums">
      Unmarked Pressing · Revealing in {rem}s…
    </p>
  );
}

/**
 * Signature 2: "Test Pressing Wax Seal" sleeve for Blind Listen.
 * Drives the 30s SVG ring directly at 60/120fps via rAF reading live HTMLAudioElement.currentTime
 * (zero CSS transition stutter, zero React re-renders per frame); only the integer countdown updates at 1Hz.
 */
function TestPressingSealSleeve({ isPlaying }: { isPlaying: boolean }) {
  const sec = usePlayerStore((s) => Math.min(30, Math.floor(s.currentTime)));
  const rem = Math.max(0, 30 - sec);
  const ringRef = useRef<SVGCircleElement | null>(null);
  const r = 52;
  const circ = 2 * Math.PI * r;

  useEffect(() => {
    let lastAudioPos = -1;
    let anchorWallMs = performance.now();

    const syncRing = () => {
      const el = ringRef.current;
      if (!el) return;
      const audio = audioEngine.getElement();
      const audioPos = audio.currentTime;
      const basePos = audioPos > 0 ? audioPos : usePlayerStore.getState().currentTime;
      const now = performance.now();

      // Anchor wall-clock micro-interpolation to live audio.currentTime so the ring glides at
      // 60/120fps even on browsers where audio.currentTime only ticks every 30-100ms.
      if (Math.abs(basePos - lastAudioPos) > 0.001) {
        lastAudioPos = basePos;
        anchorWallMs = now;
      }
      const driftSec = isPlaying && !audio.paused ? Math.min(0.22, (now - anchorWallMs) / 1000) : 0;
      const smoothPos = basePos + driftSec;
      const progress = Math.max(0, Math.min(1, smoothPos / 30));
      el.style.strokeDashoffset = String(circ * (1 - progress));
    };

    syncRing();
    if (!isPlaying) return undefined;

    let rafId = 0;
    const tick = () => {
      syncRing();
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [isPlaying, circ]);

  const initialDashOffset = circ * (1 - sec / 30);

  return (
    <div
      className={`relative z-10 flex h-full w-full flex-col items-center justify-center rounded-[26px] border border-amber-gold/25 bg-obsidian-900 shadow-[0_24px_60px_rgba(0,0,0,0.8)] overflow-hidden transition-transform duration-500 ${
        isPlaying ? 'scale-100' : 'scale-[0.93]'
      }`}
      style={{
        backgroundImage:
          'repeating-radial-gradient(circle at 50% 50%, rgba(255,255,255,0.03) 0px, rgba(255,255,255,0.03) 1px, transparent 1px, transparent 6px)',
      }}
    >
      <svg
        viewBox="0 0 120 120"
        className="h-36 w-36 sm:h-44 sm:w-44 -rotate-90"
        aria-hidden="true"
      >
        <circle
          cx="60"
          cy="60"
          r={r}
          fill="rgba(246,184,86,0.08)"
          stroke="rgba(255,255,255,0.10)"
          strokeWidth="2.5"
        />
        <circle
          ref={ringRef}
          cx="60"
          cy="60"
          r={r}
          fill="none"
          stroke="#f6b856"
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray={circ}
          strokeDashoffset={initialDashOffset}
        />
      </svg>
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center">
        <span className="text-[9px] font-mono font-bold uppercase tracking-[0.22em] text-amber-gold/85">
          TEST PRESSING
        </span>
        <span className="text-2xl sm:text-3xl font-mono font-extrabold text-ivory-bright tabular-nums mt-0.5">
          {rem}s
        </span>
      </div>
    </div>
  );
}

interface CompanionPanelsProps {
  track: Track;
  isBlindMasked: boolean;
  fullscreenTab: FullscreenPanelTab;
  setFullscreenTab: (tab: FullscreenPanelTab) => void;
  echoesTracks: Track[];
  radioActive: boolean;
  onStartRadio: () => void;
  onSelectEchoesTrack: (item: Track) => void;
  lyricsLoading: boolean;
  syncedLines: ParsedLyricLine[];
  plainLyrics: string | null;
  sourceLabel: string;
}

/**
 * Editorial Vinyl Liner-Note / Apple Music Synced Lyrics panel.
 * Starts cleanly at top (`pt-4 pb-28`), pure GPU transform/opacity transitions,
 * RTL-aware alignment, and lazy Liner-Note Quote Share on the active line.
 */
const SyncedLyricsBody = memo(function SyncedLyricsBody({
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
  const activeRef = useRef<HTMLButtonElement | null>(null);
  const userScrollUntilRef = useRef(0);

  // Spotify-style multi-line quote selection (1 to 5 lines)
  const [selectMode, setSelectMode] = useState(false);
  const [selectedIndices, setSelectedIndices] = useState<number[]>([]);
  const [sharing, setSharing] = useState(false);
  const [isUserBrowsing, setIsUserBrowsing] = useState(false);
  const browseTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const scrollRafRef = useRef<number | null>(null);

  // Reset selection when switching tracks
  useEffect(() => {
    if (track.id) {
      setSelectMode(false);
      setSelectedIndices([]);
    }
  }, [track.id]);

  // Cleanup scroll animation & browse timer on unmount
  useEffect(
    () => () => {
      if (scrollRafRef.current) cancelAnimationFrame(scrollRafRef.current);
      if (browseTimerRef.current) clearTimeout(browseTimerRef.current);
    },
    [],
  );

  const pauseAutoScrollForBrowse = () => {
    userScrollUntilRef.current = Date.now() + 4000;
    if (scrollRafRef.current) {
      cancelAnimationFrame(scrollRafRef.current);
      scrollRafRef.current = null;
    }
    setIsUserBrowsing(true);
    if (browseTimerRef.current) clearTimeout(browseTimerRef.current);
    browseTimerRef.current = setTimeout(() => setIsUserBrowsing(false), 4000);
  };

  // Apple Music-inspired 680ms quartic-out rAF scroll engine targeting upper-third spotlight (36%)
  useEffect(() => {
    if (selectMode || activeLyricIdx < 0 || Date.now() < userScrollUntilRef.current) return;
    const container = containerRef.current;
    const activeEl = activeRef.current;
    if (!container || !activeEl) return;

    const targetTop = Math.max(
      0,
      activeEl.offsetTop - container.clientHeight * 0.36 + activeEl.clientHeight / 2,
    );
    const startTop = container.scrollTop;
    const distance = targetTop - startTop;
    if (Math.abs(distance) < 2) return;

    if (scrollRafRef.current) cancelAnimationFrame(scrollRafRef.current);
    const duration = 680;
    const startTs = performance.now();

    const step = (now: number) => {
      if (Date.now() < userScrollUntilRef.current) {
        scrollRafRef.current = null;
        return;
      }
      const t = Math.min(1, (now - startTs) / duration);
      // Quartic ease-out: fast initial glide, buttery slow settle
      const eased = 1 - (1 - t) ** 4;
      container.scrollTop = startTop + distance * eased;
      if (t < 1) {
        scrollRafRef.current = requestAnimationFrame(step);
      } else {
        scrollRafRef.current = null;
      }
    };

    scrollRafRef.current = requestAnimationFrame(step);
  }, [activeLyricIdx, selectMode]);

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
            const dist = activeLyricIdx >= 0 ? i - activeLyricIdx : 99;
            const absDist = Math.abs(dist);
            const isNext = dist === 1;
            const isPast = dist < 0;
            const isSelected = selectedIndices.includes(i);
            const rtl = isRtlText(line.text);
            const staggerMs = selectMode || isUserBrowsing ? 0 : Math.min(4, absDist) * 28;
            const blurPx =
              selectMode || isUserBrowsing || isActive
                ? 0
                : isNext
                  ? 0.35
                  : absDist === 1
                    ? 0.9
                    : 1.6;
            const translateY =
              selectMode || isUserBrowsing || isActive ? 0 : isPast ? -3 : Math.min(6, dist * 2);

            return (
              <button
                key={`${line.time}-${line.text.slice(0, 20)}`}
                ref={isActive ? activeRef : null}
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
                          filter: blurPx > 0 ? `blur(${blurPx}px)` : 'blur(0px)',
                          transform: `translate3d(0, ${translateY}px, 0) scale(${
                            isActive ? 1 : isNext ? 0.96 : absDist === 1 ? 0.94 : 0.91
                          })`,
                          textShadow: isActive
                            ? '0 0 32px rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.50)'
                            : undefined,
                        }
                      : undefined
                }
                className={`group relative block w-full text-start text-[20px] sm:text-[23px] font-extrabold tracking-tight leading-[1.42] ${
                  rtl ? 'origin-right pr-3.5' : 'origin-left pl-3.5'
                } transition-[transform,opacity,filter,color,background-color,border-color] duration-[560ms] ease-[cubic-bezier(0.19,1,0.22,1)] will-change-transform cursor-pointer ${
                  selectMode
                    ? `rounded-2xl border px-3.5 py-2 ${
                        isSelected
                          ? 'text-ivory-bright opacity-100 scale-100'
                          : 'border-transparent text-ivory-bright/75 opacity-55 hover:opacity-90'
                      }`
                    : isActive
                      ? 'text-ivory-bright opacity-100'
                      : isNext
                        ? 'text-ivory-bright/95 opacity-55 hover:opacity-90 hover:[filter:blur(0px)]'
                        : isPast
                          ? 'text-ivory-bright/80 opacity-[0.26] hover:opacity-75 hover:[filter:blur(0px)]'
                          : 'text-ivory-bright/80 opacity-[0.22] hover:opacity-75 hover:[filter:blur(0px)]'
                }`}
              >
                {/* Signature glowing vertical accent beam beside active verse */}
                {!selectMode && (
                  <span
                    aria-hidden="true"
                    style={{
                      background: 'var(--player-accent)',
                      boxShadow: isActive
                        ? '0 0 14px rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.75)'
                        : 'none',
                    }}
                    className={`pointer-events-none absolute top-1 bottom-1 w-[3px] rounded-full transition-[opacity,transform] duration-[520ms] ease-[cubic-bezier(0.19,1,0.22,1)] ${
                      rtl ? 'right-0' : 'left-0'
                    } ${isActive ? 'opacity-100 scale-y-100' : 'opacity-0 scale-y-50'}`}
                  />
                )}
                {line.text}
              </button>
            );
          })}
        </div>

        {/* Sleek Floating Quote-Share Dock (Spotify-style multi-line selection) */}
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
                if (activeLyricIdx >= 0) setSelectedIndices([activeLyricIdx]);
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
  return (
    <div className="flex h-full flex-col items-center justify-center gap-2 text-center px-6">
      <Mic2 className="h-5 w-5 text-slate-500" aria-hidden="true" />
      <p className="text-xs font-semibold text-slate-400">
        No synced lyrics found for this pressing.
      </p>
    </div>
  );
});

const CompanionTabs = memo(function CompanionTabs({
  track,
  isBlindMasked,
  fullscreenTab,
  setFullscreenTab,
  echoesTracks,
  radioActive,
  onStartRadio,
  onSelectEchoesTrack,
  lyricsLoading,
  syncedLines,
  plainLyrics,
  sourceLabel,
}: CompanionPanelsProps) {
  const queue = usePlayerStore((s) => s.queue);
  const currentIndex = usePlayerStore((s) => s.currentIndex);
  const playTracks = usePlayerStore((s) => s.playTracks);

  return (
    <Tabs.Root
      value={fullscreenTab}
      onValueChange={(v) => setFullscreenTab(v as FullscreenPanelTab)}
      className="flex flex-1 min-h-0 flex-col overflow-hidden"
    >
      <Tabs.List className="grid grid-cols-3 border-b border-white/8 p-1.5 gap-1 flex-shrink-0">
        {(
          [
            { key: 'lyrics', label: 'Lyrics', icon: Mic2 },
            { key: 'queue', label: 'Up Next', icon: ListMusic },
            { key: 'echoes', label: 'Echoes', icon: Sparkles },
          ] as const
        ).map(({ key, label, icon: Icon }) => {
          const active = fullscreenTab === key;
          return (
            <Tabs.Trigger
              key={key}
              value={key}
              className={`inline-flex items-center justify-center gap-1.5 rounded-2xl py-2 text-xs font-bold transition-colors cursor-pointer ${
                active ? 'bg-white/12 text-white shadow-sm' : 'text-slate-400 hover:text-white'
              }`}
            >
              <Icon
                className="h-3.5 w-3.5"
                style={active ? { color: 'var(--player-accent)' } : undefined}
                aria-hidden="true"
              />
              <span>{label}</span>
            </Tabs.Trigger>
          );
        })}
      </Tabs.List>

      {/* Lyrics Tab */}
      <Tabs.Content value="lyrics" className="flex-1 min-h-0 overflow-hidden">
        <SyncedLyricsBody
          track={track}
          isBlindMasked={isBlindMasked}
          isLoading={lyricsLoading}
          syncedLines={syncedLines}
          plainLyrics={plainLyrics}
        />
      </Tabs.Content>

      {/* Up Next Queue Tab */}
      <Tabs.Content
        value="queue"
        data-native-scroll="true"
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain [-webkit-overflow-scrolling:touch] p-3 space-y-1.5"
      >
        {isBlindMasked ? (
          <div className="flex h-full items-center justify-center text-center text-xs text-slate-400 px-6">
            Blind Listen active — Up Next unlocks after reveal.
          </div>
        ) : (
          queue.slice(Math.max(0, currentIndex), currentIndex + 40).map((item, offset) => {
            const absIdx = Math.max(0, currentIndex) + offset;
            const isCur = absIdx === currentIndex;
            return (
              <div key={`${item.id}-${absIdx}`}>
                {offset === 1 && (
                  <div className="px-2 pt-2 pb-1 text-[10px] font-mono font-bold uppercase tracking-[0.18em] text-slate-400/80">
                    Next Up
                  </div>
                )}
                <button
                  type="button"
                  onClick={() => playTracks(queue, absIdx, { sourceLabel })}
                  style={
                    isCur
                      ? {
                          borderColor:
                            'rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.35)',
                          background:
                            'rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.12)',
                        }
                      : undefined
                  }
                  className={`flex w-full items-center gap-3 rounded-xl p-2 text-left transition-colors cursor-pointer border ${
                    isCur ? '' : 'border-transparent hover:bg-white/5'
                  }`}
                >
                  <img
                    loading="lazy"
                    src={getTrackCoverUrl(item)}
                    width={36}
                    height={36}
                    alt={item.title}
                    onError={(e) => {
                      const img = e.currentTarget;
                      if (!img.dataset.fallback) {
                        img.dataset.fallback = '1';
                        img.src = FALLBACK_COVER;
                      }
                    }}
                    className="h-9 w-9 rounded-lg object-cover flex-shrink-0 bg-obsidian-800"
                  />
                  <div className="min-w-0 flex-1">
                    <div
                      dir="auto"
                      style={isCur ? { color: 'var(--player-accent)' } : undefined}
                      className={`text-xs font-bold truncate ${isCur ? '' : 'text-white'}`}
                    >
                      {item.title}
                    </div>
                    <div dir="auto" className="text-[10px] text-slate-400 truncate">
                      {formatArtistList(item.artist)}
                    </div>
                  </div>
                  {item.duration_formatted && item.duration_formatted !== '0:00' && (
                    <span className="text-[10px] font-mono tabular-nums text-slate-400">
                      {item.duration_formatted}
                    </span>
                  )}
                </button>
              </div>
            );
          })
        )}
      </Tabs.Content>

      {/* Echoes 3.1 Tab (Stable list while auditioning tracks + Live Radio Active state) */}
      <Tabs.Content
        value="echoes"
        data-native-scroll="true"
        className="flex-1 min-h-0 overflow-y-auto overscroll-contain [-webkit-overflow-scrolling:touch] p-3 space-y-2"
      >
        {isBlindMasked ? (
          <div className="flex h-full items-center justify-center text-center text-xs text-slate-400 px-6">
            Blind Listen active — Echoes reveal after the track unmasks.
          </div>
        ) : (
          <>
            {echoesTracks.length > 0 && (
              <button
                type="button"
                disabled={radioActive}
                onClick={onStartRadio}
                style={{
                  borderColor: 'rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.38)',
                  background: radioActive
                    ? 'rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.22)'
                    : 'rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.13)',
                  color: 'var(--player-accent)',
                }}
                className={`flex w-full items-center justify-center gap-2 rounded-2xl border py-2.5 text-xs font-bold transition-all ${
                  radioActive ? 'cursor-default' : 'hover:brightness-115 cursor-pointer'
                }`}
              >
                {radioActive ? (
                  <>
                    <span
                      aria-hidden="true"
                      className="h-2 w-2 rounded-full animate-pulse"
                      style={{ background: 'var(--player-accent)' }}
                    />
                    <span>Echoes Radio Active</span>
                  </>
                ) : (
                  <>
                    <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Start Radio from this Track</span>
                  </>
                )}
              </button>
            )}
            {echoesTracks.map((item) => {
              const isPlayingThis = item.id === track.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => onSelectEchoesTrack(item)}
                  style={
                    isPlayingThis
                      ? {
                          borderColor:
                            'rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.35)',
                          background:
                            'rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.12)',
                        }
                      : undefined
                  }
                  className={`flex w-full items-center gap-3 rounded-xl p-2 text-left transition-colors cursor-pointer border ${
                    isPlayingThis ? '' : 'border-transparent hover:bg-white/5'
                  }`}
                >
                  <img
                    loading="lazy"
                    src={getTrackCoverUrl(item)}
                    width={36}
                    height={36}
                    alt={item.title}
                    onError={(e) => {
                      const img = e.currentTarget;
                      if (!img.dataset.fallback) {
                        img.dataset.fallback = '1';
                        img.src = FALLBACK_COVER;
                      }
                    }}
                    className="h-9 w-9 rounded-lg object-cover flex-shrink-0 bg-obsidian-800"
                  />
                  <div className="min-w-0 flex-1">
                    <div
                      dir="auto"
                      style={isPlayingThis ? { color: 'var(--player-accent)' } : undefined}
                      className={`text-xs font-bold truncate ${isPlayingThis ? '' : 'text-white'}`}
                    >
                      {item.title}
                    </div>
                    <div dir="auto" className="text-[10px] text-slate-400 truncate">
                      {formatArtistList(item.artist)}
                    </div>
                  </div>
                  {item.duration_formatted && item.duration_formatted !== '0:00' && (
                    <span className="text-[10px] font-mono tabular-nums text-slate-400">
                      {item.duration_formatted}
                    </span>
                  )}
                </button>
              );
            })}
          </>
        )}
      </Tabs.Content>
    </Tabs.Root>
  );
});

/**
 * Fullscreen Listening Studio — 0Hz root re-render isolation, dynamic cover color engine,
 * Sleeve & Vinyl Peek, Blind Listen Wax Seal, Liner-Note Lyric Share, and centered floating modal.
 */
export function FullscreenPlayer() {
  const navigate = useNavigate();
  const { catalog } = useCatalog();

  const fullscreenOpen = useUiStore((s) => s.fullscreenOpen);
  const closeFullscreen = useUiStore((s) => s.closeFullscreen);
  const fullscreenTab = useUiStore((s) => s.fullscreenTab);
  const setFullscreenTab = useUiStore((s) => s.setFullscreenTab);
  const sleepModalOpen = useUiStore((s) => s.sleepModalOpen);
  const setSleepModalOpen = useUiStore((s) => s.setSleepModalOpen);
  const addToPlaylistTrack = useUiStore((s) => s.addToPlaylistTrack);
  const openAddToPlaylist = useUiStore((s) => s.openAddToPlaylist);
  const blindMaskedTrackId = useUiStore((s) => s.blindMaskedTrackId);
  const showToast = useUiStore((s) => s.showToast);

  const track = usePlayerStore((s) => s.queue[s.currentIndex] ?? null);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const isBuffering = usePlayerStore((s) => s.isBuffering);
  const isShuffle = usePlayerStore((s) => s.isShuffle);
  const repeatMode = usePlayerStore((s) => s.repeatMode);
  const volume = usePlayerStore((s) => s.volume);
  const sourceLabel = usePlayerStore((s) => s.sourceLabel);
  const sourcePlaylist = usePlayerStore((s) => s.sourcePlaylist);
  const sleepTimerEndsAt = usePlayerStore((s) => s.sleepTimerEndsAt);

  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const nextTrack = usePlayerStore((s) => s.nextTrack);
  const prevTrack = usePlayerStore((s) => s.prevTrack);
  const toggleShuffle = usePlayerStore((s) => s.toggleShuffle);
  const cycleRepeat = usePlayerStore((s) => s.cycleRepeat);
  const setVolume = usePlayerStore((s) => s.setVolume);
  const setSleepTimer = usePlayerStore((s) => s.setSleepTimer);
  const playTracks = usePlayerStore((s) => s.playTracks);

  const favorites = useLibraryStore((s) => s.favorites);
  const trackStats = useLibraryStore((s) => s.tasteProfile.trackStats);
  const toggleFavorite = useLibraryStore((s) => s.toggleFavorite);

  const [mobileModalOpen, setMobileModalOpen] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const [isDesktop, setIsDesktop] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(min-width: 1024px)').matches
      : false,
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return;
    const mql = window.matchMedia('(min-width: 1024px)');
    const onChange = (e: MediaQueryListEvent) => setIsDesktop(e.matches);
    setIsDesktop(mql.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, []);
  const [blindRevealTrackId, setBlindRevealTrackId] = useState<string | null>(null);
  const [sleepCountdown, setSleepCountdown] = useState('');
  const [isOfflineSaved, setIsOfflineSaved] = useState(false);
  const [downloadingTrackId, setDownloadingTrackId] = useState<string | null>(null);
  const isDownloading = Boolean(track && downloadingTrackId === track.id);

  // Stable Echoes session lock so clicking tracks inside Echoes does not regenerate a new list
  const [lockedEchoes, setLockedEchoes] = useState<{ seedId: string; tracks: Track[] } | null>(
    null,
  );
  const [radioActiveSeedId, setRadioActiveSeedId] = useState<string | null>(null);

  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const artworkRef = useRef<HTMLImageElement | null>(null);
  const gestureRef = useRef<{
    axis: 'none' | 'x' | 'y';
    startX: number;
    startY: number;
    lastY: number;
    lastTime: number;
    dx: number;
    dy: number;
    fromArtwork: boolean;
  } | null>(null);
  const rafRef = useRef<number | null>(null);

  const isBlindMasked = Boolean(track && blindMaskedTrackId === track.id);

  // Track smooth 1.1s crossfade reveal when Blind Listen unmasks on the current track
  useEffect(() => {
    if (isBlindMasked && track) {
      setBlindRevealTrackId(track.id);
    } else if (blindRevealTrackId && track && blindRevealTrackId === track.id) {
      const t = setTimeout(() => setBlindRevealTrackId(null), 1200);
      return () => clearTimeout(t);
    } else if (!track || (blindRevealTrackId && blindRevealTrackId !== track.id)) {
      setBlindRevealTrackId(null);
    }
    return undefined;
  }, [isBlindMasked, track, blindRevealTrackId]);

  const handleAnimatedClose = () => {
    if (isClosing) return;
    setIsClosing(true);
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    closeTimerRef.current = setTimeout(() => {
      setIsClosing(false);
      closeFullscreen();
    }, 220);
  };

  useEffect(
    () => () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    },
    [],
  );

  // Sync dynamic cover color on track change & clear stale image fallback flag
  useEffect(() => {
    if (artworkRef.current) {
      delete artworkRef.current.dataset.fallback;
    }
    if (!track || isBlindMasked) {
      resetCoverAccentToDefault();
      return;
    }
    const cached = getCachedCoverAccent(track.id);
    if (cached) {
      applyCoverAccentToRoot(cached);
    } else if (artworkRef.current?.complete && artworkRef.current.naturalWidth > 0) {
      applyCoverAccentToRoot(extractCoverAccentFromImage(track.id, artworkRef.current));
    }
  }, [track, isBlindMasked]);

  // Reset locked Echoes only when track switches to something OUTSIDE the current Echoes list
  useEffect(() => {
    if (!track) return;
    if (
      lockedEchoes &&
      lockedEchoes.seedId !== track.id &&
      !lockedEchoes.tracks.some((t) => t.id === track.id)
    ) {
      setLockedEchoes(null);
      setRadioActiveSeedId(null);
    }
  }, [track, lockedEchoes]);

  useEffect(() => {
    if (!track) {
      setIsOfflineSaved(false);
      return;
    }
    let cancelled = false;
    void hasOfflineTrack(track.id).then((saved) => {
      if (!cancelled) setIsOfflineSaved(saved);
    });
    return () => {
      cancelled = true;
    };
  }, [track]);

  useEffect(() => {
    if (!sleepTimerEndsAt) {
      setSleepCountdown('');
      return;
    }
    const update = () => {
      const remSec = Math.max(0, Math.ceil((sleepTimerEndsAt - Date.now()) / 1000));
      setSleepCountdown(formatDuration(remSec));
    };
    update();
    const id = setInterval(update, 1000);
    return () => clearInterval(id);
  }, [sleepTimerEndsAt]);

  // Always check lyrics when player is open (edge-cached) so the mobile Lyrics dot is accurate
  const lyricsQuery = useTrackLyrics(track, fullscreenOpen && !isBlindMasked);
  const hasSyncedLyrics = Boolean(lyricsQuery.data?.synced.length);

  // Compute Echoes 3.1 only when Echoes panel is active and not already session-locked
  const isEchoesVisible = fullscreenTab === 'echoes';
  const computedEchoes = useMemo<Track[]>(() => {
    if (!catalog || !track || lockedEchoes || !isEchoesVisible) return [];
    return computeEchoesTracks(track, catalog.tracks, trackStats, 20);
  }, [catalog, track, trackStats, lockedEchoes, isEchoesVisible]);

  const echoesTracks = lockedEchoes?.tracks ?? computedEchoes;
  const activeSeedId = lockedEchoes?.seedId ?? track?.id ?? '';
  const radioActive = Boolean(activeSeedId && radioActiveSeedId === activeSeedId);

  // Lock background page scroll with zero layout shift (html scrollbar-gutter: stable) + non-passive wheel block
  useEffect(() => {
    if (!fullscreenOpen || typeof document === 'undefined') return;
    const prevBodyOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    const rootEl = rootRef.current;
    const handleNativeWheel = (e: WheelEvent) => {
      if (!(e.target as HTMLElement | null)?.closest('[data-native-scroll]')) {
        e.preventDefault();
      }
    };
    rootEl?.addEventListener('wheel', handleNativeWheel, { passive: false });

    return () => {
      rootEl?.removeEventListener('wheel', handleNativeWheel);
      document.body.style.overflow = prevBodyOverflow;
    };
  }, [fullscreenOpen]);

  // WCAG Focus Trap + Desktop Keyboard Shortcuts (Space, Arrows, Shift+Arrows, L, Escape)
  useEffect(() => {
    if (!fullscreenOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (sleepModalOpen || addToPlaylistTrack) return;

      // Focus trap inside FullscreenPlayer dialog on Tab / Shift+Tab
      if (e.key === 'Tab' && rootRef.current) {
        const focusables = Array.from(
          rootRef.current.querySelectorAll<HTMLElement>(
            'button:not([disabled]), [href], input:not([disabled]), [tabindex]:not([tabindex="-1"])',
          ),
        ).filter((el) => el.offsetParent !== null);
        if (focusables.length > 0) {
          const first = focusables[0];
          const last = focusables[focusables.length - 1];
          const active = document.activeElement as HTMLElement | null;
          if (e.shiftKey && (!active || active === first || !rootRef.current.contains(active))) {
            e.preventDefault();
            last?.focus();
            return;
          }
          if (!e.shiftKey && (!active || active === last || !rootRef.current.contains(active))) {
            e.preventDefault();
            first?.focus();
            return;
          }
        }
      }

      if (e.key === 'Escape') {
        if (mobileModalOpen) {
          setMobileModalOpen(false);
          return;
        }
        if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
        setIsClosing(true);
        closeTimerRef.current = setTimeout(() => {
          setIsClosing(false);
          closeFullscreen();
        }, 220);
        return;
      }

      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }

      if (
        e.code === 'Space' &&
        target?.tagName !== 'BUTTON' &&
        target?.getAttribute('role') !== 'slider'
      ) {
        e.preventDefault();
        void togglePlay();
        return;
      }

      if (e.key === 'ArrowRight' && e.shiftKey) {
        e.preventDefault();
        nextTrack();
        return;
      }
      if (e.key === 'ArrowLeft' && e.shiftKey) {
        e.preventDefault();
        prevTrack();
        return;
      }

      if (
        (e.key === 'ArrowRight' || e.key === 'ArrowLeft') &&
        target?.getAttribute('role') !== 'slider'
      ) {
        e.preventDefault();
        const st = usePlayerStore.getState();
        const dur = st.duration || st.queue[st.currentIndex]?.duration || 0;
        const delta = e.key === 'ArrowRight' ? 5 : -5;
        st.seek(Math.max(0, Math.min(dur || st.currentTime + 5, st.currentTime + delta)));
        return;
      }

      if ((e.key === 'l' || e.key === 'L') && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const cur = usePlayerStore.getState().queue[usePlayerStore.getState().currentIndex];
        if (cur && useUiStore.getState().blindMaskedTrackId !== cur.id) {
          const added = toggleFavorite(cur.id);
          showToast(added ? 'Saved to Liked Songs' : 'Removed from Liked Songs');
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [
    fullscreenOpen,
    mobileModalOpen,
    sleepModalOpen,
    addToPlaylistTrack,
    closeFullscreen,
    togglePlay,
    nextTrack,
    prevTrack,
    toggleFavorite,
    showToast,
  ]);

  if (!fullscreenOpen || !track) return null;

  const isFav = favorites.includes(track.id);
  const displayTitle = isBlindMasked ? 'Blind Listen' : track.title;
  const displayCover = isBlindMasked ? FALLBACK_COVER : getTrackCoverUrl(track);
  const primaryArtist = track.artist.split(/[;,]/)[0]?.trim() || track.artist;

  // Prefer the room/playlist the user is ACTUALLY listening from!
  const contextRoom =
    sourcePlaylist && track.playlists.includes(sourcePlaylist)
      ? sourcePlaylist
      : sourceLabel && track.playlists.includes(sourceLabel) && !isEraPlaylist(sourceLabel)
        ? sourceLabel
        : '';
  const primaryRoom =
    contextRoom || track.playlists.find((p) => !isEraPlaylist(p)) || getPrimaryRoom(track);
  const activeSubfilter = primaryRoom ? track.playlist_subfilters?.[primaryRoom] : undefined;
  const primaryGenre = track.genres[0] ?? '';
  const trackIsPersian = isPersianTrack(track);
  const eraPl = !trackIsPersian ? track.playlists.find((p) => isEraPlaylist(p)) : undefined;

  const handleStartRadio = () => {
    if (radioActive || !echoesTracks.length) return;
    triggerHaptic('medium');
    const seedId = activeSeedId || track.id;
    const radioQueue = artistSpacedShuffle(echoesTracks);
    setLockedEchoes({ seedId, tracks: radioQueue });
    setRadioActiveSeedId(seedId);
    const firstNext = radioQueue[0];
    playTracks([track, ...radioQueue], radioQueue.length > 0 ? 1 : 0, {
      sourceLabel: `Echoes · ${primaryArtist}`,
    });
    showToast(firstNext ? `Echoes Radio · ${firstNext.title}` : 'Echoes Radio active');
  };

  const handleSelectEchoesTrack = (item: Track) => {
    triggerHaptic('light');
    const seedId = activeSeedId || track.id;
    const list = echoesTracks;
    if (!lockedEchoes) {
      setLockedEchoes({ seedId, tracks: list });
    }
    const idx = list.findIndex((x) => x.id === item.id);
    playTracks(list, Math.max(0, idx), { sourceLabel: `Echoes · ${primaryArtist}` });
  };

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (mobileModalOpen) return;
    const target = e.target as HTMLElement;
    if (target.closest('button, input, [role="slider"], [data-no-dismiss], [data-native-scroll]')) {
      return;
    }
    const t = e.touches[0];
    if (!t) return;
    gestureRef.current = {
      axis: 'none',
      startX: t.clientX,
      startY: t.clientY,
      lastY: t.clientY,
      lastTime: performance.now(),
      dx: 0,
      dy: 0,
      fromArtwork: Boolean(target.closest('[data-artwork-stage]')),
    };
  };

  const handleTouchMove = (e: React.TouchEvent<HTMLDivElement>) => {
    const g = gestureRef.current;
    const t = e.touches[0];
    if (!g || !t) return;
    const dx = t.clientX - g.startX;
    const dy = t.clientY - g.startY;
    if (g.axis === 'none') {
      if (Math.abs(dx) < 10 && Math.abs(dy) < 10) return;
      g.axis = g.fromArtwork && Math.abs(dx) > Math.abs(dy) ? 'x' : 'y';
      if (g.axis === 'x' && artworkRef.current) artworkRef.current.style.transition = 'none';
      if (g.axis === 'y' && rootRef.current) rootRef.current.style.transition = 'none';
    }
    g.dx = dx;
    g.dy = dy;
    g.lastY = t.clientY;
    g.lastTime = performance.now();

    if (rafRef.current) cancelAnimationFrame(rafRef.current);
    rafRef.current = requestAnimationFrame(() => {
      if (g.axis === 'x' && artworkRef.current) {
        const clamped = Math.max(-96, Math.min(96, dx * 0.65));
        artworkRef.current.style.transform = `translate3d(${clamped}px, 0, 0) rotate(${(clamped / 24).toFixed(1)}deg)`;
      } else if (g.axis === 'y' && dy > 0 && rootRef.current) {
        const clampedY = Math.min(280, dy);
        rootRef.current.style.transform = `translate3d(0, ${clampedY}px, 0)`;
        rootRef.current.style.opacity = String(Math.max(0.55, 1 - clampedY / 520));
      }
    });
  };

  const handleTouchEnd = () => {
    const g = gestureRef.current;
    gestureRef.current = null;
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (!g) return;

    if (g.axis === 'x') {
      if (artworkRef.current) {
        artworkRef.current.style.transition = 'transform 320ms cubic-bezier(0.22, 1, 0.36, 1)';
        artworkRef.current.style.transform = '';
      }
      if (g.dx < -48) {
        triggerHaptic('medium');
        nextTrack();
      } else if (g.dx > 48) {
        triggerHaptic('medium');
        prevTrack();
      }
    } else if (g.axis === 'y') {
      const dt = Math.max(16, performance.now() - g.lastTime);
      const velocity = g.dy / dt;
      if (g.dy > 110 || (g.dy > 45 && velocity > 0.55)) {
        triggerHaptic('light');
        if (rootRef.current) {
          rootRef.current.style.transition =
            'transform 220ms cubic-bezier(0.4, 0, 1, 1), opacity 200ms ease';
          rootRef.current.style.transform = 'translate3d(0, 100%, 0)';
          rootRef.current.style.opacity = '0';
        }
        if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
        closeTimerRef.current = setTimeout(() => closeFullscreen(), 220);
      } else if (rootRef.current) {
        rootRef.current.style.transition =
          'transform 300ms cubic-bezier(0.22, 1, 0.36, 1), opacity 250ms ease';
        rootRef.current.style.transform = '';
        rootRef.current.style.opacity = '';
      }
    }
  };

  const handleTouchCancel = () => {
    gestureRef.current = null;
    if (rafRef.current) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    if (artworkRef.current) {
      artworkRef.current.style.transition = 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1)';
      artworkRef.current.style.transform = '';
    }
    if (rootRef.current) {
      rootRef.current.style.transition =
        'transform 260ms cubic-bezier(0.22, 1, 0.36, 1), opacity 220ms ease';
      rootRef.current.style.transform = '';
      rootRef.current.style.opacity = '';
    }
  };

  return (
    <div
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-label="Fullscreen Listening Studio"
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchCancel}
      className={`${
        isClosing ? 'player-exit-spring' : 'player-enter-spring'
      } fixed inset-0 z-[60] flex flex-col h-[100dvh] overflow-hidden overscroll-contain bg-obsidian-950 text-ivory-bright pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]`}
    >
      {/* Seamless Full-Bleed Cover-Driven Ambient Halo (zero vertical seam) */}
      <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
        <div
          className="player-halo-breathe absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse 95% 65% at 50% 34%, rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.30) 0%, rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.10) 42%, transparent 74%)',
            animationPlayState: isPlaying ? 'running' : 'paused',
          }}
        />
      </div>

      {/* Upgraded Boutique Top Studio Bar (symmetric minmax(0,1fr) 3-col grid + Download utility) */}
      <div className="relative z-10 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 px-4 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-2.5 sm:px-6 border-b border-white/8 flex-shrink-0">
        <div className="flex items-center justify-start">
          <button
            type="button"
            onClick={() => {
              triggerHaptic('light');
              handleAnimatedClose();
            }}
            aria-label="Collapse player"
            className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
          >
            <ChevronDown className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Center: Optically Dead-Center Editorial Collector Context Stamp */}
        <div className="flex flex-col items-center text-center min-w-0 max-w-[52vw] sm:max-w-xs">
          <div className="text-[9px] font-mono font-bold uppercase tracking-[0.22em] text-slate-400">
            {isBlindMasked ? 'UNMARKED PRESSING' : 'PLAYING FROM'}
          </div>
          {!isBlindMasked && primaryRoom ? (
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                closeFullscreen();
                navigate(`/playlist/${encodeURIComponent(primaryRoom)}`);
              }}
              className="block max-w-full text-xs font-extrabold text-ivory-bright hover:text-white truncate transition-colors cursor-pointer mt-0.5"
            >
              {sourceLabel || primaryRoom}
            </button>
          ) : (
            <div className="block max-w-full text-xs font-extrabold text-ivory-bright truncate mt-0.5">
              {isBlindMasked ? 'Blind Listen' : sourceLabel || 'The Song Drop'}
            </div>
          )}
          {!isBlindMasked && activeSubfilter && (
            <div
              className="block max-w-full text-[10px] font-medium truncate opacity-85"
              style={{ color: 'var(--player-accent)' }}
            >
              {activeSubfilter}
            </div>
          )}
        </div>

        {/* Right: Offline Download + Sleep Timer utility buttons */}
        <div className="flex items-center justify-end gap-1.5">
          <button
            type="button"
            disabled={isDownloading}
            onClick={async () => {
              if (isOfflineSaved) {
                showToast('Already saved in Offline Sanctuary');
                return;
              }
              const targetId = track.id;
              setDownloadingTrackId(targetId);
              triggerHaptic('light');
              try {
                await downloadTrackOffline(targetId, track.message_id);
                if (
                  usePlayerStore.getState().queue[usePlayerStore.getState().currentIndex]?.id ===
                  targetId
                ) {
                  setIsOfflineSaved(true);
                }
                triggerHaptic('success');
                showToast('Saved for Offline Playback');
              } catch {
                showToast('Offline download failed');
              } finally {
                setDownloadingTrackId((cur) => (cur === targetId ? null : cur));
              }
            }}
            aria-label={isOfflineSaved ? 'Saved offline' : 'Download for offline'}
            title={isOfflineSaved ? 'Saved Offline' : 'Download for Offline'}
            className={`inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/5 transition-colors cursor-pointer ${
              isOfflineSaved
                ? 'text-emerald-400 border-emerald-400/30'
                : 'text-slate-300 hover:bg-white/15 hover:text-white'
            }`}
          >
            {isDownloading ? (
              <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
            ) : isOfflineSaved ? (
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Download className="h-4 w-4" aria-hidden="true" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setSleepModalOpen(true)}
            aria-label="Sleep timer"
            style={
              sleepCountdown
                ? {
                    borderColor: 'rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.45)',
                    background: 'rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.16)',
                    color: 'var(--player-accent)',
                  }
                : undefined
            }
            className={`inline-flex h-9 items-center justify-center gap-1 rounded-full border px-2.5 text-xs font-bold transition-colors cursor-pointer ${
              sleepCountdown
                ? ''
                : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white'
            }`}
          >
            <Moon className="h-4 w-4" aria-hidden="true" />
            {sleepCountdown && (
              <span className="font-mono text-[10px] tabular-nums">{sleepCountdown}</span>
            )}
          </button>
        </div>
      </div>

      {/* Main 2-Col Desktop / Cohesive Mobile Listening Studio */}
      <div className="relative z-10 mx-auto grid w-full max-w-5xl flex-1 min-h-0 grid-cols-1 lg:grid-cols-2 lg:gap-10 px-5 py-3 sm:px-8 sm:py-5 items-center">
        {/* Left / Primary Stage */}
        <div className="flex flex-col justify-center gap-[clamp(16px,2.8dvh,26px)] w-full max-w-md mx-auto my-auto">
          {/* Upper Stage: Artwork + Signature "Sleeve & Vinyl Peek" (or Blind Listen Wax Seal) */}
          <div data-artwork-stage="true" className="flex items-center justify-center">
            <div className="relative w-[clamp(200px,min(80vw,40dvh),356px)] lg:w-[clamp(310px,37dvh,380px)] aspect-square select-none">
              {/* GPU-composited cover-tinted ambient shadow layer */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -inset-3 rounded-[32px] transition-opacity duration-500"
                style={{
                  opacity: isPlaying ? 0.85 : 0.28,
                  background:
                    'radial-gradient(circle, rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.36) 0%, transparent 72%)',
                }}
              />

              {/* Signature 1: Pure-CSS "Sleeve & Vinyl Peek" disc blooming in unison with cover reveal */}
              <div
                aria-hidden="true"
                className={`pointer-events-none absolute inset-y-3 right-0 w-[92%] rounded-full border border-white/10 shadow-2xl transition-[transform,opacity] duration-[1100ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  isBlindMasked ? 'opacity-0' : 'opacity-100'
                }`}
                style={{
                  transform:
                    !isBlindMasked && isPlaying
                      ? 'translate3d(16px, 0, 0) rotate(24deg)'
                      : 'translate3d(0px, 0, 0) rotate(0deg)',
                  background:
                    'radial-gradient(circle at 50% 50%, var(--player-accent) 0%, var(--player-accent) 16%, #121318 17%, #0c0d12 24%, #14161e 25%, #0b0c11 42%, #151720 43%, #0a0b10 66%, #161822 67%, #090a0e 100%)',
                }}
              />

              {/* Real Album Cover (pre-rendered underneath during Blind Listen for silky 1.1s bloom reveal) */}
              <img
                ref={artworkRef}
                src={getTrackCoverUrl(track)}
                width={500}
                height={500}
                alt={displayTitle}
                onLoad={(e) => {
                  if (!isBlindMasked) {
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
                className={`relative z-10 h-full w-full rounded-[26px] object-cover border border-white/14 shadow-[0_24px_60px_rgba(0,0,0,0.75)] transition-[transform,opacity] duration-[1100ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  isBlindMasked
                    ? 'opacity-0 scale-105'
                    : isPlaying
                      ? 'opacity-100 scale-100'
                      : 'opacity-90 scale-[0.92]'
                }`}
              />

              {/* Floating glass "Next Blind" badge on revealed Blind Listen sleeve (zero metadata clutter) */}
              {sourceLabel === 'Blind Listen' && !isBlindMasked && catalog?.tracks.length ? (
                <button
                  type="button"
                  onClick={() => {
                    const nextMatch = pickMatchingBlindTrack(track, catalog.tracks, trackStats);
                    if (!nextMatch) return;
                    triggerHaptic('medium');
                    markBlindTrackSeen(track.id);
                    markBlindTrackSeen(nextMatch.id);
                    useUiStore.getState().setBlindMaskedTrackId(nextMatch.id);
                    const nextQueue = buildBlindQueue(nextMatch, catalog.tracks, trackStats);
                    playTracks(nextQueue, 0, {
                      sourceLabel: 'Blind Listen',
                      sourcePlaylist: getPrimaryRoom(nextMatch),
                    });
                  }}
                  aria-label="Spin another Blind Listen matching this vibe"
                  className="absolute bottom-3 right-3 z-20 inline-flex items-center gap-1.5 rounded-full border border-amber-gold/45 bg-obsidian-950/85 px-3 py-1.5 text-[11px] font-bold text-amber-gold shadow-[0_8px_24px_rgba(0,0,0,0.65)] backdrop-blur-md hover:bg-obsidian-900 hover:border-amber-gold/70 active:scale-95 transition-all cursor-pointer"
                >
                  <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Next Blind</span>
                </button>
              ) : !isBlindMasked &&
                (sourceLabel === 'The Daily Pressing' || sourceLabel === 'Daily Pressing') ? (
                <PlayerDailyStampBadge
                  trackId={track.id}
                  fallbackDur={track.duration}
                  onClick={(isStamped) => {
                    triggerHaptic('light');
                    if (isStamped) {
                      closeFullscreen();
                      useUiStore.getState().setProfileSheetOpen(true);
                    } else {
                      showToast('Listen to 90% of today’s pressing to stamp your Passport');
                    }
                  }}
                />
              ) : null}

              {/* Smoothly dissolving Test Pressing Wax Seal overlay during Blind Listen & reveal */}
              {(isBlindMasked || blindRevealTrackId === track.id) && (
                <div
                  className={`absolute inset-0 z-20 transition-[transform,opacity] duration-[1100ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
                    isBlindMasked
                      ? 'opacity-100 scale-100'
                      : 'opacity-0 scale-95 pointer-events-none'
                  }`}
                >
                  <TestPressingSealSleeve isPlaying={isPlaying} />
                </div>
              )}
            </div>
          </div>

          {/* Lower Thumb-Ergonomic Control Dock */}
          <div className="flex-shrink-0 w-full space-y-3 sm:space-y-3.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] lg:pb-0">
            {/* Track Meta + Primary Actions (Add to Playlist + Like — +48px wider title!) */}
            <div className="flex w-full items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <MarqueeTitle text={displayTitle} />
                {isBlindMasked ? (
                  <BlindCountdownSubtitle />
                ) : (
                  <div
                    dir="auto"
                    className="text-xs sm:text-sm font-semibold text-slate-400 truncate mt-0.5 max-w-full"
                  >
                    {splitTrackArtists(track.artist).map((artistName, aIdx) => (
                      <span key={artistName}>
                        {aIdx > 0 && <span className="text-slate-500">, </span>}
                        <button
                          type="button"
                          onClick={() => {
                            triggerHaptic('light');
                            closeFullscreen();
                            navigate(`/artist/${encodeURIComponent(artistName)}`);
                          }}
                          className="hover:text-white transition-colors cursor-pointer"
                        >
                          {artistName}
                        </button>
                      </span>
                    ))}
                  </div>
                )}
              </div>
              <div className="flex items-center gap-1.5 flex-shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    openAddToPlaylist(track);
                  }}
                  aria-label="Add to playlist"
                  title="Add to Playlist"
                  className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-300 hover:bg-white/15 hover:text-white transition-colors cursor-pointer"
                >
                  <ListPlus className="h-4 w-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    const added = toggleFavorite(track.id);
                    showToast(added ? 'Saved to Liked Songs' : 'Removed from Liked Songs');
                  }}
                  aria-label={isFav ? 'Unlike track' : 'Like track'}
                  aria-pressed={isFav}
                  className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-300 hover:bg-white/15 hover:text-rose-400 transition-colors cursor-pointer"
                >
                  <Heart
                    className={`h-4 w-4 ${isFav ? 'fill-current text-rose-400' : ''}`}
                    aria-hidden="true"
                  />
                </button>
              </div>
            </div>

            {/* Refined Single-Row Non-Stretching Metadata Pills: Current Room · Year · Genre */}
            {!isBlindMasked && (primaryRoom || track.year || primaryGenre) && (
              <div className="flex w-full items-center gap-1.5 min-w-0 overflow-hidden">
                {primaryRoom && (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      closeFullscreen();
                      navigate(`/playlist/${encodeURIComponent(primaryRoom)}`);
                    }}
                    style={{
                      borderColor: 'rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.36)',
                      background: 'rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.14)',
                      color: 'var(--player-accent)',
                    }}
                    className="inline-flex w-fit max-w-[44%] items-center gap-1 rounded-full border px-2.5 py-1 text-[10px] font-bold hover:brightness-115 transition-all cursor-pointer"
                  >
                    <span className="truncate">{primaryRoom}</span>
                    <span aria-hidden="true" className="opacity-70 flex-shrink-0">
                      ↗
                    </span>
                  </button>
                )}
                {track.year &&
                  (eraPl ? (
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic('light');
                        closeFullscreen();
                        navigate(`/playlist/${encodeURIComponent(eraPl)}`);
                      }}
                      className="inline-flex w-fit flex-shrink-0 items-center gap-1 rounded-full border border-white/10 bg-white/[0.06] px-2.5 py-1 text-[10px] font-mono font-bold text-slate-200 hover:bg-white/14 transition-colors cursor-pointer"
                    >
                      <span>{track.year}</span>
                      <span aria-hidden="true" className="opacity-55">
                        ↗
                      </span>
                    </button>
                  ) : (
                    <span className="inline-flex w-fit flex-shrink-0 items-center rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[10px] font-mono font-bold text-slate-300">
                      {track.year}
                    </span>
                  ))}
                {primaryGenre && (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      closeFullscreen();
                      navigate(`/genre/${encodeURIComponent(primaryGenre)}`);
                    }}
                    className="inline-flex w-fit max-w-[40%] items-center gap-1 rounded-full border border-white/10 bg-white/[0.06] px-2.5 py-1 text-[10px] font-bold text-slate-200 hover:bg-white/14 hover:text-white transition-colors cursor-pointer"
                  >
                    <span className="truncate">{primaryGenre}</span>
                    <span aria-hidden="true" className="opacity-55 flex-shrink-0">
                      ↗
                    </span>
                  </button>
                )}
              </div>
            )}

            {/* Isolated 4Hz Scrubber (locked while Blind Listen is masked) */}
            <PlayerScrubber fallbackDuration={track.duration || 1} locked={isBlindMasked} />

            {/* Transport Controls */}
            <div className="flex w-full items-center justify-between pt-0.5">
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  toggleShuffle();
                }}
                aria-label="Toggle shuffle"
                aria-pressed={isShuffle}
                style={
                  isShuffle
                    ? {
                        color: 'var(--player-accent)',
                        background: 'rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.14)',
                      }
                    : undefined
                }
                className={`inline-flex h-10 w-10 items-center justify-center rounded-full transition-colors cursor-pointer ${
                  isShuffle ? '' : 'text-slate-400 hover:text-white'
                }`}
              >
                <Shuffle className="h-4 w-4" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  prevTrack();
                }}
                aria-label="Previous track"
                className="inline-flex h-12 w-12 items-center justify-center rounded-full text-white hover:bg-white/10 transition-colors cursor-pointer"
              >
                <SkipBack className="h-6 w-6 fill-current" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() => {
                  triggerHaptic('medium');
                  void togglePlay();
                }}
                aria-label={isPlaying ? 'Pause' : 'Play'}
                className="inline-flex h-16 w-16 items-center justify-center rounded-full bg-matte-ivory text-obsidian-950 shadow-2xl hover:bg-white transition-transform active:scale-95 cursor-pointer"
              >
                {isBuffering ? (
                  <Loader2 className="h-7 w-7 animate-spin" aria-hidden="true" />
                ) : isPlaying ? (
                  <Pause className="h-7 w-7 fill-current" aria-hidden="true" />
                ) : (
                  <Play className="h-7 w-7 fill-current ml-1" aria-hidden="true" />
                )}
              </button>

              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  nextTrack();
                }}
                aria-label="Next track"
                className="inline-flex h-12 w-12 items-center justify-center rounded-full text-white hover:bg-white/10 transition-colors cursor-pointer"
              >
                <SkipForward className="h-6 w-6 fill-current" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  cycleRepeat();
                }}
                aria-label={`Repeat mode: ${repeatMode}`}
                aria-pressed={repeatMode !== 'off'}
                style={
                  repeatMode !== 'off'
                    ? {
                        color: 'var(--player-accent)',
                        background: 'rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.14)',
                      }
                    : undefined
                }
                className={`inline-flex h-10 w-10 items-center justify-center rounded-full transition-colors cursor-pointer ${
                  repeatMode !== 'off' ? '' : 'text-slate-400 hover:text-white'
                }`}
              >
                {repeatMode === 'one' ? (
                  <Repeat1 className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Repeat className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
            </div>

            {/* Desktop Volume Bar */}
            <div className="hidden lg:flex w-full items-center gap-3 pt-1">
              <button
                type="button"
                onClick={() => setVolume(volume > 0 ? 0 : 1)}
                aria-label={volume > 0 ? 'Mute' : 'Unmute'}
                className="text-slate-400 hover:text-white cursor-pointer"
              >
                {volume === 0 ? (
                  <VolumeX className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Volume2 className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
              <Slider.Root
                data-no-dismiss="true"
                className="relative flex h-4 w-full touch-none select-none items-center cursor-pointer"
                value={[volume]}
                max={1}
                step={0.02}
                aria-label="Volume"
                onValueChange={(vals) => {
                  if (typeof vals[0] === 'number') setVolume(vals[0]);
                }}
              >
                <Slider.Track className="relative h-1 grow rounded-full bg-white/12 overflow-hidden">
                  <Slider.Range className="absolute h-full rounded-full bg-matte-ivory" />
                </Slider.Track>
                <Slider.Thumb className="block h-3 w-3 rounded-full bg-matte-ivory focus:outline-none" />
              </Slider.Root>
            </div>

            {/* Mobile Bottom 3-Button Dock (Opens Centered Floating Glass Modal) */}
            <div className="grid lg:hidden w-full grid-cols-3 gap-2 pt-1">
              {(
                [
                  { key: 'lyrics', label: 'Lyrics', icon: Mic2, dot: hasSyncedLyrics },
                  { key: 'queue', label: 'Up Next', icon: ListMusic, dot: false },
                  { key: 'echoes', label: 'Echoes', icon: Sparkles, dot: radioActive },
                ] as const
              ).map(({ key, label, icon: Icon, dot }) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    setFullscreenTab(key);
                    setMobileModalOpen(true);
                  }}
                  className="relative inline-flex items-center justify-center gap-1.5 rounded-2xl border border-white/10 bg-white/[0.06] py-2.5 text-xs font-bold text-slate-200 hover:bg-white/12 transition-colors cursor-pointer"
                >
                  <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{label}</span>
                  {dot && !isBlindMasked && (
                    <span
                      aria-hidden="true"
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ background: 'var(--player-accent)' }}
                    />
                  )}
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Desktop Right Stage: Companion Tabs (mounted ONLY on lg+ so mobile saves 40+ rows & 4Hz lyrics) */}
        {isDesktop && (
          <div className="hidden lg:flex lg:h-[min(600px,calc(100dvh-116px))] flex-col rounded-3xl border border-white/10 bg-obsidian-900/75 backdrop-blur-xl overflow-hidden shadow-2xl">
            <CompanionTabs
              track={track}
              isBlindMasked={isBlindMasked}
              fullscreenTab={fullscreenTab}
              setFullscreenTab={setFullscreenTab}
              echoesTracks={echoesTracks}
              radioActive={radioActive}
              onStartRadio={handleStartRadio}
              onSelectEchoesTrack={handleSelectEchoesTrack}
              lyricsLoading={lyricsQuery.isLoading}
              syncedLines={lyricsQuery.data?.synced ?? []}
              plainLyrics={lyricsQuery.data?.plain ?? null}
              sourceLabel={sourceLabel}
            />
          </div>
        )}
      </div>

      {/* Mobile Centered Floating Glass Modal for Lyrics / Up Next / Echoes */}
      <Dialog.Root open={mobileModalOpen} onOpenChange={setMobileModalOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-[75] bg-obsidian-950/70 backdrop-blur-md" />
          <Dialog.Content
            aria-describedby={undefined}
            className="modal-pop-spring fixed left-1/2 top-1/2 z-[80] flex w-[min(92vw,440px)] h-[min(78dvh,620px)] flex-col rounded-[28px] border border-white/14 bg-obsidian-900/92 backdrop-blur-2xl text-ivory-bright shadow-[0_24px_80px_rgba(0,0,0,0.75)] overflow-hidden focus:outline-none"
          >
            {/* Compact Header (Cover + Title/Artist + X close) */}
            <div className="flex items-center justify-between gap-2.5 px-4 py-3 border-b border-white/8 flex-shrink-0">
              <div className="flex items-center gap-2.5 min-w-0 flex-1">
                <img
                  src={displayCover}
                  width={34}
                  height={34}
                  alt={displayTitle}
                  className="h-8.5 w-8.5 rounded-lg object-cover border border-white/10 flex-shrink-0 bg-obsidian-800"
                />
                <div className="min-w-0 flex-1">
                  <Dialog.Title dir="auto" className="text-xs font-extrabold text-white truncate">
                    {displayTitle}
                  </Dialog.Title>
                  <p dir="auto" className="text-[10px] text-slate-400 truncate">
                    {isBlindMasked ? 'Unmarked Pressing' : formatArtistList(track.artist)}
                  </p>
                </div>
              </div>

              <Dialog.Close
                aria-label="Close panel"
                className="inline-flex h-8 w-8 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-300 hover:bg-white/15 hover:text-white cursor-pointer flex-shrink-0"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </Dialog.Close>
            </div>

            <CompanionTabs
              track={track}
              isBlindMasked={isBlindMasked}
              fullscreenTab={fullscreenTab}
              setFullscreenTab={setFullscreenTab}
              echoesTracks={echoesTracks}
              radioActive={radioActive}
              onStartRadio={handleStartRadio}
              onSelectEchoesTrack={handleSelectEchoesTrack}
              lyricsLoading={lyricsQuery.isLoading}
              syncedLines={lyricsQuery.data?.synced ?? []}
              plainLyrics={lyricsQuery.data?.plain ?? null}
              sourceLabel={sourceLabel}
            />
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>

      {/* Radix Sleep Timer Dialog */}
      <Dialog.Root open={sleepModalOpen} onOpenChange={setSleepModalOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-sm" />
          <Dialog.Content
            aria-describedby={undefined}
            className="modal-pop-spring fixed left-1/2 top-1/2 z-[110] w-[92vw] max-w-xs rounded-3xl border border-white/12 bg-obsidian-900 p-5 text-ivory-bright shadow-2xl space-y-4"
          >
            <div className="flex items-center justify-between">
              <Dialog.Title className="text-sm font-extrabold text-white">Sleep Timer</Dialog.Title>
              <Dialog.Close className="text-slate-400 hover:text-white cursor-pointer">
                <X className="h-4 w-4" aria-hidden="true" />
              </Dialog.Close>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {SLEEP_OPTIONS.map((mins) => (
                <button
                  key={mins}
                  type="button"
                  onClick={() => {
                    triggerHaptic('light');
                    setSleepTimer(mins);
                    setSleepModalOpen(false);
                    showToast(`Sleep timer set for ${mins} minutes`);
                  }}
                  className="rounded-2xl border border-white/10 bg-white/5 py-2.5 text-xs font-bold text-white hover:bg-white/10 transition-colors cursor-pointer"
                >
                  {mins} min
                </button>
              ))}
            </div>
            {sleepTimerEndsAt && (
              <button
                type="button"
                onClick={() => {
                  setSleepTimer(null);
                  setSleepModalOpen(false);
                  showToast('Sleep timer cancelled');
                }}
                className="w-full rounded-2xl border border-rose-500/30 bg-rose-500/10 py-2 text-xs font-bold text-rose-300 hover:bg-rose-500/20 cursor-pointer"
              >
                Cancel Timer
              </button>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
