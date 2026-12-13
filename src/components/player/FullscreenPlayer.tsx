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
  formatDuration,
  isEraPlaylist,
  isPersianTrack,
} from '@/workers/catalogEngine';

const SLEEP_OPTIONS = [15, 30, 45, 60];
const FALLBACK_COVER = '/assets/logo.png?v=5';

function findActiveLyricIndex(lines: ParsedLyricLine[], time: number): number {
  if (!lines.length) return -1;
  let active = -1;
  for (let i = 0; i < lines.length; i++) {
    if ((lines[i]?.time ?? 0) <= time + 0.25) active = i;
    else break;
  }
  return active;
}

/**
 * Smooth GPU marquee for overflowing track titles (static when title fits).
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

  const durSec = Math.max(8, Math.min(18, 6 + overflowPx / 28));

  return (
    <div
      ref={outerRef}
      dir="auto"
      className={`overflow-hidden whitespace-nowrap ${overflowPx > 0 ? 'title-marquee-mask' : ''}`}
    >
      <span
        ref={innerRef}
        className={`text-lg sm:text-xl font-extrabold tracking-tight text-white ${
          overflowPx > 0 ? 'title-marquee-active' : 'block truncate'
        }`}
        style={
          overflowPx > 0
            ? ({
                '--marquee-dist': `${overflowPx}px`,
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
function PlayerScrubber({ fallbackDuration }: { fallbackDuration: number }) {
  const currentTime = usePlayerStore((s) => s.currentTime);
  const duration = usePlayerStore((s) => s.duration);
  const seek = usePlayerStore((s) => s.seek);

  const [scrubPreview, setScrubPreview] = useState<number | null>(null);
  const displayTime = scrubPreview ?? currentTime;
  const maxDur = duration > 0 ? duration : fallbackDuration || 1;

  return (
    <div className="relative w-full space-y-1.5 pt-1" data-no-dismiss="true">
      {scrubPreview !== null && (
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
        className="relative flex h-6 w-full touch-none select-none items-center cursor-pointer"
        value={[Math.min(maxDur, Math.max(0, displayTime))]}
        max={maxDur}
        step={0.5}
        aria-label="Audio progress"
        onValueChange={(vals) => {
          if (typeof vals[0] === 'number') setScrubPreview(vals[0]);
        }}
        onValueCommit={(vals) => {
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
        <Slider.Thumb className="block h-3.5 w-3.5 rounded-full bg-ivory-bright shadow-md focus:outline-none focus-visible:ring-2 focus-visible:ring-white/60 transition-transform hover:scale-125" />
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

interface CompanionPanelsProps {
  track: Track;
  isBlindMasked: boolean;
  fullscreenTab: FullscreenPanelTab;
  setFullscreenTab: (tab: FullscreenPanelTab) => void;
  echoesTracks: Track[];
  lyricsLoading: boolean;
  syncedLines: ParsedLyricLine[];
  plainLyrics: string | null;
  sourceLabel: string;
  onSelectTrack: () => void;
}

/**
 * Editorial Vinyl Liner-Note / Apple Music Synced Lyrics panel.
 * Subscribes only to primitive activeLyricIdx (~0.25Hz) — zero 4Hz re-renders.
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
  const containerRef = useRef<HTMLDivElement | null>(null);
  const activeRef = useRef<HTMLButtonElement | null>(null);
  const userScrollUntilRef = useRef(0);

  // Container-scoped smooth centering (never scrolls outer iOS Safari viewport)
  useEffect(() => {
    if (activeLyricIdx < 0 || Date.now() < userScrollUntilRef.current) return;
    const container = containerRef.current;
    const activeEl = activeRef.current;
    if (!container || !activeEl || typeof container.scrollTo !== 'function') return;
    const targetTop = activeEl.offsetTop - container.clientHeight / 2 + activeEl.clientHeight / 2;
    container.scrollTo({ top: Math.max(0, targetTop), behavior: 'smooth' });
  }, [activeLyricIdx]);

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
      <div
        ref={containerRef}
        onWheel={() => {
          userScrollUntilRef.current = Date.now() + 4000;
        }}
        onTouchStart={() => {
          userScrollUntilRef.current = Date.now() + 4000;
        }}
        className="relative h-full overflow-y-auto overscroll-contain [-webkit-overflow-scrolling:touch] lyrics-fade-mask px-5 py-24 space-y-4"
      >
        {syncedLines.map((line, i) => {
          const isActive = i === activeLyricIdx;
          const isAdjacent = activeLyricIdx >= 0 && Math.abs(i - activeLyricIdx) === 1;
          return (
            <button
              key={`${line.time}-${line.text.slice(0, 20)}`}
              ref={isActive ? activeRef : null}
              type="button"
              dir="auto"
              onClick={() => {
                triggerHaptic('selection');
                seek(line.time);
              }}
              style={
                isActive
                  ? {
                      textShadow:
                        '0 0 28px rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.45)',
                    }
                  : undefined
              }
              className={`block w-full text-left text-[20px] sm:text-[23px] font-extrabold tracking-tight leading-[1.38] origin-left transition-[transform,opacity] duration-[420ms] ease-[cubic-bezier(0.22,1,0.36,1)] will-change-transform cursor-pointer ${
                isActive
                  ? 'text-ivory-bright opacity-100 scale-100'
                  : isAdjacent
                    ? 'text-ivory-bright/90 opacity-45 scale-[0.93] hover:opacity-80'
                    : 'text-ivory-bright/80 opacity-[0.22] scale-[0.89] hover:opacity-65'
              }`}
            >
              {line.text}
            </button>
          );
        })}
      </div>
    );
  }
  if (plainLyrics) {
    return (
      <div className="h-full overflow-y-auto overscroll-contain [-webkit-overflow-scrolling:touch] lyrics-fade-mask px-5 py-8 space-y-4">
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
  lyricsLoading,
  syncedLines,
  plainLyrics,
  sourceLabel,
  onSelectTrack,
}: CompanionPanelsProps) {
  const queue = usePlayerStore((s) => s.queue);
  const currentIndex = usePlayerStore((s) => s.currentIndex);
  const playTracks = usePlayerStore((s) => s.playTracks);
  const showToast = useUiStore((s) => s.showToast);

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
              <button
                key={`${item.id}-${absIdx}`}
                type="button"
                onClick={() => {
                  playTracks(queue, absIdx, { sourceLabel });
                  onSelectTrack();
                }}
                style={
                  isCur
                    ? {
                        borderColor:
                          'rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.35)',
                        background: 'rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.12)',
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
                    {item.artist}
                  </div>
                </div>
                {item.duration_formatted && item.duration_formatted !== '0:00' && (
                  <span className="text-[10px] font-mono tabular-nums text-slate-400">
                    {item.duration_formatted}
                  </span>
                )}
              </button>
            );
          })
        )}
      </Tabs.Content>

      {/* Echoes 3.0 Tab */}
      <Tabs.Content
        value="echoes"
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
                onClick={() => {
                  triggerHaptic('medium');
                  const radioQueue = artistSpacedShuffle(echoesTracks);
                  const firstNext = radioQueue[0];
                  playTracks([track, ...radioQueue], radioQueue.length > 0 ? 1 : 0, {
                    sourceLabel: `Echoes · ${track.artist}`,
                  });
                  showToast(
                    firstNext ? `Echoes Radio · ${firstNext.title}` : 'Echoes Radio started',
                  );
                  onSelectTrack();
                }}
                style={{
                  borderColor: 'rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.35)',
                  background: 'rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.14)',
                  color: 'var(--player-accent)',
                }}
                className="flex w-full items-center justify-center gap-2 rounded-2xl border py-2 text-xs font-bold hover:brightness-110 transition-all cursor-pointer"
              >
                <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Start Radio from this Track</span>
              </button>
            )}
            {echoesTracks.map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  playTracks([item, ...echoesTracks.filter((x) => x.id !== item.id)], 0, {
                    sourceLabel: 'Echoes',
                  });
                  onSelectTrack();
                }}
                className="flex w-full items-center gap-3 rounded-xl p-2 text-left hover:bg-white/5 transition-colors cursor-pointer"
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
                  <div dir="auto" className="text-xs font-bold text-white truncate">
                    {item.title}
                  </div>
                  <div dir="auto" className="text-[10px] text-slate-400 truncate">
                    {item.artist}
                  </div>
                </div>
                {item.duration_formatted && item.duration_formatted !== '0:00' && (
                  <span className="text-[10px] font-mono tabular-nums text-slate-400">
                    {item.duration_formatted}
                  </span>
                )}
              </button>
            ))}
          </>
        )}
      </Tabs.Content>
    </Tabs.Root>
  );
});

/**
 * Fullscreen Listening Studio — 0Hz root re-render isolation, dynamic cover color engine,
 * fluid clamp() viewport proportions, centered floating glass modal on mobile, and rAF gestures.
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
  const sleepTimerEndsAt = usePlayerStore((s) => s.sleepTimerEndsAt);

  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const nextTrack = usePlayerStore((s) => s.nextTrack);
  const prevTrack = usePlayerStore((s) => s.prevTrack);
  const toggleShuffle = usePlayerStore((s) => s.toggleShuffle);
  const cycleRepeat = usePlayerStore((s) => s.cycleRepeat);
  const setVolume = usePlayerStore((s) => s.setVolume);
  const setSleepTimer = usePlayerStore((s) => s.setSleepTimer);

  const favorites = useLibraryStore((s) => s.favorites);
  const trackStats = useLibraryStore((s) => s.tasteProfile.trackStats);
  const toggleFavorite = useLibraryStore((s) => s.toggleFavorite);

  // Centered floating glass modal on mobile (< lg) + springy close animation
  const [mobileModalOpen, setMobileModalOpen] = useState(false);
  const [isClosing, setIsClosing] = useState(false);
  const [sleepCountdown, setSleepCountdown] = useState('');

  const handleAnimatedClose = () => {
    if (isClosing) return;
    setIsClosing(true);
    setTimeout(() => {
      setIsClosing(false);
      closeFullscreen();
    }, 220);
  };
  const [isOfflineSaved, setIsOfflineSaved] = useState(false);
  const [downloadingTrackId, setDownloadingTrackId] = useState<string | null>(null);
  const isDownloading = Boolean(track && downloadingTrackId === track.id);

  // Zero-re-render rAF gesture refs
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

  // Sync dynamic cover color on track change
  useEffect(() => {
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

  const lyricsQuery = useTrackLyrics(
    track,
    fullscreenOpen && (fullscreenTab === 'lyrics' || mobileModalOpen),
  );
  const hasSyncedLyrics = Boolean(lyricsQuery.data?.synced.length);

  // Echoes 3.0: Sub-filter + Room + Era-proximity + Taste-weighted Sonic Graph
  const echoesTracks = useMemo<Track[]>(() => {
    if (!catalog || !track) return [];
    return computeEchoesTracks(track, catalog.tracks, trackStats, 20);
  }, [catalog, track, trackStats]);

  // Lock background page scroll & hide outer scrollbar while FullscreenPlayer is open
  useEffect(() => {
    if (!fullscreenOpen || typeof document === 'undefined') return;
    const prevHtmlOverflow = document.documentElement.style.overflow;
    const prevBodyOverflow = document.body.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    document.body.style.overflow = 'hidden';
    return () => {
      document.documentElement.style.overflow = prevHtmlOverflow;
      document.body.style.overflow = prevBodyOverflow;
    };
  }, [fullscreenOpen]);

  // Escape key dismiss (respecting nested dialogs)
  useEffect(() => {
    if (!fullscreenOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !mobileModalOpen && !sleepModalOpen && !addToPlaylistTrack) {
        setIsClosing(true);
        setTimeout(() => {
          setIsClosing(false);
          closeFullscreen();
        }, 220);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullscreenOpen, mobileModalOpen, sleepModalOpen, addToPlaylistTrack, closeFullscreen]);

  if (!fullscreenOpen || !track) return null;

  const isFav = favorites.includes(track.id);
  const displayTitle = isBlindMasked ? 'Blind Listen' : track.title;
  const displayCover = isBlindMasked ? FALLBACK_COVER : getTrackCoverUrl(track);
  const primaryArtist = track.artist.split(/[;,]/)[0]?.trim() || track.artist;
  const roomName = getPrimaryRoom(track);
  const primaryRoom = track.playlists.find((p) => !isEraPlaylist(p)) ?? '';
  const primaryGenre = track.genres[0] ?? '';
  const trackIsPersian = isPersianTrack(track);
  const eraPl = !trackIsPersian ? track.playlists.find((p) => isEraPlaylist(p)) : undefined;

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    if (mobileModalOpen) return;
    const target = e.target as HTMLElement;
    if (target.closest('button, input, [role="slider"], [data-no-dismiss]')) return;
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
        const clampedY = Math.min(260, dy);
        rootRef.current.style.transform = `translate3d(0, ${clampedY}px, 0)`;
        rootRef.current.style.opacity = String(Math.max(0.6, 1 - clampedY / 520));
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
        handleAnimatedClose();
      } else if (rootRef.current) {
        rootRef.current.style.transition =
          'transform 300ms cubic-bezier(0.22, 1, 0.36, 1), opacity 250ms ease';
        rootRef.current.style.transform = '';
        rootRef.current.style.opacity = '';
      }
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
      className={`${
        isClosing ? 'player-exit-spring' : 'player-enter-spring'
      } fixed inset-0 z-[60] flex flex-col h-[100dvh] overflow-hidden bg-obsidian-950 text-ivory-bright pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)]`}
    >
      {/* Seamless Full-Bleed Cover-Driven Ambient Halo (zero box seam, radiates organically behind artwork) */}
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

      {/* Top Studio Bar */}
      <div className="relative z-10 flex items-center justify-between gap-3 px-4 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-2.5 sm:px-6 border-b border-white/8 flex-shrink-0">
        <button
          type="button"
          onClick={() => {
            triggerHaptic('light');
            handleAnimatedClose();
          }}
          aria-label="Collapse player"
          className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
        >
          <ChevronDown className="h-5 w-5" aria-hidden="true" />
        </button>

        <div className="text-center min-w-0">
          <div
            style={{ color: 'var(--player-accent)' }}
            className="text-[10px] font-mono font-bold uppercase tracking-[0.18em] truncate"
          >
            {isBlindMasked ? 'UNMARKED PRESSING' : sourceLabel || roomName || 'NOW PLAYING'}
          </div>
        </div>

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
          className={`inline-flex h-10 items-center justify-center gap-1.5 rounded-full border px-3 text-xs font-bold transition-colors cursor-pointer ${
            sleepCountdown
              ? ''
              : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white'
          }`}
        >
          <Moon className="h-4 w-4" aria-hidden="true" />
          {sleepCountdown && (
            <span className="font-mono text-[11px] tabular-nums">{sleepCountdown}</span>
          )}
        </button>
      </div>

      {/* Main 2-Col Desktop / 2-Zone Ergonomic Mobile Listening Studio */}
      <div className="relative z-10 mx-auto grid w-full max-w-5xl flex-1 min-h-0 grid-cols-1 lg:grid-cols-2 lg:gap-10 px-5 py-3 sm:px-8 sm:py-5 items-center">
        {/* Left / Primary Stage */}
        <div className="flex flex-col justify-center gap-[clamp(16px,3dvh,28px)] w-full max-w-md mx-auto my-auto">
          {/* Upper Stage: Fluid Viewport-Proportional Artwork (tight cohesive sculpture across all heights) */}
          <div data-artwork-stage="true" className="flex items-center justify-center">
            <div className="relative w-[clamp(200px,min(84vw,42dvh),368px)] lg:w-[clamp(320px,38dvh,390px)] aspect-square select-none">
              {/* GPU-composited cover-tinted ambient shadow layer (animates opacity only) */}
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -inset-3 rounded-[32px] transition-opacity duration-500"
                style={{
                  opacity: isPlaying ? 0.85 : 0.3,
                  background:
                    'radial-gradient(circle, rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.38) 0%, transparent 72%)',
                }}
              />
              <img
                ref={artworkRef}
                src={displayCover}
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
                className={`relative z-10 h-full w-full rounded-[26px] object-cover border border-white/14 shadow-[0_24px_60px_rgba(0,0,0,0.75)] transition-transform duration-500 ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  isPlaying ? 'scale-100' : 'scale-[0.92] opacity-90'
                }`}
              />
            </div>
          </div>

          {/* Lower Thumb-Ergonomic Control Dock (tight rhythm, zero dead voids) */}
          <div className="flex-shrink-0 w-full space-y-3.5 sm:space-y-4 pb-[max(0.5rem,env(safe-area-inset-bottom))] lg:pb-0">
            {/* Track Meta + Quick Actions */}
            <div className="flex w-full items-center justify-between gap-3">
              <div className="min-w-0 flex-1">
                <MarqueeTitle text={displayTitle} />
                {isBlindMasked ? (
                  <BlindCountdownSubtitle />
                ) : (
                  <button
                    type="button"
                    dir="auto"
                    onClick={() => {
                      closeFullscreen();
                      navigate(`/artist/${encodeURIComponent(primaryArtist)}`);
                    }}
                    className="text-xs sm:text-sm font-semibold text-slate-400 hover:text-white truncate mt-0.5 block max-w-full text-left transition-colors cursor-pointer"
                  >
                    {track.artist}
                  </button>
                )}
              </div>
              <div className="flex items-center gap-1.5 flex-shrink-0">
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
                        usePlayerStore.getState().queue[usePlayerStore.getState().currentIndex]
                          ?.id === targetId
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
                  className={`inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-white/5 transition-colors cursor-pointer ${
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

            {/* Single-Row Non-Scrolling Metadata Pills: Primary Room · Year · Genre */}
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
                      borderColor: 'rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.34)',
                      background: 'rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.13)',
                      color: 'var(--player-accent)',
                    }}
                    className="inline-flex items-center gap-1 min-w-0 max-w-[46%] rounded-full border px-2.5 py-1 text-[10px] font-bold hover:brightness-115 transition-all cursor-pointer"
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
                      className="inline-flex items-center gap-1 flex-shrink-0 rounded-full border border-white/10 bg-white/[0.06] px-2.5 py-1 text-[10px] font-mono font-bold text-slate-200 hover:bg-white/14 transition-colors cursor-pointer"
                    >
                      <span>{track.year}</span>
                      <span aria-hidden="true" className="opacity-60">
                        ↗
                      </span>
                    </button>
                  ) : (
                    <span className="inline-flex items-center flex-shrink-0 rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1 text-[10px] font-mono font-bold text-slate-300">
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
                    className="inline-flex items-center gap-1 min-w-0 flex-1 max-w-[42%] rounded-full border border-white/10 bg-white/[0.06] px-2.5 py-1 text-[10px] font-bold text-slate-200 hover:bg-white/14 hover:text-white transition-colors cursor-pointer"
                  >
                    <span className="truncate">{primaryGenre}</span>
                    <span aria-hidden="true" className="opacity-60 flex-shrink-0">
                      ↗
                    </span>
                  </button>
                )}
              </div>
            )}

            {/* Isolated 4Hz Scrubber */}
            <PlayerScrubber fallbackDuration={track.duration || 1} />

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
                  { key: 'echoes', label: 'Echoes', icon: Sparkles, dot: false },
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

        {/* Desktop Right Stage: Companion Tabs */}
        <div className="hidden lg:flex lg:h-[min(600px,calc(100dvh-116px))] flex-col rounded-3xl border border-white/10 bg-obsidian-900/75 backdrop-blur-xl overflow-hidden shadow-2xl">
          <CompanionTabs
            track={track}
            isBlindMasked={isBlindMasked}
            fullscreenTab={fullscreenTab}
            setFullscreenTab={setFullscreenTab}
            echoesTracks={echoesTracks}
            lyricsLoading={lyricsQuery.isLoading}
            syncedLines={lyricsQuery.data?.synced ?? []}
            plainLyrics={lyricsQuery.data?.plain ?? null}
            sourceLabel={sourceLabel}
            onSelectTrack={() => {}}
          />
        </div>
      </div>

      {/* Mobile Centered Floating Glass Modal for Lyrics / Up Next / Echoes */}
      <Dialog.Root open={mobileModalOpen} onOpenChange={setMobileModalOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-[75] bg-obsidian-950/70 backdrop-blur-md" />
          <Dialog.Content
            aria-describedby={undefined}
            className="modal-pop-spring fixed left-1/2 top-1/2 z-[80] flex w-[min(92vw,440px)] h-[min(78dvh,620px)] flex-col rounded-[28px] border border-white/14 bg-obsidian-900/92 backdrop-blur-2xl text-ivory-bright shadow-[0_24px_80px_rgba(0,0,0,0.75)] overflow-hidden focus:outline-none"
          >
            {/* Compact Persistent Track Header inside Modal */}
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
                    {isBlindMasked ? 'Unmarked Pressing' : track.artist}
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
              lyricsLoading={lyricsQuery.isLoading}
              syncedLines={lyricsQuery.data?.synced ?? []}
              plainLyrics={lyricsQuery.data?.plain ?? null}
              sourceLabel={sourceLabel}
              onSelectTrack={() => {}}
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
