import * as Dialog from '@radix-ui/react-dialog';
import type { TelegramUser, UserSyncPayload } from '@shared/types';
import {
  Check,
  Cloud,
  Download,
  LogOut,
  RefreshCw,
  Send,
  Share2,
  Shield,
  Smartphone,
  Upload,
  User,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { getPrimaryRoom, resolveTrackEraPlaylist } from '@/data/homeContexts';
import { useCatalog } from '@/hooks/useCatalog';
import { exportLocalSyncPayload, syncWithCloud } from '@/services/cloudSync';
import {
  getDeferredInstallPrompt,
  getStorageEstimate,
  isIosSafari,
  isStandalonePwa,
  promptPwaInstall,
  requestPersistentStorage,
  subscribeInstallPrompt,
} from '@/services/pwa';
import { getTelegramWebApp, triggerHaptic } from '@/services/telegram';
import { useAuthStore } from '@/stores/authStore';
import { useLibraryStore } from '@/stores/libraryStore';
import { useUiStore } from '@/stores/uiStore';

const TIERS = [
  { name: 'Initiate', min: 0 },
  { name: 'Selector', min: 15 },
  { name: 'Archivist', min: 50 },
  { name: 'Curator', min: 150 },
  { name: 'Vault Keeper', min: 400 },
] as const;

const DAY_MS = 86_400_000;
const WEEKDAY_LETTERS = ['S', 'M', 'T', 'W', 'T', 'F', 'S'] as const;

function formatUtcDateKey(d: Date): string {
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-${String(d.getUTCDate()).padStart(2, '0')}`;
}

function parseUtcDateKey(key: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key);
  if (!m) return null;
  return Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
}

function computeStampStreaks(stamps: string[]) {
  const uniqueSet = new Set(stamps);
  const now = new Date();
  const todayUtcMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const todayKey = formatUtcDateKey(new Date(todayUtcMs));

  // Last 7 UTC days (oldest -> today)
  const last7Days = Array.from({ length: 7 }, (_, i) => {
    const ms = todayUtcMs - (6 - i) * DAY_MS;
    const d = new Date(ms);
    const key = formatUtcDateKey(d);
    return {
      key,
      label: WEEKDAY_LETTERS[d.getUTCDay()] ?? '·',
      stamped: uniqueSet.has(key),
      isToday: key === todayKey,
    };
  });

  // Current streak (anchored at today, or yesterday if today not yet stamped)
  let cursorMs = todayUtcMs;
  if (!uniqueSet.has(todayKey)) {
    cursorMs -= DAY_MS;
  }
  let currentStreak = 0;
  while (uniqueSet.has(formatUtcDateKey(new Date(cursorMs)))) {
    currentStreak += 1;
    cursorMs -= DAY_MS;
  }

  // Best historical streak across all recorded stamps
  const sortedMs = [...uniqueSet]
    .map(parseUtcDateKey)
    .filter((v): v is number => v !== null)
    .sort((a, b) => a - b);
  let bestStreak = 0;
  let run = 0;
  for (let i = 0; i < sortedMs.length; i++) {
    const cur = sortedMs[i];
    const prev = i > 0 ? sortedMs[i - 1] : null;
    if (cur !== undefined && prev !== null && prev !== undefined && cur - prev === DAY_MS) {
      run += 1;
    } else {
      run = 1;
    }
    if (run > bestStreak) bestStreak = run;
  }

  return { last7Days, currentStreak, bestStreak };
}

function computeCollectorTier(score: number) {
  let current: (typeof TIERS)[number] = TIERS[0];
  let next: (typeof TIERS)[number] | null = TIERS[1];
  for (let i = 0; i < TIERS.length; i++) {
    const tier = TIERS[i];
    if (tier && score >= tier.min) {
      current = tier;
      next = TIERS[i + 1] ?? null;
    }
  }
  const pct = next
    ? Math.min(100, Math.round(((score - current.min) / (next.min - current.min)) * 100))
    : 100;
  return { current, next, pct };
}

export function ProfilePassportSheet() {
  const navigate = useNavigate();
  const open = useUiStore((s) => s.profileSheetOpen);
  const setOpen = useUiStore((s) => s.setProfileSheetOpen);
  const showToast = useUiStore((s) => s.showToast);

  const user = useAuthStore((s) => s.user);
  const isAdmin = useAuthStore((s) => s.isAdmin);
  const lastSyncedAt = useAuthStore((s) => s.lastSyncedAt);
  const setSession = useAuthStore((s) => s.setSession);
  const logout = useAuthStore((s) => s.logout);

  const favorites = useLibraryStore((s) => s.favorites);
  const recentPlaylists = useLibraryStore((s) => s.recentPlaylists);
  const personalPlaylists = useLibraryStore((s) => s.personalPlaylists);
  const dailyStamps = useLibraryStore((s) => s.dailyStamps);
  const tasteProfile = useLibraryStore((s) => s.tasteProfile);
  const { catalog } = useCatalog();

  const [connecting, setConnecting] = useState(false);
  const [syncing, setSyncing] = useState(false);
  const [sharingCard, setSharingCard] = useState(false);
  const [failedAvatarUserId, setFailedAvatarUserId] = useState<number | null>(null);
  const [canInstallPwa, setCanInstallPwa] = useState(() => Boolean(getDeferredInstallPrompt()));
  const [standalonePwa, setStandalonePwa] = useState(() => isStandalonePwa());
  const [iosSafari] = useState(() => isIosSafari());
  const [storageUsedMb, setStorageUsedMb] = useState<number | null>(null);
  const isTelegramMiniApp = Boolean(getTelegramWebApp()?.initData);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const pollCancelledRef = useRef(false);

  useEffect(() => {
    let cancelled = false;
    if (!open) {
      pollCancelledRef.current = true;
      setConnecting(false);
    } else {
      pollCancelledRef.current = false;
      setCanInstallPwa(Boolean(getDeferredInstallPrompt()));
      setStandalonePwa(isStandalonePwa());
      void getStorageEstimate().then((est) => {
        if (!cancelled && est) setStorageUsedMb(est.usedMb);
      });
    }
    const unsub = subscribeInstallPrompt(setCanInstallPwa);
    const onInstalled = () => {
      if (!cancelled) {
        setStandalonePwa(true);
        setCanInstallPwa(false);
      }
    };
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      cancelled = true;
      pollCancelledRef.current = true;
      unsub();
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, [open]);

  const { last7Days, currentStreak, bestStreak } = useMemo(
    () => computeStampStreaks(dailyStamps),
    [dailyStamps],
  );

  const collectorIdentity = useMemo(() => {
    const roomScores = new Map<string, number>();
    const eraScores = new Map<string, number>();
    if (catalog) {
      const favSet = new Set(favorites);
      for (const track of catalog.tracks) {
        const plays = tasteProfile.trackStats[track.id]?.plays ?? 0;
        const weight = plays + (favSet.has(track.id) ? 2 : 0);
        if (weight <= 0) continue;
        const room = getPrimaryRoom(track);
        if (room) roomScores.set(room, (roomScores.get(room) ?? 0) + weight);
        const era = resolveTrackEraPlaylist(track);
        if (era) eraScores.set(era, (eraScores.get(era) ?? 0) + weight);
      }
    }
    let topRoom: string | undefined;
    let bestRoomScore = 0;
    for (const [room, sc] of roomScores) {
      if (sc > bestRoomScore) {
        bestRoomScore = sc;
        topRoom = room;
      }
    }
    if (!topRoom && recentPlaylists.length > 0) {
      topRoom = recentPlaylists[0];
    }

    let signatureEra: string | undefined;
    let bestEraScore = 0;
    for (const [era, sc] of eraScores) {
      if (sc > bestEraScore) {
        bestEraScore = sc;
        signatureEra = era;
      }
    }
    return { topRoom, signatureEra };
  }, [catalog, favorites, recentPlaylists, tasteProfile.trackStats]);

  if (!open) return null;

  const totalPlays = Object.values(tasteProfile.trackStats).reduce((s, x) => s + x.plays, 0);
  const blindReveals = tasteProfile.blindReveals || 0;
  const collectorScore =
    favorites.length * 2 + dailyStamps.length * 5 + blindReveals * 3 + totalPlays;
  const tier = computeCollectorTier(collectorScore);
  const isPrestigeTier = collectorScore >= 50;
  const serialNum = user ? `SD-${String(user.id).slice(-4).padStart(4, '0')}` : 'SD-GUEST';

  // 1-Tap Telegram App Connect (/api/auth/telegram start → t.me deep-link → poll)
  const handleTelegramConnect = async () => {
    setConnecting(true);
    triggerHaptic('medium');
    try {
      const startRes = await fetch('/api/auth/telegram', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'start' }),
      });
      if (!startRes.ok) throw new Error('Auth init failed');
      const { token, deep_link: deepLink } = (await startRes.json()) as {
        token: string;
        deep_link: string;
      };
      window.open(deepLink, '_blank', 'noopener,noreferrer');
      showToast('Tap Start in Telegram to connect…');

      pollCancelledRef.current = false;
      for (let attempt = 0; attempt < 30; attempt++) {
        await new Promise((r) => setTimeout(r, 2000));
        if (pollCancelledRef.current) break;
        const pollRes = await fetch(`/api/auth/telegram?token=${encodeURIComponent(token)}`);
        if (!pollRes.ok || pollCancelledRef.current) continue;
        const poll = (await pollRes.json()) as {
          status: string;
          user?: TelegramUser;
          session_token?: string;
        };
        if (poll.status === 'ok' && poll.user) {
          setSession(poll.user, poll.session_token ?? token);
          triggerHaptic('success');
          showToast(`Connected as ${poll.user.first_name}`);
          void syncWithCloud();
          break;
        }
      }
    } catch {
      showToast('Could not start Telegram connect');
    } finally {
      setConnecting(false);
    }
  };

  const handleCloudSync = async () => {
    setSyncing(true);
    try {
      const res = await syncWithCloud();
      if (res.ok) {
        triggerHaptic('success');
        showToast('Passport synced across devices');
      } else {
        showToast('Connect Telegram to enable Cloud Sync');
      }
    } catch {
      showToast('Sync failed — try again');
    } finally {
      setSyncing(false);
    }
  };

  const handleExportBackup = () => {
    const payload = exportLocalSyncPayload();
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `songdrop-passport-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    showToast('Backup exported');
  };

  const handleImportBackup = async (file: File) => {
    try {
      const parsed = JSON.parse(await file.text()) as Partial<UserSyncPayload>;
      if (!Array.isArray(parsed.favorites)) throw new Error('Invalid backup');
      useLibraryStore.setState({
        favorites: parsed.favorites,
        pinnedRooms: Array.isArray(parsed.pinnedRooms)
          ? parsed.pinnedRooms
          : useLibraryStore.getState().pinnedRooms,
        personalPlaylists: Array.isArray(parsed.personalPlaylists) ? parsed.personalPlaylists : [],
        dailyStamps: Array.isArray(parsed.dailyStamps) ? parsed.dailyStamps : [],
        recentPlaylists: Array.isArray(parsed.recentPlaylists) ? parsed.recentPlaylists : [],
        tasteProfile: parsed.tasteProfile ?? useLibraryStore.getState().tasteProfile,
      });
      triggerHaptic('success');
      showToast('Passport backup restored');
    } catch {
      showToast('Invalid backup JSON file');
    }
  };

  return (
    <Dialog.Root open={open} onOpenChange={setOpen}>
      <Dialog.Portal>
        <Dialog.Overlay className="fixed inset-0 z-[90] bg-black/75 backdrop-blur-md" />
        <Dialog.Content className="modal-pop-spring fixed left-1/2 top-1/2 z-[95] w-[94vw] max-w-md max-h-[90dvh] overflow-y-auto overscroll-contain [-webkit-overflow-scrolling:touch] rounded-3xl border border-amber-gold/25 bg-obsidian-950 p-5 text-ivory-bright shadow-2xl space-y-5">
          {/* Header */}
          <div className="flex items-center justify-between">
            <div>
              <span className="text-[10px] font-mono font-bold uppercase tracking-widest text-amber-gold">
                VINYL PASSPORT · {serialNum}
              </span>
              <Dialog.Title className="text-base font-extrabold text-ivory-bright mt-0.5">
                Collector Profile
              </Dialog.Title>
              <Dialog.Description className="sr-only">
                Manage your Telegram cloud sync and local JSON backup.
              </Dialog.Description>
            </div>
            <Dialog.Close
              aria-label="Close profile"
              className="inline-flex h-10 w-10 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-300 hover:bg-white/15 hover:text-ivory-bright active:scale-[0.96] transition-[transform,background-color,color] cursor-pointer"
            >
              <X className="h-4 w-4" aria-hidden="true" />
            </Dialog.Close>
          </div>

          {/* Cinematic Vinyl Passport Card */}
          <div
            className={`relative overflow-hidden rounded-2xl border p-4 space-y-4 ${
              isPrestigeTier
                ? 'border-amber-gold/55 shadow-[inset_0_1px_0_rgba(246,184,86,0.38),0_0_32px_-8px_rgba(246,184,86,0.28)]'
                : 'border-amber-gold/25'
            }`}
            style={{
              background: isPrestigeTier
                ? 'linear-gradient(135deg, rgba(246,184,86,0.14) 0%, transparent 42%), radial-gradient(circle at 90% 10%, rgba(246,184,86,0.22), transparent 55%), linear-gradient(155deg, #171a28 0%, #090a0f 100%)'
                : 'radial-gradient(circle at 90% 10%, rgba(246,184,86,0.16), transparent 55%), linear-gradient(155deg, #131622 0%, #090a0f 100%)',
            }}
          >
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-x-0 top-0 h-px bg-gradient-to-r from-transparent via-amber-gold/50 to-transparent"
            />
            {/* Concentric Vinyl Grooves */}
            <svg
              className="pointer-events-none select-none absolute -right-10 -bottom-10 h-44 w-44 text-matte-ivory opacity-[0.09]"
              viewBox="0 0 180 180"
              fill="none"
              aria-hidden="true"
            >
              <circle cx="90" cy="90" r="80" stroke="currentColor" strokeWidth="1.2" />
              <circle cx="90" cy="90" r="60" stroke="currentColor" strokeWidth="1.2" />
              <circle cx="90" cy="90" r="40" stroke="currentColor" strokeWidth="1.2" />
            </svg>

            <div className="relative z-10 flex items-center gap-3.5">
              <div className="h-14 w-14 rounded-full p-0.5 bg-gradient-to-tr from-amber-gold to-amber-soft flex-shrink-0">
                <div className="h-full w-full rounded-full overflow-hidden bg-obsidian-900 flex items-center justify-center">
                  {user?.id && failedAvatarUserId !== user.id ? (
                    <img
                      src={`/api/auth/telegram?avatar=${user.id}`}
                      alt={user.first_name}
                      onError={() => setFailedAvatarUserId(user.id)}
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <User className="h-6 w-6 text-amber-gold" aria-hidden="true" />
                  )}
                </div>
              </div>
              <div className="min-w-0 flex-1">
                <div className="text-sm font-extrabold text-ivory-bright truncate">
                  {user
                    ? `${user.first_name}${user.last_name ? ` ${user.last_name}` : ''}`
                    : 'Guest Collector'}
                </div>
                <div className="text-[11px] font-mono text-amber-soft">
                  {tier.current.name} {user?.username ? `· @${user.username}` : ''}
                </div>
              </div>
            </div>

            {/* Tier Progress Bar */}
            <div className="relative z-10 space-y-1.5">
              <div className="flex justify-between text-[10px] font-mono text-slate-400">
                <span>Score: {collectorScore}</span>
                <span>{tier.next ? `Next: ${tier.next.name}` : 'Max Tier Reached'}</span>
              </div>
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/10">
                <div
                  className="h-full rounded-full bg-gradient-to-r from-amber-gold to-amber-soft"
                  style={{ width: `${tier.pct}%` }}
                />
              </div>
            </div>

            {/* 7-Day Tactile Wax Seal Strip */}
            <div className="relative z-10 space-y-2 pt-2 border-t border-white/10">
              <div className="flex items-center justify-between text-[10px] font-mono">
                <span className="font-bold uppercase tracking-[0.14em] text-amber-soft/90">
                  7-Day Wax Seals
                </span>
                <span className="text-slate-400 tabular-nums">
                  {currentStreak > 0 ? `🔥 ${currentStreak}d` : '0d'} · Best {bestStreak}d
                </span>
              </div>
              <ul
                className="grid grid-cols-7 gap-1.5"
                aria-label="Last 7 days Daily Pressing seals"
              >
                {last7Days.map((day) => (
                  <li key={day.key} className="flex flex-col items-center gap-1">
                    <span
                      title={`${day.key}${day.stamped ? ' — Stamped' : ' — Open'}`}
                      className={`inline-flex h-7 w-7 items-center justify-center rounded-full transition-colors ${
                        day.stamped
                          ? `bg-gradient-to-br from-amber-gold to-amber-soft text-obsidian-950 shadow-[0_0_12px_rgba(246,184,86,0.42)] ring-1 ring-amber-gold/70${day.isToday ? ' wax-stamp-press' : ''}`
                          : day.isToday
                            ? 'border border-amber-gold/40 bg-white/[0.03] shadow-[inset_0_1px_2px_rgba(0,0,0,0.65)]'
                            : 'border border-white/12 bg-white/[0.02] shadow-[inset_0_1px_2px_rgba(0,0,0,0.65)]'
                      }`}
                    >
                      {day.stamped ? (
                        <Check className="h-3.5 w-3.5 stroke-[3]" aria-hidden="true" />
                      ) : (
                        <span
                          aria-hidden="true"
                          className={`h-1.5 w-1.5 rounded-full ${
                            day.isToday ? 'bg-amber-gold/55' : 'bg-white/12'
                          }`}
                        />
                      )}
                    </span>
                    <span
                      className={`text-[9px] font-mono font-bold ${
                        day.isToday ? 'text-amber-gold' : 'text-slate-400'
                      }`}
                    >
                      {day.label}
                    </span>
                  </li>
                ))}
              </ul>
            </div>

            {/* Passport Stats */}
            <div className="relative z-10 grid grid-cols-4 gap-2 pt-2 border-t border-white/10 text-center">
              <div>
                <div className="text-sm font-extrabold text-ivory-bright">{favorites.length}</div>
                <div className="text-[10px] text-slate-400">Liked</div>
              </div>
              <div>
                <div className="text-sm font-extrabold text-amber-gold">{dailyStamps.length}</div>
                <div className="text-[10px] text-slate-400">Stamps</div>
              </div>
              <div>
                <div className="text-sm font-extrabold text-ivory-bright">
                  {personalPlaylists.length}
                </div>
                <div className="text-[10px] text-slate-400">Crates</div>
              </div>
              <div>
                <div className="text-sm font-extrabold text-amber-soft">{blindReveals}</div>
                <div className="text-[10px] text-slate-400">Blinds</div>
              </div>
            </div>

            {(collectorIdentity.topRoom || collectorIdentity.signatureEra) && (
              <div className="relative z-10 flex flex-wrap items-center gap-1.5 pt-2 border-t border-white/10">
                {collectorIdentity.topRoom && (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      setOpen(false);
                      navigate(
                        `/playlist/${encodeURIComponent(collectorIdentity.topRoom as string)}`,
                      );
                    }}
                    className="inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.04] px-2.5 py-1 text-[10px] text-slate-300 hover:border-amber-gold/40 hover:text-amber-gold active:scale-[0.97] transition-[transform,border-color,color] cursor-pointer"
                  >
                    <span className="font-mono uppercase tracking-wider text-slate-500">Room</span>
                    <span className="font-bold text-ivory-bright truncate">
                      {collectorIdentity.topRoom}
                    </span>
                  </button>
                )}
                {collectorIdentity.signatureEra && (
                  <button
                    type="button"
                    onClick={() => {
                      triggerHaptic('light');
                      setOpen(false);
                      navigate(
                        `/playlist/${encodeURIComponent(collectorIdentity.signatureEra as string)}`,
                      );
                    }}
                    className="inline-flex min-h-8 max-w-full items-center gap-1.5 rounded-full border border-white/12 bg-white/[0.04] px-2.5 py-1 text-[10px] text-slate-300 hover:border-amber-gold/40 hover:text-amber-gold active:scale-[0.97] transition-[transform,border-color,color] cursor-pointer"
                  >
                    <span className="font-mono uppercase tracking-wider text-slate-500">Era</span>
                    <span className="font-bold text-amber-soft truncate">
                      {collectorIdentity.signatureEra}
                    </span>
                  </button>
                )}
              </div>
            )}

            <button
              type="button"
              disabled={sharingCard}
              onClick={async () => {
                setSharingCard(true);
                triggerHaptic('light');
                try {
                  const { sharePassportCard } = await import('@/utils/sharePassportCard');
                  const displayName = user
                    ? `${user.first_name}${user.last_name ? ` ${user.last_name}` : ''}`
                    : 'Guest Collector';
                  const outcome = await sharePassportCard({
                    displayName,
                    username: user?.username,
                    serialNum,
                    tierName: tier.current.name,
                    nextTierName: tier.next?.name ?? null,
                    tierPct: tier.pct,
                    score: collectorScore,
                    likedCount: favorites.length,
                    stampsCount: dailyStamps.length,
                    cratesCount: personalPlaylists.length,
                    blindReveals,
                    topRoom: collectorIdentity.topRoom,
                    signatureEra: collectorIdentity.signatureEra,
                    streak: currentStreak,
                  });
                  if (outcome === 'shared') showToast('Passport card shared');
                  else if (outcome === 'downloaded') showToast('Passport PNG saved');
                } catch {
                  showToast('Could not export Passport card');
                } finally {
                  setSharingCard(false);
                }
              }}
              className="relative z-10 flex w-full min-h-10 items-center justify-center gap-1.5 rounded-xl border border-amber-gold/30 bg-amber-gold/10 py-2 text-xs font-bold text-amber-gold hover:bg-amber-gold/20 active:scale-[0.97] transition-[transform,background-color] cursor-pointer disabled:opacity-50"
            >
              <Share2 className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{sharingCard ? 'Preparing Card…' : 'Share Passport Card'}</span>
            </button>
          </div>

          {/* 1-Tap Telegram Connect & Cloud Sync */}
          <div className="space-y-2">
            {!user ? (
              <>
                <button
                  type="button"
                  disabled={connecting}
                  onClick={() => void handleTelegramConnect()}
                  className="flex w-full min-h-10 items-center justify-center gap-2 rounded-2xl bg-matte-ivory py-3 text-xs font-extrabold text-obsidian-950 hover:bg-white active:scale-[0.97] transition-[transform,background-color] cursor-pointer disabled:opacity-50"
                >
                  <Send className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>
                    {connecting ? 'Waiting for Telegram…' : '1-Tap Connect with Telegram'}
                  </span>
                </button>
                <p className="text-center text-[10px] leading-relaxed text-slate-400">
                  Syncs likes, crates &amp; stamps · No phone needed.
                </p>
              </>
            ) : (
              <div className="flex gap-2">
                <button
                  type="button"
                  disabled={syncing}
                  onClick={() => void handleCloudSync()}
                  className="flex flex-1 items-center justify-center gap-2 rounded-2xl border border-amber-gold/35 bg-amber-gold/15 py-2.5 text-xs font-bold text-amber-gold hover:bg-amber-gold/25 transition-colors cursor-pointer"
                >
                  {syncing ? (
                    <RefreshCw className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                  ) : lastSyncedAt ? (
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <Cloud className="h-3.5 w-3.5" aria-hidden="true" />
                  )}
                  <span>
                    {syncing ? 'Syncing…' : lastSyncedAt ? 'Synced · Refresh' : 'Sync to Cloud'}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    logout();
                    showToast('Signed out');
                  }}
                  aria-label="Sign out"
                  className="inline-flex h-10 w-10 items-center justify-center rounded-2xl border border-white/10 bg-white/5 text-slate-300 hover:text-rose-400 cursor-pointer"
                >
                  <LogOut className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            )}
          </div>

          {/* App & Offline PWA Card (hidden inside Telegram Mini App) */}
          {!isTelegramMiniApp && (standalonePwa || canInstallPwa || iosSafari) && (
            <div className="rounded-2xl border border-white/10 bg-white/[0.03] px-3.5 py-2.5 flex items-center justify-between gap-3">
              <div className="min-w-0 flex items-center gap-2.5">
                <div className="h-8 w-8 rounded-xl bg-amber-gold/15 border border-amber-gold/30 flex items-center justify-center text-amber-gold flex-shrink-0">
                  <Smartphone className="h-4 w-4" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-ivory-bright truncate">
                    {standalonePwa ? 'Installed PWA · Offline Ready' : 'Install Song Drop App'}
                  </div>
                  <div className="text-[10px] text-slate-400 truncate">
                    {standalonePwa
                      ? storageUsedMb !== null
                        ? `${storageUsedMb} MB cached for offline listening`
                        : 'Running in full-screen standalone mode'
                      : canInstallPwa
                        ? 'Instant launch, background audio & offline vault'
                        : 'Tap Share → Add to Home Screen'}
                  </div>
                </div>
              </div>
              {canInstallPwa && !standalonePwa && (
                <button
                  type="button"
                  onClick={() => {
                    triggerHaptic('medium');
                    void promptPwaInstall().then((outcome) => {
                      if (outcome === 'accepted') {
                        setCanInstallPwa(false);
                        void requestPersistentStorage();
                        showToast('Installing The Song Drop…');
                      }
                    });
                  }}
                  className="flex-shrink-0 min-h-10 rounded-full bg-amber-gold px-3.5 py-2 text-[11px] font-extrabold text-obsidian-950 hover:brightness-110 active:scale-[0.97] transition-[transform,filter] cursor-pointer"
                >
                  Install
                </button>
              )}
            </div>
          )}

          {/* Backup / Restore & Lazy Admin Link */}
          <div className="grid grid-cols-2 gap-2 pt-1 border-t border-white/8">
            <button
              type="button"
              onClick={handleExportBackup}
              className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] py-2 text-xs font-bold text-slate-200 hover:bg-white/10 cursor-pointer"
            >
              <Download className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Export JSON</span>
            </button>
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="inline-flex min-h-10 items-center justify-center gap-1.5 rounded-xl border border-white/10 bg-white/[0.04] py-2 text-xs font-bold text-slate-200 hover:bg-white/10 cursor-pointer"
            >
              <Upload className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Restore JSON</span>
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept="application/json"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void handleImportBackup(f);
                e.currentTarget.value = '';
              }}
            />
          </div>

          {isAdmin && (
            <button
              type="button"
              onClick={() => {
                setOpen(false);
                navigate('/admin');
              }}
              className="flex w-full min-h-10 items-center justify-center gap-1.5 py-1 text-[11px] font-semibold text-slate-400/70 hover:text-slate-200 active:scale-[0.97] transition-[transform,color] cursor-pointer"
            >
              <Shield className="h-3 w-3" aria-hidden="true" />
              <span>Curator Console</span>
            </button>
          )}
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
