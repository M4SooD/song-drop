import * as Dialog from '@radix-ui/react-dialog';
import * as Slider from '@radix-ui/react-slider';
import * as Tabs from '@radix-ui/react-tabs';
import type { Track } from '@shared/types';
import {
  ChevronDown,
  Heart,
  ListMusic,
  ListPlus,
  Loader2,
  Mic2,
  Moon,
  Pause,
  Play,
  Plus,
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
import { triggerHaptic } from '@/services/telegram';
import { useLibraryStore } from '@/stores/libraryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { type FullscreenPanelTab, useUiStore } from '@/stores/uiStore';
import {
  artistSpacedShuffle,
  formatDuration,
  isPersianTrack,
  sampleRandomTracks,
} from '@/workers/catalogEngine';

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
  const closeAddToPlaylist = useUiStore((s) => s.closeAddToPlaylist);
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
  const toggleFavorite = useLibraryStore((s) => s.toggleFavorite);
  const personalPlaylists = useLibraryStore((s) => s.personalPlaylists);
  const createPersonalPlaylist = useLibraryStore((s) => s.createPersonalPlaylist);
  const addTrackToPersonalPlaylist = useLibraryStore((s) => s.addTrackToPersonalPlaylist);

  // Tactile horizontal artwork swipe-to-skip & vertical swipe-down to dismiss
  const [swipeX, setSwipeX] = useState(0);
  const [dismissY, setDismissY] = useState(0);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const dismissTouchYRef = useRef<number | null>(null);
  const [scrubPreview, setScrubPreview] = useState<number | null>(null);
  const [newPlaylistName, setNewPlaylistName] = useState('');
  const [sleepCountdown, setSleepCountdown] = useState('');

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

  // Echoes 2.0: 20 curated sonic matches with strict bidirectional Persian quarantine
  const echoesTracks = useMemo<Track[]>(() => {
    if (!catalog || !track) return [];
    const curIsPersian = isPersianTrack(track);
    const curRooms = new Set(track.playlists);
    const curGenres = new Set(track.genres);
    const candidates = catalog.tracks.filter(
      (t) => !t.hidden && t.id !== track.id && isPersianTrack(t) === curIsPersian,
    );
    const scored = candidates
      .map((t) => {
        let score = 0;
        for (const p of t.playlists) if (curRooms.has(p)) score += 3;
        for (const g of t.genres) if (curGenres.has(g)) score += 2;
        return { track: t, score };
      })
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 60)
      .map((x) => x.track);
    return sampleRandomTracks(scored.length ? scored : candidates, 20);
  }, [catalog, track]);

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
      className="fixed inset-0 z-50 flex flex-col bg-obsidian-950/98 text-ivory-bright backdrop-blur-2xl overflow-y-auto transition-transform duration-200"
    >
      {/* Top Studio Bar */}
      <div className="flex items-center justify-between gap-3 px-4 py-3.5 sm:px-6 border-b border-white/8 flex-shrink-0">
        <button
          type="button"
          onClick={() => {
            triggerHaptic('light');
            closeFullscreen();
          }}
          aria-label="Collapse player"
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

      {/* Main 2-Col Desktop / 1-Col Mobile Listening Studio */}
      <div className="mx-auto grid w-full max-w-5xl flex-1 grid-cols-1 lg:grid-cols-2 gap-6 p-5 sm:p-8 items-center">
        {/* Left Stage: Artwork + Controls */}
        <div className="flex flex-col items-center space-y-5 w-full max-w-md mx-auto">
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
            className="relative w-64 h-64 sm:w-80 sm:h-80 select-none"
          >
            <div
              aria-hidden="true"
              className={`absolute -inset-4 rounded-3xl blur-3xl transition-opacity duration-700 ${
                isPlaying ? 'opacity-40' : 'opacity-20'
              }`}
              style={{
                background: 'radial-gradient(circle, rgba(246,184,86,0.5), transparent 70%)',
              }}
            />
            <img
              src={displayCover}
              width={500}
              height={500}
              alt={displayTitle}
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
        </div>

        {/* Right Stage: Companion Tabs (Lyrics / Up Next / Echoes) */}
        <Tabs.Root
          value={fullscreenTab}
          onValueChange={(v) => setFullscreenTab(v as FullscreenPanelTab)}
          className="flex h-[360px] lg:h-[520px] flex-col rounded-3xl border border-white/10 bg-obsidian-900/75 overflow-hidden"
        >
          <Tabs.List className="grid grid-cols-3 border-b border-white/8 p-1.5 gap-1">
            <Tabs.Trigger
              value="lyrics"
              className="inline-flex items-center justify-center gap-1.5 rounded-2xl py-2 text-xs font-bold text-slate-400 data-[state=active]:bg-white/10 data-[state=active]:text-white transition-colors cursor-pointer"
            >
              <Mic2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Lyrics</span>
            </Tabs.Trigger>
            <Tabs.Trigger
              value="queue"
              className="inline-flex items-center justify-center gap-1.5 rounded-2xl py-2 text-xs font-bold text-slate-400 data-[state=active]:bg-white/10 data-[state=active]:text-white transition-colors cursor-pointer"
            >
              <ListMusic className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Up Next</span>
            </Tabs.Trigger>
            <Tabs.Trigger
              value="echoes"
              className="inline-flex items-center justify-center gap-1.5 rounded-2xl py-2 text-xs font-bold text-slate-400 data-[state=active]:bg-white/10 data-[state=active]:text-white transition-colors cursor-pointer"
            >
              <Sparkles className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Echoes</span>
            </Tabs.Trigger>
          </Tabs.List>

          {/* Synced Lyrics Panel */}
          <Tabs.Content value="lyrics" className="flex-1 overflow-y-auto p-4 space-y-3">
            {lyricsQuery.isLoading ? (
              <div className="flex h-full items-center justify-center text-xs text-slate-400">
                Loading lyrics…
              </div>
            ) : lyricsQuery.data?.synced.length ? (
              lyricsQuery.data.synced.map((line, i) => (
                <button
                  key={`${line.time}-${line.text}`}
                  type="button"
                  onClick={() => {
                    triggerHaptic('selection');
                    seek(line.time);
                  }}
                  className={`block w-full text-left text-sm sm:text-base font-bold leading-relaxed transition-all cursor-pointer ${
                    i === activeLyricIdx
                      ? 'text-amber-gold scale-[1.01] origin-left'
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

          {/* Up Next Queue Panel */}
          <Tabs.Content value="queue" className="flex-1 overflow-y-auto p-3 space-y-1.5">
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

          {/* Echoes 2.0 Panel */}
          <Tabs.Content value="echoes" className="flex-1 overflow-y-auto p-3 space-y-2">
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

      {/* Radix Add to Playlist Dialog (New P1 Feature!) */}
      <Dialog.Root
        open={Boolean(addToPlaylistTrack)}
        onOpenChange={(open) => {
          if (!open) closeAddToPlaylist();
        }}
      >
        <Dialog.Portal>
          <Dialog.Overlay className="fixed inset-0 z-[100] bg-black/70 backdrop-blur-sm" />
          <Dialog.Content className="fixed left-1/2 top-1/2 z-[110] w-[92vw] max-w-sm -translate-x-1/2 -translate-y-1/2 rounded-3xl border border-white/12 bg-obsidian-900 p-5 text-ivory-bright shadow-2xl space-y-4">
            <div className="flex items-center justify-between">
              <Dialog.Title className="text-sm font-extrabold text-white">
                Add to Playlist
              </Dialog.Title>
              <Dialog.Close className="text-slate-400 hover:text-white cursor-pointer">
                <X className="h-4 w-4" aria-hidden="true" />
              </Dialog.Close>
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                const clean = newPlaylistName.trim();
                if (!clean || !addToPlaylistTrack) return;
                const created = createPersonalPlaylist(clean);
                addTrackToPersonalPlaylist(created.id, addToPlaylistTrack.id);
                setNewPlaylistName('');
                closeAddToPlaylist();
                showToast(`Added to "${created.name}"`);
              }}
              className="flex gap-2"
            >
              <input
                type="text"
                value={newPlaylistName}
                onChange={(e) => setNewPlaylistName(e.target.value)}
                placeholder="New playlist name…"
                className="flex-1 rounded-xl border border-white/12 bg-white/5 px-3 py-2 text-xs text-white placeholder:text-slate-500 focus:border-amber-gold/50 focus:outline-none"
              />
              <button
                type="submit"
                className="inline-flex items-center gap-1 rounded-xl bg-matte-ivory px-3 py-2 text-xs font-extrabold text-obsidian-950 hover:bg-white cursor-pointer"
              >
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Create</span>
              </button>
            </form>

            {personalPlaylists.length > 0 && addToPlaylistTrack && (
              <div className="max-h-48 overflow-y-auto space-y-1.5">
                {personalPlaylists.map((pl) => {
                  const alreadyIn = pl.trackIds.includes(addToPlaylistTrack.id);
                  return (
                    <button
                      key={pl.id}
                      type="button"
                      onClick={() => {
                        addTrackToPersonalPlaylist(pl.id, addToPlaylistTrack.id);
                        closeAddToPlaylist();
                        showToast(`Saved to "${pl.name}"`);
                      }}
                      className="flex w-full items-center justify-between rounded-xl border border-white/8 bg-white/[0.03] px-3 py-2.5 text-left text-xs font-bold text-white hover:border-amber-gold/40 hover:bg-white/[0.08] cursor-pointer"
                    >
                      <span className="truncate">{pl.name}</span>
                      <span className="text-[10px] text-slate-400">
                        {alreadyIn ? '✓ Added' : `${pl.trackIds.length} tracks`}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
    </div>
  );
}
