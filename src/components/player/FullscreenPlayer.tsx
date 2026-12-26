import * as Dialog from '@radix-ui/react-dialog';
import * as Slider from '@radix-ui/react-slider';
import type { Track } from '@shared/types';
import {
  CheckCircle2,
  ChevronDown,
  Download,
  Heart,
  ListMusic,
  ListPlus,
  Loader2,
  Moon,
  Pause,
  Play,
  Repeat,
  Repeat1,
  Send,
  Share2,
  Shuffle,
  SkipBack,
  SkipForward,
  SlidersHorizontal,
  Sparkles,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { useNavigate } from 'react-router';
import { CompanionTabs } from '@/components/player/CompanionTabs';
import { PlayerScrubber } from '@/components/player/PlayerScrubber';
import { MobileLyricWhisper } from '@/components/player/SyncedLyricsPanel';
import { FALLBACK_COVER, getPrimaryRoom, getTrackCoverUrl } from '@/data/homeContexts';
import { useCatalog } from '@/hooks/useCatalog';
import { useTrackLyrics } from '@/hooks/useTrackLyrics';
import { getAccumulatedListenSeconds } from '@/services/audioBridge';
import { audioEngine } from '@/services/audioEngine';
import {
  buildBlindQueue,
  markBlindTrackSeen,
  pickMatchingBlindTrack,
} from '@/services/blindListenEngine';
import { downloadTrackOffline, hasOfflineTrack } from '@/services/offlineVault';
import { getTelegramWebApp, triggerHaptic } from '@/services/telegram';
import { useAuthStore } from '@/stores/authStore';
import { useLibraryStore } from '@/stores/libraryStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';
import { isRtlText } from '@/utils/textDirection';
import {
  artistSpacedShuffle,
  computeEchoesTracks,
  formatArtistList,
  formatDuration,
  isEraPlaylist,
  isPersianTrack,
  splitTrackArtists,
} from '@/workers/catalogEngine';

const SLEEP_OPTIONS = [15, 30, 45, 60];
let adminCheckedKey = '';

const AdminTrackEditorDialog = lazy(() =>
  import('@/components/overlays/AdminTrackEditorDialog').then((m) => ({
    default: m.AdminTrackEditorDialog,
  })),
);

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
    // Subscribe to 4Hz currentTime tick, but compute real continuous listening % so seeking never fakes 95%
    void s.currentTime;
    const dur = s.duration > 10 ? s.duration : fallbackDur || 180;
    const listened = getAccumulatedListenSeconds(trackId);
    return Math.min(99, Math.floor((listened / dur) * 100));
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
  const maskClass = overflowPx > 0 ? (rtl ? 'title-marquee-mask-rtl' : 'title-marquee-mask') : '';

  return (
    <div
      ref={outerRef}
      dir={rtl ? 'rtl' : 'ltr'}
      className={`overflow-hidden whitespace-nowrap ${maskClass}`}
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
 * "Test Pressing Wax Seal" sleeve for Blind Listen.
 * Drives the 30s SVG ring directly at 60/120fps via rAF reading live HTMLAudioElement.currentTime;
 * stops rAF immediately once unmasked or paused.
 */
function TestPressingSealSleeve({ isPlaying, active }: { isPlaying: boolean; active: boolean }) {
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

      if (Math.abs(basePos - lastAudioPos) > 0.001) {
        lastAudioPos = basePos;
        anchorWallMs = now;
      }
      const driftSec =
        active && isPlaying && !audio.paused ? Math.min(0.22, (now - anchorWallMs) / 1000) : 0;
      const smoothPos = basePos + driftSec;
      const progress = Math.max(0, Math.min(1, smoothPos / 30));
      el.style.strokeDashoffset = String(circ * (1 - progress));
    };

    syncRing();
    if (!active || !isPlaying) return undefined;

    let rafId = 0;
    const tick = () => {
      syncRing();
      rafId = requestAnimationFrame(tick);
    };
    rafId = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(rafId);
  }, [active, isPlaying, circ]);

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

/**
 * Zero-cost gate wrapper: subscribes only to fullscreenOpen + current track existence
 * so catalog, lyrics, and 18+ player hooks stay unmounted while player is collapsed.
 */
export function FullscreenPlayer() {
  const fullscreenOpen = useUiStore((s) => s.fullscreenOpen);
  const track = usePlayerStore((s) => s.queue[s.currentIndex] ?? null);
  if (!fullscreenOpen || !track) return null;
  return <FullscreenPlayerStage track={track} />;
}

/**
 * Fullscreen Listening Studio — 0Hz root re-render isolation, dynamic dual-orb lighting,
 * Blind Listen Wax Seal, Liner-Note Whisper & Share, and centered floating modal.
 */
function FullscreenPlayerStage({ track }: { track: Track }) {
  const navigate = useNavigate();
  const { catalog } = useCatalog();

  const closeFullscreen = useUiStore((s) => s.closeFullscreen);
  const fullscreenTab = useUiStore((s) => s.fullscreenTab);
  const setFullscreenTab = useUiStore((s) => s.setFullscreenTab);
  const sleepModalOpen = useUiStore((s) => s.sleepModalOpen);
  const setSleepModalOpen = useUiStore((s) => s.setSleepModalOpen);
  const addToPlaylistTrack = useUiStore((s) => s.addToPlaylistTrack);
  const openAddToPlaylist = useUiStore((s) => s.openAddToPlaylist);
  const blindMaskedTrackId = useUiStore((s) => s.blindMaskedTrackId);
  const showToast = useUiStore((s) => s.showToast);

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
  const [likePop, setLikePop] = useState(false);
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
  const [adminEditOpen, setAdminEditOpen] = useState(false);
  const isAdmin = useAuthStore((s) => s.isAdmin);
  const authUser = useAuthStore((s) => s.user);
  const sessionToken = useAuthStore((s) => s.sessionToken);
  const setIsAdmin = useAuthStore((s) => s.setIsAdmin);

  useEffect(() => {
    const adminSecret =
      typeof sessionStorage !== 'undefined' ? sessionStorage.getItem('poabm_admin_secret') : null;
    if (!authUser && !sessionToken && !adminSecret) return;
    const key = `${authUser?.id ?? ''}:${sessionToken ?? ''}:${Boolean(adminSecret)}`;
    if (adminCheckedKey === key) return;
    adminCheckedKey = key;
    void import('@/services/adminClient')
      .then(({ verifyAdminSession }) => verifyAdminSession())
      .then((ok) => setIsAdmin(ok))
      .catch(() => {});
  }, [authUser, sessionToken, setIsAdmin]);
  const [sleepCountdown, setSleepCountdown] = useState('');
  const [isOfflineSaved, setIsOfflineSaved] = useState(false);
  const [downloadingTrackId, setDownloadingTrackId] = useState<string | null>(null);
  const [sendingTrackId, setSendingTrackId] = useState<string | null>(null);
  const [sentTrackId, setSentTrackId] = useState<string | null>(null);
  const isDownloading = downloadingTrackId === track.id;
  const isSending = sendingTrackId === track.id;
  const isSent = sentTrackId === track.id;

  // Stable Echoes session lock so clicking tracks inside Echoes does not regenerate a new list
  const [lockedEchoes, setLockedEchoes] = useState<{ seedId: string; tracks: Track[] } | null>(
    null,
  );
  const [radioActiveSeedId, setRadioActiveSeedId] = useState<string | null>(null);

  const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const collapseBtnRef = useRef<HTMLButtonElement | null>(null);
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

  const isBlindMasked = blindMaskedTrackId === track.id;

  // WCAG Focus Restoration: focus Collapse button on open & restore previous trigger focus on unmount
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const prevFocus = document.activeElement as HTMLElement | null;
    const raf = requestAnimationFrame(() => {
      collapseBtnRef.current?.focus({ preventScroll: true });
    });
    return () => {
      cancelAnimationFrame(raf);
      if (prevFocus?.isConnected && typeof prevFocus.focus === 'function') {
        prevFocus.focus({ preventScroll: true });
      }
    };
  }, []);

  // Track smooth 1.1s crossfade reveal when Blind Listen unmasks on the current track
  useEffect(() => {
    if (isBlindMasked) {
      setBlindRevealTrackId(track.id);
    } else if (blindRevealTrackId === track.id) {
      const t = setTimeout(() => setBlindRevealTrackId(null), 1200);
      return () => clearTimeout(t);
    } else if (blindRevealTrackId && blindRevealTrackId !== track.id) {
      setBlindRevealTrackId(null);
    }
    return undefined;
  }, [isBlindMasked, track.id, blindRevealTrackId]);

  const handleAnimatedClose = useCallback(() => {
    if (isClosing) return;
    setIsClosing(true);
    if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
    closeTimerRef.current = setTimeout(() => {
      setIsClosing(false);
      closeFullscreen();
    }, 220);
  }, [isClosing, closeFullscreen]);

  useEffect(
    () => () => {
      if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
      if (rafRef.current) cancelAnimationFrame(rafRef.current);
    },
    [],
  );

  // Clear stale fallback attribute on track change (MiniPlayer owns cover accent extraction)
  useEffect(() => {
    void track.id;
    if (artworkRef.current) {
      delete artworkRef.current.dataset.fallback;
    }
  }, [track.id]);

  // Reset locked Echoes only when track switches to something OUTSIDE the current Echoes list
  useEffect(() => {
    if (
      lockedEchoes &&
      lockedEchoes.seedId !== track.id &&
      !lockedEchoes.tracks.some((t) => t.id === track.id)
    ) {
      setLockedEchoes(null);
      setRadioActiveSeedId(null);
    }
  }, [track.id, lockedEchoes]);

  useEffect(() => {
    let cancelled = false;
    void hasOfflineTrack(track.id).then((saved) => {
      if (!cancelled) setIsOfflineSaved(saved);
    });
    return () => {
      cancelled = true;
    };
  }, [track.id]);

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

  // Always check lyrics when player is open (edge-cached) so mobile whisper & Lyrics tab stay accurate
  const lyricsQuery = useTrackLyrics(track, !isBlindMasked);
  const syncedLines = useMemo(() => lyricsQuery.data?.synced ?? [], [lyricsQuery.data?.synced]);
  const plainLyrics = lyricsQuery.data?.plain ?? null;

  // Compute Echoes 3.1 only when Echoes panel is active and not already session-locked
  const isEchoesVisible = fullscreenTab === 'echoes';
  const computedEchoes = useMemo<Track[]>(() => {
    if (!catalog || lockedEchoes || !isEchoesVisible) return [];
    return computeEchoesTracks(track, catalog.tracks, trackStats, 20);
  }, [catalog, track, trackStats, lockedEchoes, isEchoesVisible]);

  const echoesTracks = lockedEchoes?.tracks ?? computedEchoes;
  const activeSeedId = lockedEchoes?.seedId ?? track.id;
  const radioActive = Boolean(activeSeedId && radioActiveSeedId === activeSeedId);

  // Lock background page scroll with zero layout shift (html scrollbar-gutter: stable) + non-passive wheel block
  useEffect(() => {
    if (typeof document === 'undefined') return;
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
  }, []);

  // WCAG Focus Trap + Desktop Keyboard Shortcuts (Space, Arrows, Shift+Arrows, L, Escape)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (sleepModalOpen || addToPlaylistTrack || adminEditOpen) return;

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
        handleAnimatedClose();
        return;
      }

      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.isContentEditable)
      ) {
        return;
      }

      const targetRole = target instanceof Element ? target.getAttribute('role') : null;

      if (e.code === 'Space' && target?.tagName !== 'BUTTON' && targetRole !== 'slider') {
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

      if ((e.key === 'ArrowRight' || e.key === 'ArrowLeft') && targetRole !== 'slider') {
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
    mobileModalOpen,
    sleepModalOpen,
    addToPlaylistTrack,
    adminEditOpen,
    handleAnimatedClose,
    togglePlay,
    nextTrack,
    prevTrack,
    toggleFavorite,
    showToast,
  ]);

  const isFav = favorites.includes(track.id);
  const displayTitle = isBlindMasked ? 'Blind Listen' : track.title;
  const displayCover = isBlindMasked ? FALLBACK_COVER : getTrackCoverUrl(track);
  const primaryArtist = track.artist.split(/[;,]/)[0]?.trim() || track.artist;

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

  const handleStartRadio = useCallback(() => {
    if (radioActive || !echoesTracks.length) return;
    triggerHaptic('medium');
    const seedId = activeSeedId || track.id;
    const radioQueue = artistSpacedShuffle(echoesTracks.filter((t) => t.id !== track.id));
    if (!radioQueue.length) return;
    setLockedEchoes({ seedId, tracks: radioQueue });
    setRadioActiveSeedId(seedId);
    const firstNext = radioQueue[0];
    playTracks(radioQueue, 0, {
      sourceLabel: `Echoes · ${primaryArtist}`,
    });
    showToast(firstNext ? `Echoes Radio · ${firstNext.title}` : 'Echoes Radio active');
  }, [radioActive, echoesTracks, activeSeedId, track.id, playTracks, primaryArtist, showToast]);

  const handleSelectEchoesTrack = useCallback(
    (item: Track) => {
      triggerHaptic('light');
      const st = usePlayerStore.getState();
      const existingIdx = st.queue.findIndex((x) => x.id === item.id);
      if (existingIdx >= 0 && radioActive) {
        st.jumpToQueueIndex(existingIdx);
        return;
      }
      const seedId = activeSeedId || track.id;
      if (!lockedEchoes) {
        setLockedEchoes({ seedId, tracks: echoesTracks });
      }
      const idx = echoesTracks.findIndex((x) => x.id === item.id);
      playTracks(echoesTracks, Math.max(0, idx), { sourceLabel: `Echoes · ${primaryArtist}` });
    },
    [radioActive, activeSeedId, track.id, lockedEchoes, echoesTracks, playTracks, primaryArtist],
  );

  const handleShareTrack = useCallback(async () => {
    if (isBlindMasked) return;
    triggerHaptic('light');
    const url = `${window.location.origin}/d/t/${encodeURIComponent(track.id)}`;
    const artistText = formatArtistList(track.artist);
    try {
      if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
        await navigator.share({
          title: `${track.title} — ${artistText}`,
          text: `Listen to "${track.title}" by ${artistText} on The Song Drop`,
          url,
        });
        return;
      }
      await navigator.clipboard?.writeText(url);
      showToast('Track link copied');
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') return;
      try {
        await navigator.clipboard?.writeText(url);
        showToast('Track link copied');
      } catch {
        showToast('Could not copy track link');
      }
    }
  }, [isBlindMasked, track.id, track.title, track.artist, showToast]);

  const handleSendToTelegram = useCallback(async () => {
    if (isBlindMasked || sendingTrackId === track.id) return;
    const initData = getTelegramWebApp()?.initData ?? '';
    const sessionToken = useAuthStore.getState().sessionToken;
    if (!initData && !sessionToken) {
      triggerHaptic('light');
      showToast('Sign in with Telegram to receive tracks in your chat');
      useUiStore.getState().setProfileSheetOpen(true);
      return;
    }

    const targetId = track.id;
    setSendingTrackId(targetId);
    triggerHaptic('light');
    try {
      const headers: Record<string, string> = { 'Content-Type': 'application/json' };
      if (sessionToken) headers.Authorization = `Bearer ${sessionToken}`;
      const res = await fetch('/api/send-track', {
        method: 'POST',
        headers,
        body: JSON.stringify({ msg_id: track.message_id, initData }),
      });
      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        message?: string;
        error?: string;
      };
      if (!res.ok || !data.ok) {
        showToast(data.error || 'Could not send track to Telegram');
        return;
      }
      setSentTrackId(targetId);
      setTimeout(() => setSentTrackId((cur) => (cur === targetId ? null : cur)), 3500);
      triggerHaptic('success');
      showToast(data.message || 'Full track sent to your Telegram chat!');
    } catch {
      showToast('Network error sending track to Telegram');
    } finally {
      setSendingTrackId((cur) => (cur === targetId ? null : cur));
    }
  }, [isBlindMasked, sendingTrackId, track.id, track.message_id, showToast]);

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
        const clampedY = Math.min(340, dy);
        rootRef.current.style.transform = `translate3d(0, ${clampedY}px, 0)`;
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
          rootRef.current.style.transition = 'transform 220ms cubic-bezier(0.32, 0.72, 0, 1)';
          rootRef.current.style.transform = 'translate3d(0, 100%, 0)';
        }
        if (closeTimerRef.current) clearTimeout(closeTimerRef.current);
        closeTimerRef.current = setTimeout(() => closeFullscreen(), 220);
      } else if (rootRef.current) {
        rootRef.current.style.transition = 'transform 300ms cubic-bezier(0.22, 1, 0.36, 1)';
        rootRef.current.style.transform = '';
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

  const isUnmasking = isBlindMasked || blindRevealTrackId === track.id;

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
      {/* Cinematic 3-Layer Ambient Theater Lighting (0Hz GPU wash + dual-orb halo + contrast scrim) */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 overflow-hidden [contain:strict]"
      >
        <img
          src={getTrackCoverUrl(track)}
          alt=""
          aria-hidden="true"
          className="absolute inset-0 h-full w-full object-cover blur-2xl saturate-[1.45] transition-opacity duration-700"
          style={{
            opacity: isBlindMasked ? 0 : isPlaying ? 0.36 : 0.22,
            transform: 'translate3d(0, 0, 0) scale(1.22)',
          }}
        />
        <div
          className="player-halo-breathe absolute inset-0"
          style={{
            background:
              'radial-gradient(ellipse 100% 70% at 50% 28%, rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.36) 0%, rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.14) 45%, transparent 76%), radial-gradient(circle 52% at 80% 76%, var(--player-accent-glow-2) 0%, transparent 72%)',
            animationPlayState: isPlaying ? 'running' : 'paused',
          }}
        />
        <div
          className="absolute inset-0"
          style={{
            background:
              'linear-gradient(180deg, rgba(7,8,12,0.50) 0%, rgba(7,8,12,0.16) 36%, rgba(7,8,12,0.68) 76%, rgba(7,8,12,0.92) 100%)',
          }}
        />
      </div>

      {/* Boutique Top Studio Bar */}
      <div className="relative z-10 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-center gap-2 px-4 pt-[calc(0.75rem+env(safe-area-inset-top))] pb-2.5 sm:px-6 border-b border-white/8 flex-shrink-0">
        <div className="flex items-center justify-start">
          <button
            ref={collapseBtnRef}
            type="button"
            onClick={() => {
              triggerHaptic('light');
              handleAnimatedClose();
            }}
            aria-label="Collapse player"
            className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white active:scale-90 transition-all cursor-pointer"
          >
            <ChevronDown className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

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
            className={`inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-white/5 active:scale-90 transition-all cursor-pointer ${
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
            className={`inline-flex h-10 min-w-10 items-center justify-center gap-1 rounded-full border px-2.5 text-xs font-bold active:scale-90 transition-all cursor-pointer ${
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
      <div className="relative z-10 mx-auto grid w-full max-w-5xl flex-1 min-h-0 grid-cols-1 lg:grid-cols-2 lg:gap-10 px-5 pt-2 pb-2 sm:px-8 sm:py-4 items-center">
        <div className="flex flex-col justify-between lg:justify-center h-full lg:h-auto gap-4 lg:gap-[clamp(16px,2.4dvh,24px)] w-full max-w-md mx-auto lg:my-auto">
          {/* Matte-Sleeve Artwork Stage (or Blind Listen Wax Seal) */}
          <div
            data-artwork-stage="true"
            className="flex-1 lg:flex-none flex items-center justify-center min-h-0 py-1.5 lg:py-0"
          >
            <div className="relative w-[clamp(248px,min(88vw,46dvh),396px)] lg:w-[clamp(320px,40dvh,400px)] aspect-square select-none">
              <div
                aria-hidden="true"
                className="pointer-events-none absolute -inset-3 rounded-[32px] transition-opacity duration-500"
                style={{
                  opacity: isPlaying ? 0.85 : 0.28,
                  background:
                    'radial-gradient(circle, rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.36) 0%, transparent 72%)',
                }}
              />

              <img
                ref={artworkRef}
                src={getTrackCoverUrl(track)}
                width={500}
                height={500}
                alt={displayTitle}
                onError={(e) => {
                  const img = e.currentTarget;
                  if (!img.dataset.fallback) {
                    img.dataset.fallback = '1';
                    img.src = FALLBACK_COVER;
                  }
                }}
                className={`relative z-10 h-full w-full rounded-[26px] object-cover ring-1 ring-inset ring-white/15 shadow-[0_24px_60px_rgba(0,0,0,0.75)] transition-[transform,opacity] ease-[cubic-bezier(0.22,1,0.36,1)] ${
                  isUnmasking ? 'duration-[1100ms]' : 'duration-[380ms]'
                } ${
                  isBlindMasked
                    ? 'opacity-0 scale-105'
                    : isPlaying
                      ? 'opacity-100 scale-100'
                      : 'opacity-90 scale-[0.92]'
                }`}
              />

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

              {isUnmasking && (
                <div
                  className={`absolute inset-0 z-20 transition-[transform,opacity] duration-[1100ms] ease-[cubic-bezier(0.22,1,0.36,1)] ${
                    isBlindMasked
                      ? 'opacity-100 scale-100'
                      : 'opacity-0 scale-95 pointer-events-none'
                  }`}
                >
                  <TestPressingSealSleeve isPlaying={isPlaying} active={isBlindMasked} />
                </div>
              )}
            </div>
          </div>

          {/* Lower Thumb-Ergonomic Control Dock */}
          <div className="flex-shrink-0 w-full space-y-3 sm:space-y-3.5 pb-[max(0.5rem,env(safe-area-inset-bottom))] lg:pb-0">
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
              {!isBlindMasked && (
                <div className="flex items-center gap-1.5 flex-shrink-0">
                  {isAdmin && (
                    <button
                      type="button"
                      onClick={() => {
                        triggerHaptic('light');
                        setAdminEditOpen(true);
                      }}
                      aria-label="Curator edit track"
                      title="Curator Edit"
                      className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-amber-gold/40 bg-amber-gold/15 text-amber-gold hover:bg-amber-gold/25 active:scale-90 transition-all cursor-pointer"
                    >
                      <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      openAddToPlaylist(track);
                    }}
                    aria-label="Add to playlist"
                    title="Add to Playlist"
                    className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-300 hover:bg-white/15 hover:text-white active:scale-90 transition-all cursor-pointer"
                  >
                    <ListPlus className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      const added = toggleFavorite(track.id);
                      if (added) {
                        setLikePop(true);
                        setTimeout(() => setLikePop(false), 320);
                      }
                      showToast(added ? 'Saved to Liked Songs' : 'Removed from Liked Songs');
                    }}
                    aria-label={isFav ? 'Unlike track' : 'Like track'}
                    aria-pressed={isFav}
                    className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-300 hover:bg-white/15 hover:text-rose-400 active:scale-90 transition-all cursor-pointer"
                  >
                    <Heart
                      className={`h-4 w-4 transition-transform duration-300 ${
                        likePop ? 'scale-125' : 'scale-100'
                      } ${isFav ? 'fill-current text-rose-400' : ''}`}
                      aria-hidden="true"
                    />
                  </button>
                </div>
              )}
            </div>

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
                className={`inline-flex h-10 w-10 items-center justify-center rounded-full active:scale-90 transition-all cursor-pointer ${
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
                className="inline-flex h-12 w-12 items-center justify-center rounded-full text-white hover:bg-white/10 active:scale-90 transition-all cursor-pointer"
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
                className="inline-flex h-12 w-12 items-center justify-center rounded-full text-white hover:bg-white/10 active:scale-90 transition-all cursor-pointer"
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
                className={`inline-flex h-10 w-10 items-center justify-center rounded-full active:scale-90 transition-all cursor-pointer ${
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

            {/* Desktop Volume Bar + Send to Telegram & Share Actions */}
            <div className="hidden lg:flex w-full items-center gap-2 pt-1">
              <button
                type="button"
                onClick={() => setVolume(volume > 0 ? 0 : 1)}
                aria-label={volume > 0 ? 'Mute' : 'Unmute'}
                className="inline-flex h-10 w-10 items-center justify-center rounded-full text-slate-400 hover:bg-white/10 hover:text-white active:scale-90 transition-all cursor-pointer"
              >
                {volume === 0 ? (
                  <VolumeX className="h-4 w-4" aria-hidden="true" />
                ) : (
                  <Volume2 className="h-4 w-4" aria-hidden="true" />
                )}
              </button>
              <Slider.Root
                data-no-dismiss="true"
                className="relative flex h-6 flex-1 touch-none select-none items-center cursor-pointer"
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
              {!isBlindMasked && (
                <div className="flex items-center gap-1.5 pl-1 flex-shrink-0">
                  <button
                    type="button"
                    disabled={isSending}
                    onClick={() => void handleSendToTelegram()}
                    aria-label="Send track to Telegram"
                    title="Send to my Telegram chat"
                    className={`inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-white/5 active:scale-90 transition-all cursor-pointer ${
                      isSent
                        ? 'text-emerald-400 border-emerald-400/30'
                        : 'text-slate-300 hover:bg-white/15 hover:text-white'
                    }`}
                  >
                    {isSending ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : isSent ? (
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Send className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleShareTrack()}
                    aria-label="Share track"
                    title="Share track link"
                    className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-300 hover:bg-white/15 hover:text-white active:scale-90 transition-all cursor-pointer"
                  >
                    <Share2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              )}
            </div>

            {/* Permanent Fixed-Height Mobile Liner-Note / Instrumental Strip (0px CLS) */}
            {!isBlindMasked && (
              <MobileLyricWhisper
                track={track}
                isLoading={lyricsQuery.isLoading}
                isPlaying={isPlaying}
                syncedLines={syncedLines}
                hasPlainLyrics={Boolean(plainLyrics)}
                onOpenLyrics={() => {
                  setFullscreenTab('lyrics');
                  setMobileModalOpen(true);
                }}
              />
            )}

            {/* Mobile Unified Bottom Dock: Up Next + Echoes + Send to Telegram + Share */}
            <div className="flex lg:hidden w-full items-center gap-2 pt-0.5">
              {(
                [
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
                  className="relative flex-1 inline-flex min-h-10 items-center justify-center gap-1.5 rounded-2xl border border-white/10 bg-white/[0.06] py-2.5 text-xs font-bold text-slate-200 hover:bg-white/12 active:scale-95 transition-all cursor-pointer"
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
              {!isBlindMasked && (
                <>
                  <button
                    type="button"
                    disabled={isSending}
                    onClick={() => void handleSendToTelegram()}
                    aria-label="Send track to Telegram"
                    title="Send to my Telegram chat"
                    className={`inline-flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/[0.06] active:scale-90 transition-all cursor-pointer ${
                      isSent
                        ? 'text-emerald-400 border-emerald-400/30'
                        : 'text-slate-200 hover:bg-white/14 hover:text-white'
                    }`}
                  >
                    {isSending ? (
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                    ) : isSent ? (
                      <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Send className="h-4 w-4" aria-hidden="true" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleShareTrack()}
                    aria-label="Share track"
                    title="Share track link"
                    className="inline-flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full border border-white/10 bg-white/[0.06] text-slate-200 hover:bg-white/14 hover:text-white active:scale-90 transition-all cursor-pointer"
                  >
                    <Share2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </>
              )}
            </div>
          </div>
        </div>

        {/* Desktop Right Stage: Companion Tabs */}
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
              syncedLines={syncedLines}
              plainLyrics={plainLyrics}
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
                className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-300 hover:bg-white/15 hover:text-white active:scale-90 transition-all cursor-pointer flex-shrink-0"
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
              syncedLines={syncedLines}
              plainLyrics={plainLyrics}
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
              <Dialog.Close
                aria-label="Close sleep timer"
                className="inline-flex h-10 w-10 items-center justify-center rounded-full text-slate-400 hover:bg-white/10 hover:text-white transition-colors cursor-pointer"
              >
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
                  className="rounded-2xl border border-white/10 bg-white/5 py-2.5 text-xs font-bold text-white hover:bg-white/10 active:scale-95 transition-all cursor-pointer"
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
                className="w-full rounded-2xl border border-rose-500/30 bg-rose-500/10 py-2.5 text-xs font-bold text-rose-300 hover:bg-rose-500/20 active:scale-95 transition-all cursor-pointer"
              >
                Cancel Timer
              </button>
            )}
          </Dialog.Content>
        </Dialog.Portal>
      </Dialog.Root>
      {isAdmin && adminEditOpen ? (
        <Suspense fallback={null}>
          <AdminTrackEditorDialog
            open={adminEditOpen}
            track={track}
            onClose={() => setAdminEditOpen(false)}
          />
        </Suspense>
      ) : null}
    </div>
  );
}
