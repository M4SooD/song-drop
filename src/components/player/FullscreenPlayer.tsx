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
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { getPrimaryRoom, getTrackCoverUrl } from '@/data/homeContexts';
import { useCatalog, useTrackLyrics } from '@/hooks/useCatalog';
import { downloadTrackOffline, hasOfflineTrack } from '@/services/offlineVault';
import { triggerHaptic } from '@/services/telegram';
import { useLibraryStore } from '@/stores/libraryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { type FullscreenPanelTab, useUiStore } from '@/stores/uiStore';
import { artistSpacedShuffle, computeEchoesTracks, formatDuration } from '@/workers/catalogEngine';

const SLEEP_OPTIONS = [15, 30, 45, 60];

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
  const showToast = useUiStore((s) => s.showToast);
  const blindMaskedTrackId = useUiStore((s) => s.blindMaskedTrackId);

  const queue = usePlayerStore((s) => s.queue);
  const currentIndex = usePlayerStore((s) => s.currentIndex);
  const track = queue[currentIndex] ?? null;
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const isBuffering = usePlayerStore((s) => s.isBuffering);
  const isShuffle = usePlayerStore((s) => s.isShuffle);
  const repeatMode = usePlayerStore((s) => s.repeatMode);
  const volume = usePlayerStore((s) => s.volume);
  const currentTime = usePlayerStore((s) => s.currentTime);
  const duration = usePlayerStore((s) => s.duration);
  const sourceLabel = usePlayerStore((s) => s.sourceLabel);
  const sleepTimerEndsAt = usePlayerStore((s) => s.sleepTimerEndsAt);

  const togglePlay = usePlayerStore((s) => s.togglePlay);
  const nextTrack = usePlayerStore((s) => s.nextTrack);
  const prevTrack = usePlayerStore((s) => s.prevTrack);
  const toggleShuffle = usePlayerStore((s) => s.toggleShuffle);
  const cycleRepeat = usePlayerStore((s) => s.cycleRepeat);
  const setVolume = usePlayerStore((s) => s.setVolume);
  const seek = usePlayerStore((s) => s.seek);
  const playTracks = usePlayerStore((s) => s.playTracks);
  const setSleepTimer = usePlayerStore((s) => s.setSleepTimer);

  const favorites = useLibraryStore((s) => s.favorites);
  const trackStats = useLibraryStore((s) => s.tasteProfile.trackStats);
  const toggleFavorite = useLibraryStore((s) => s.toggleFavorite);

  // Mobile in-place panel switch (zero scrolling inside Now Playing, 100% native scroll inside Lyrics/Queue/Echoes)
  const [mobilePanelOpen, setMobilePanelOpen] = useState(false);
  const activeLyricRef = useRef<HTMLButtonElement | null>(null);
  const userLyricScrollUntilRef = useRef(0);

  // Tactile horizontal artwork swipe-to-skip & vertical swipe-down to dismiss
  const [swipeX, setSwipeX] = useState(0);
  const [dismissY, setDismissY] = useState(0);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const dismissTouchYRef = useRef<number | null>(null);
  const [scrubPreview, setScrubPreview] = useState<number | null>(null);
  const [sleepCountdown, setSleepCountdown] = useState('');
  const [isOfflineSaved, setIsOfflineSaved] = useState(false);
  const [downloadingTrackId, setDownloadingTrackId] = useState<string | null>(null);
  const isDownloading = Boolean(track && downloadingTrackId === track.id);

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

  // Live mm:ss sleep timer badge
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

  const lyricsQuery = useTrackLyrics(track, fullscreenOpen && fullscreenTab === 'lyrics');

  // Active synced lyric line index
  const activeLyricIdx = useMemo(() => {
    const lines = lyricsQuery.data?.synced ?? [];
    if (!lines.length) return -1;
    let active = -1;
    for (let i = 0; i < lines.length; i++) {
      if ((lines[i]?.time ?? 0) <= currentTime + 0.25) active = i;
      else break;
    }
    return active;
  }, [lyricsQuery.data?.synced, currentTime]);

  // Auto-center active synced lyric line (pauses 4s on manual user scroll)
  useEffect(() => {
    if (activeLyricIdx < 0) return;
    if (Date.now() < userLyricScrollUntilRef.current) return;
    const el = activeLyricRef.current;
    if (el && typeof el.scrollIntoView === 'function') {
      el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }, [activeLyricIdx]);

  // Echoes 3.0: Sub-filter + Room + Era-proximity + Taste-weighted Sonic Graph
  const echoesTracks = useMemo<Track[]>(() => {
    if (!catalog || !track) return [];
    return computeEchoesTracks(track, catalog.tracks, trackStats, 20);
  }, [catalog, track, trackStats]);

  // Escape key dismiss
  useEffect(() => {
    if (!fullscreenOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !sleepModalOpen && !addToPlaylistTrack) {
        closeFullscreen();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [fullscreenOpen, sleepModalOpen, addToPlaylistTrack, closeFullscreen]);

  if (!fullscreenOpen || !track) return null;

  const isFav = favorites.includes(track.id);
  const isBlindMasked = blindMaskedTrackId === track.id;
  const remBlind = Math.max(0, 30 - Math.floor(currentTime));
  const displayTitle = isBlindMasked ? 'Blind Listen' : track.title;
  const displayArtist = isBlindMasked
    ? `Unmarked Pressing · Revealing in ${remBlind}s…`
    : track.artist;
  const displayCover = isBlindMasked ? '/assets/logo.png?v=5' : getTrackCoverUrl(track);
  const primaryArtist = track.artist.split(/[;,]/)[0]?.trim() || track.artist;
  const displayTime = scrubPreview ?? currentTime;
  const maxDur = duration > 0 ? duration : track.duration || 1;
  const roomName = getPrimaryRoom(track);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Fullscreen Listening Studio"
      onTouchStart={(e) => {
        const target = e.target as HTMLElement;
        if (target.closest('button, input, [role="slider"]')) return;
        dismissTouchYRef.current = e.touches[0]?.clientY ?? null;
      }}
      onTouchMove={(e) => {
        if (dismissTouchYRef.current === null) return;
        const dy = (e.touches[0]?.clientY ?? dismissTouchYRef.current) - dismissTouchYRef.current;
        if (dy > 16) setDismissY(Math.min(220, dy));
      }}
      onTouchEnd={() => {
        if (dismissY > 110) {
          triggerHaptic('light');
          closeFullscreen();
        }
        setDismissY(0);
        dismissTouchYRef.current = null;
      }}
      style={
        dismissY > 0
          ? {
              transform: `translateY(${dismissY}px)`,
              opacity: Math.max(0.65, 1 - dismissY / 500),
            }
          : undefined
      }
      className="fixed inset-0 z-[60] flex flex-col h-[100dvh] overflow-hidden bg-obsidian-950 text-ivory-bright transition-transform duration-200"
    >
      {/* Cover-Driven Ambient Stage Glow (100% opaque base, zero background bleed-through) */}
      {!isBlindMasked && (
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 overflow-hidden">
          <img
            src={displayCover}
            alt=""
            aria-hidden="true"
            className="h-full w-full scale-125 object-cover opacity-[0.16] blur-3xl transition-opacity duration-700"
          />
          <div
            className="absolute inset-0"
            style={{
              background:
                'radial-gradient(ellipse 85% 65% at 50% 25%, rgba(7,8,12,0.45), rgba(7,8,12,0.96) 75%)',
            }}
          />
        </div>
      )}

      {/* Top Studio Bar */}
      <div className="relative z-10 flex items-center justify-between gap-3 px-4 py-3 sm:px-6 border-b border-white/8 flex-shrink-0">
        <button
          type="button"
          onClick={() => {
            triggerHaptic('light');
            if (mobilePanelOpen) {
              setMobilePanelOpen(false);
            } else {
              closeFullscreen();
            }
          }}
          aria-label={mobilePanelOpen ? 'Back to player' : 'Collapse player'}
          className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white cursor-pointer"
        >
          <ChevronDown className="h-5 w-5" aria-hidden="true" />
        </button>

        <div className="text-center min-w-0">
          {roomName && !isBlindMasked ? (
            <button
              type="button"
              onClick={() => {
                closeFullscreen();
                navigate(`/playlist/${encodeURIComponent(roomName)}`);
              }}
              className="text-[10px] font-mono font-bold uppercase tracking-widest text-amber-gold hover:text-white truncate transition-colors cursor-pointer"
            >
              {sourceLabel || roomName}
            </button>
          ) : (
            <div className="text-[10px] font-mono font-bold uppercase tracking-widest text-amber-gold truncate">
              {isBlindMasked ? 'UNMARKED PRESSING' : sourceLabel || 'Now Playing'}
            </div>
          )}
          <div className="text-xs font-semibold text-slate-400 truncate">
            {isBlindMasked ? 'Blind Listen' : track.album || String(track.year || 'The Song Drop')}
          </div>
        </div>

        <button
          type="button"
          onClick={() => setSleepModalOpen(true)}
          aria-label="Sleep timer"
          className={`inline-flex h-10 items-center justify-center gap-1.5 rounded-full border px-3 text-xs font-bold transition-colors cursor-pointer ${
            sleepCountdown
              ? 'border-amber-gold/40 bg-amber-gold/15 text-amber-gold'
              : 'border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white'
          }`}
        >
          <Moon className="h-4 w-4" aria-hidden="true" />
          {sleepCountdown && <span className="font-mono text-[11px]">{sleepCountdown}</span>}
        </button>
      </div>

      {/* Main 2-Col Desktop / In-Place Mobile Listening Studio (Zero nested player scroll) */}
      <div className="relative z-10 mx-auto grid w-full max-w-5xl flex-1 min-h-0 grid-cols-1 lg:grid-cols-2 gap-4 lg:gap-8 px-5 py-3 sm:px-8 sm:py-6 items-center">
        {/* Left Stage: Artwork + Controls (hidden on mobile when Lyrics/Queue/Echoes view is active) */}
        <div
          className={`${
            mobilePanelOpen ? 'hidden lg:flex' : 'flex'
          } flex-col items-center justify-between lg:justify-center h-full lg:h-auto space-y-3 sm:space-y-5 w-full max-w-md mx-auto`}
        >
          {/* Swipeable Artwork Sleeve with Subtle Tilt */}
          <div
            onTouchStart={(e) => {
              const t = e.touches[0];
              if (t) touchStartRef.current = { x: t.clientX, y: t.clientY };
            }}
            onTouchMove={(e) => {
              const t = e.touches[0];
              if (!t || !touchStartRef.current) return;
              const dx = t.clientX - touchStartRef.current.x;
              const dy = t.clientY - touchStartRef.current.y;
              if (Math.abs(dx) > Math.abs(dy)) {
                setSwipeX(Math.max(-90, Math.min(90, dx * 0.65)));
              }
            }}
            onTouchEnd={() => {
              if (swipeX < -42) {
                triggerHaptic('medium');
                nextTrack();
              } else if (swipeX > 42) {
                triggerHaptic('medium');
                prevTrack();
              }
              setSwipeX(0);
              touchStartRef.current = null;
            }}
            className="relative w-56 h-56 sm:w-72 sm:h-72 lg:w-80 lg:h-80 select-none flex-shrink-0"
          >
            <img
              src={displayCover}
              width={500}
              height={500}
              alt={displayTitle}
              onError={(e) => {
                const img = e.currentTarget;
                if (!img.dataset.fallback) {
                  img.dataset.fallback = '1';
                  img.src = '/assets/logo.png?v=5';
                }
              }}
              className={`relative z-10 h-full w-full rounded-3xl object-cover border border-white/12 shadow-2xl transition-transform duration-300 ${
                isPlaying ? 'scale-100' : 'scale-95 opacity-90'
              }`}
              style={
                swipeX !== 0
                  ? {
                      transform: `translateX(${swipeX}px) rotate(${(swipeX / 24).toFixed(1)}deg)`,
                      transition: 'none',
                    }
                  : undefined
              }
            />
          </div>

          {/* Track Meta + Quick Actions (Like + Add to Playlist!) */}
          <div className="flex w-full items-center justify-between gap-3">
            <div className="min-w-0 flex-1">
              <h2 className="text-lg sm:text-xl font-black text-white truncate">{displayTitle}</h2>
              {isBlindMasked ? (
                <p className="text-xs sm:text-sm font-semibold text-slate-400 truncate mt-0.5">
                  {displayArtist}
                </p>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    closeFullscreen();
                    navigate(`/artist/${encodeURIComponent(primaryArtist)}`);
                  }}
                  className="text-xs sm:text-sm font-semibold text-slate-400 hover:text-amber-gold truncate mt-0.5 block max-w-full text-left transition-colors cursor-pointer"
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
                    : 'text-slate-300 hover:bg-white/15 hover:text-amber-gold'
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
                className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-300 hover:bg-white/15 hover:text-amber-gold transition-colors cursor-pointer"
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
                aria-label={isFav ? 'Remove from Liked Songs' : 'Save to Liked Songs'}
                className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-300 hover:bg-white/15 hover:text-rose-400 transition-colors cursor-pointer"
              >
                <Heart
                  className={`h-4 w-4 ${isFav ? 'fill-current text-rose-400' : ''}`}
                  aria-hidden="true"
                />
              </button>
            </div>
          </div>

          {/* Radix Precision Scrubber with Floating Timecode */}
          <div className="w-full space-y-1.5">
            {scrubPreview !== null && (
              <div className="text-center font-mono text-[11px] font-bold text-amber-gold">
                {formatDuration(scrubPreview)}
              </div>
            )}
            <Slider.Root
              className="relative flex h-5 w-full touch-none select-none items-center cursor-pointer"
              value={[Math.min(maxDur, displayTime)]}
              max={maxDur}
              step={0.5}
              aria-label="Track progress"
              onValueChange={(vals) => {
                if (typeof vals[0] === 'number') setScrubPreview(vals[0]);
              }}
              onValueCommit={(vals) => {
                if (typeof vals[0] === 'number') seek(vals[0]);
                setScrubPreview(null);
              }}
            >
              <Slider.Track className="relative h-1.5 grow rounded-full bg-white/12 overflow-hidden">
                <Slider.Range className="absolute h-full rounded-full bg-gradient-to-r from-amber-gold to-amber-soft" />
              </Slider.Track>
              <Slider.Thumb className="block h-3.5 w-3.5 rounded-full bg-matte-ivory shadow-md focus:outline-none focus:ring-2 focus:ring-amber-gold" />
            </Slider.Root>
            <div className="flex justify-between font-mono text-[11px] text-slate-400">
              <span>{formatDuration(displayTime)}</span>
              <span>{formatDuration(maxDur)}</span>
            </div>
          </div>

          {/* Transport Controls */}
          <div className="flex w-full items-center justify-between px-2">
            <button
              type="button"
              onClick={() => {
                triggerHaptic('selection');
                toggleShuffle();
              }}
              aria-label="Toggle shuffle"
              className={`inline-flex h-10 w-10 items-center justify-center rounded-full transition-colors cursor-pointer ${
                isShuffle ? 'text-amber-gold bg-amber-gold/10' : 'text-slate-400 hover:text-white'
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
              className="inline-flex h-16 w-16 items-center justify-center rounded-full bg-matte-ivory text-obsidian-950 shadow-2xl hover:bg-white active:scale-95 transition-all cursor-pointer"
            >
              {isBuffering ? (
                <Loader2 className="h-6 w-6 animate-spin" aria-hidden="true" />
              ) : isPlaying ? (
                <Pause className="h-6 w-6 fill-current" aria-hidden="true" />
              ) : (
                <Play className="h-6 w-6 fill-current ml-0.5" aria-hidden="true" />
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
                triggerHaptic('selection');
                cycleRepeat();
              }}
              aria-label={`Repeat mode: ${repeatMode}`}
              className={`inline-flex h-10 w-10 items-center justify-center rounded-full transition-colors cursor-pointer ${
                repeatMode !== 'off'
                  ? 'text-amber-gold bg-amber-gold/10'
                  : 'text-slate-400 hover:text-white'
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
          <div className="hidden sm:flex w-full items-center gap-3 pt-1">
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
          {/* Mobile Bottom In-Place Switcher (Lyrics · Up Next · Echoes — zero scroll in player) */}
          <div className="grid lg:hidden w-full grid-cols-3 gap-2 pt-1 pb-[env(safe-area-inset-bottom)]">
            {(
              [
                { key: 'lyrics', label: 'Lyrics', icon: Mic2 },
                { key: 'queue', label: 'Up Next', icon: ListMusic },
                { key: 'echoes', label: 'Echoes', icon: Sparkles },
              ] as const
            ).map(({ key, label, icon: Icon }) => (
              <button
                key={key}
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  setFullscreenTab(key);
                  setMobilePanelOpen(true);
                }}
                className="inline-flex items-center justify-center gap-1.5 rounded-2xl border border-white/10 bg-white/[0.05] py-2.5 text-xs font-bold text-slate-200 hover:bg-white/10 hover:text-amber-gold transition-colors cursor-pointer"
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{label}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Right Stage: Companion Tabs (Desktop always visible; Mobile full-height in-place with 100% native scroll) */}
        <Tabs.Root
          value={fullscreenTab}
          onValueChange={(v) => setFullscreenTab(v as FullscreenPanelTab)}
          className={`${
            mobilePanelOpen ? 'flex h-full min-h-0' : 'hidden lg:flex lg:h-[540px]'
          } flex-col rounded-3xl border border-white/10 bg-obsidian-900/80 overflow-hidden`}
        >
          <Tabs.List className="grid grid-cols-3 border-b border-white/8 p-1.5 gap-1">
            <Tabs.Trigger
              value="lyrics"
              className={`inline-flex items-center justify-center gap-1.5 rounded-2xl py-2 text-xs font-bold transition-colors cursor-pointer ${
                fullscreenTab === 'lyrics'
                  ? 'bg-white/12 text-white shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Mic2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Lyrics</span>
            </Tabs.Trigger>
            <Tabs.Trigger
              value="queue"
              className={`inline-flex items-center justify-center gap-1.5 rounded-2xl py-2 text-xs font-bold transition-colors cursor-pointer ${
                fullscreenTab === 'queue'
                  ? 'bg-white/12 text-white shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <ListMusic className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Up Next</span>
            </Tabs.Trigger>
            <Tabs.Trigger
              value="echoes"
              className={`inline-flex items-center justify-center gap-1.5 rounded-2xl py-2 text-xs font-bold transition-colors cursor-pointer ${
                fullscreenTab === 'echoes'
                  ? 'bg-white/12 text-white shadow-sm'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Echoes</span>
            </Tabs.Trigger>
          </Tabs.List>

          {/* Synced Lyrics Panel (100% native touch scroll + auto-center active line) */}
          <Tabs.Content
            value="lyrics"
            onWheel={() => {
              userLyricScrollUntilRef.current = Date.now() + 4000;
            }}
            onTouchStart={() => {
              userLyricScrollUntilRef.current = Date.now() + 4000;
            }}
            className="flex-1 min-h-0 overflow-y-auto overscroll-contain [-webkit-overflow-scrolling:touch] p-4 space-y-3"
          >
            {isBlindMasked ? (
              <div className="flex h-full items-center justify-center text-center text-xs text-slate-400 px-4">
                Blind Listen active — lyrics stay sealed until reveal.
              </div>
            ) : lyricsQuery.isLoading ? (
              <div className="flex h-full items-center justify-center text-xs text-slate-400">
                Loading lyrics…
              </div>
            ) : lyricsQuery.data?.synced.length ? (
              lyricsQuery.data.synced.map((line, i) => (
                <button
                  key={`${line.time}-${line.text.slice(0, 16)}`}
                  ref={i === activeLyricIdx ? activeLyricRef : null}
                  type="button"
                  dir="auto"
                  onClick={() => {
                    triggerHaptic('selection');
                    seek(line.time);
                  }}
                  className={`block w-full text-left text-sm sm:text-base font-bold leading-relaxed transition-colors cursor-pointer ${
                    i === activeLyricIdx
                      ? 'text-amber-gold'
                      : 'text-slate-400/75 hover:text-slate-200'
                  }`}
                >
                  {line.text}
                </button>
              ))
            ) : lyricsQuery.data?.plain ? (
              <pre className="whitespace-pre-wrap font-sans text-sm leading-relaxed text-slate-300">
                {lyricsQuery.data.plain}
              </pre>
            ) : (
              <div className="flex h-full items-center justify-center text-xs text-slate-500">
                No synced lyrics found for this pressing.
              </div>
            )}
          </Tabs.Content>

          {/* Up Next Queue Panel (100% native touch scroll) */}
          <Tabs.Content
            value="queue"
            className="flex-1 min-h-0 overflow-y-auto overscroll-contain [-webkit-overflow-scrolling:touch] p-3 space-y-1.5"
          >
            {queue.slice(Math.max(0, currentIndex), currentIndex + 40).map((item, offset) => {
              const absIdx = Math.max(0, currentIndex) + offset;
              const isCur = absIdx === currentIndex;
              return (
                <button
                  key={`${item.id}-${absIdx}`}
                  type="button"
                  onClick={() => playTracks(queue, absIdx, { sourceLabel })}
                  className={`flex w-full items-center gap-3 rounded-xl p-2 text-left transition-colors cursor-pointer ${
                    isCur ? 'bg-amber-gold/12 border border-amber-gold/30' : 'hover:bg-white/5'
                  }`}
                >
                  <img
                    loading="lazy"
                    src={getTrackCoverUrl(item)}
                    width={36}
                    height={36}
                    alt={item.title}
                    className="h-9 w-9 rounded-lg object-cover flex-shrink-0"
                  />
                  <div className="min-w-0 flex-1">
                    <div
                      className={`text-xs font-bold truncate ${isCur ? 'text-amber-gold' : 'text-white'}`}
                    >
                      {item.title}
                    </div>
                    <div className="text-[10px] text-slate-400 truncate">{item.artist}</div>
                  </div>
                  <span className="text-[10px] font-mono text-slate-500">
                    {item.duration_formatted}
                  </span>
                </button>
              );
            })}
          </Tabs.Content>

          {/* Echoes 3.0 Panel (100% native touch scroll) */}
          <Tabs.Content
            value="echoes"
            className="flex-1 min-h-0 overflow-y-auto overscroll-contain [-webkit-overflow-scrolling:touch] p-3 space-y-2"
          >
            {isBlindMasked ? (
              <div className="flex h-full items-center justify-center text-center text-xs text-slate-400 px-4">
                Blind Listen active — Echoes reveal after the track unmasks.
              </div>
            ) : (
              <>
                {echoesTracks.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('medium');
                      playTracks([track, ...artistSpacedShuffle(echoesTracks)], 0, {
                        sourceLabel: `Echoes · ${track.artist}`,
                      });
                      showToast('Echoes Radio started');
                    }}
                    className="flex w-full items-center justify-center gap-2 rounded-2xl bg-amber-gold/15 border border-amber-gold/30 py-2 text-xs font-bold text-amber-gold hover:bg-amber-gold/25 transition-colors cursor-pointer"
                  >
                    <Radio className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Start Radio from this Track</span>
                  </button>
                )}
                {echoesTracks.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() =>
                      playTracks([item, ...echoesTracks.filter((x) => x.id !== item.id)], 0, {
                        sourceLabel: 'Echoes',
                      })
                    }
                    className="flex w-full items-center gap-3 rounded-xl p-2 text-left hover:bg-white/5 transition-colors cursor-pointer"
                  >
                    <img
                      loading="lazy"
                      src={getTrackCoverUrl(item)}
                      width={36}
                      height={36}
                      alt={item.title}
                      className="h-9 w-9 rounded-lg object-cover flex-shrink-0"
                    />
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-bold text-white truncate">{item.title}</div>
                      <div className="text-[10px] text-slate-400 truncate">{item.artist}</div>
                    </div>
                    <span className="text-[10px] font-mono text-slate-500">
                      {item.duration_formatted}
                    </span>
                  </button>
                ))}
              </>
            )}
          </Tabs.Content>
        </Tabs.Root>
      </div>

      {/* Radix Sleep Timer Dialog */}
      <Dialog.Root open={sleepModalOpen} onOpenChange={setSleepModalOpen}>
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-sm" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-[110] w-[92vw] max-w-xs -translate-x-1/2 -translate-y-1/2 rounded-3xl border border-white/12 bg-obsidian-900 p-5 text-ivory-bright shadow-2xl space-y-4">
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
                    setSleepTimer(mins);
                    setSleepModalOpen(false);
                    showToast(`Sleep timer set for ${mins}m`);
                  }}
                  className="rounded-2xl border border-white/10 bg-white/5 py-2.5 text-xs font-bold text-white hover:border-amber-gold/40 hover:bg-amber-gold/10 cursor-pointer"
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
                Turn Off Timer
              </button>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
