import { ArrowLeft, Compass, Home, Library, Search, User } from 'lucide-react';
import type { ReactNode } from 'react';
import { useEffect, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router';
import { getTelegramWebApp, triggerHaptic } from '@/services/telegram';
import { useAuthStore } from '@/stores/authStore';
import { usePlayerStore } from '@/stores/playerStore';
import { useUiStore } from '@/stores/uiStore';

const NAV_ITEMS = [
  { to: '/', label: 'Home', icon: Home, end: true },
  { to: '/vault', label: 'Vault', icon: Compass, end: false },
  { to: '/search', label: 'Search', icon: Search, end: false },
  { to: '/library', label: 'Library', icon: Library, end: false },
] as const;

const ROOT_PATHS = new Set(['/', '/vault', '/search', '/library']);

export function AppShell({ children }: { children: ReactNode }) {
  const location = useLocation();
  const navigate = useNavigate();
  const isRootRoute = ROOT_PATHS.has(location.pathname);
  const toastMessage = useUiStore((s) => s.toastMessage);
  const setProfileSheetOpen = useUiStore((s) => s.setProfileSheetOpen);
  const hasActiveTrack = usePlayerStore((s) => s.currentIndex >= 0 && s.queue.length > 0);
  const isPlaying = usePlayerStore((s) => s.isPlaying);
  const authUser = useAuthStore((s) => s.user);
  const [failedAvatarUserId, setFailedAvatarUserId] = useState<number | null>(null);
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Sync Telegram Mini App native BackButton with React Router
  useEffect(() => {
    const tg = getTelegramWebApp();
    if (!tg?.BackButton) return;
    if (isRootRoute) {
      tg.BackButton.hide();
      return;
    }
    tg.BackButton.show();
    const onBack = () => {
      if (location.key === 'default') navigate('/');
      else navigate(-1);
    };
    tg.BackButton.onClick(onBack);
    return () => {
      tg.BackButton?.offClick(onBack);
    };
  }, [isRootRoute, location.key, navigate]);

  return (
    <div className="min-h-screen bg-obsidian-950 text-ivory-bright relative">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-[90] focus:rounded-full focus:bg-amber-gold focus:px-4 focus:py-2 focus:text-xs focus:font-extrabold focus:text-obsidian-950"
      >
        Skip to content
      </a>

      {/* App-Wide Dynamic Ambient Top Glow (visibly tints Home & all views with active cover palette) */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 h-[520px]"
        style={{
          background:
            'radial-gradient(ellipse 90% 65% at 50% -10%, rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.24) 0%, rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.08) 45%, transparent 76%)',
        }}
      />

      {/* Sticky Top Header */}
      <header className="sticky top-0 z-30 border-b border-white/[0.08] bg-obsidian-950/85 backdrop-blur-xl pt-[env(safe-area-inset-top)]">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-2.5 min-w-0">
            {!isRootRoute ? (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  if (location.key === 'default') navigate('/');
                  else navigate(-1);
                }}
                aria-label="Go back"
                className="relative inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-200 transition-colors hover:bg-white/10 hover:text-white cursor-pointer before:content-[''] before:absolute before:-inset-1"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              </button>
            ) : (
              <Link
                to="/"
                aria-label="The Song Drop — Home"
                className="flex items-center gap-2.5 min-h-[40px] py-1 text-white no-underline group rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-gold/75"
                onClick={() => triggerHaptic('light')}
              >
                <span className="relative inline-flex h-8 w-8 flex-shrink-0 items-center justify-center">
                  <span
                    aria-hidden="true"
                    style={{
                      background: 'rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.28)',
                    }}
                    className={`pointer-events-none absolute -inset-1 rounded-full blur-md transition-opacity duration-700 ${
                      isPlaying ? 'opacity-100' : 'opacity-0 group-hover:opacity-60'
                    }`}
                  />
                  <img
                    src="/assets/logo-64.webp?v=6"
                    width={32}
                    height={32}
                    alt=""
                    decoding="async"
                    className="relative h-8 w-8 rounded-[9px] object-cover"
                  />
                </span>
                <span className="inline-flex items-baseline gap-1 text-[15px] tracking-[-0.02em] leading-none">
                  <span
                    style={{ color: 'var(--player-accent)' }}
                    className="font-medium opacity-90 transition-colors duration-500"
                  >
                    The
                  </span>
                  <span className="font-extrabold text-ivory-bright group-hover:text-white transition-colors">
                    Song Drop
                  </span>
                </span>
              </Link>
            )}
          </div>

          {/* Desktop Navigation (hidden md:flex) */}
          <nav aria-label="Primary" className="hidden md:flex items-center gap-1">
            {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
              <NavLink
                key={to}
                to={to}
                end={end}
                onClick={() => triggerHaptic('light')}
                className={({ isActive }) =>
                  `inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-xs font-bold transition-colors border ${
                    isActive
                      ? 'bg-white/10 text-white border-white/12 shadow-sm'
                      : 'text-slate-400 border-transparent hover:text-white hover:bg-white/5'
                  }`
                }
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{label}</span>
              </NavLink>
            ))}
          </nav>

          {/* Right Actions: Profile Passport (clean avatar without fake notification dot) */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                setProfileSheetOpen(true);
              }}
              aria-label="Open Collector Profile"
              title="Vinyl Passport"
              className="relative inline-flex h-9 w-9 items-center justify-center rounded-full ring-1 ring-white/15 bg-white/[0.05] text-amber-soft hover:ring-amber-gold/45 hover:text-amber-gold transition-all cursor-pointer before:content-[''] before:absolute before:-inset-1"
            >
              {authUser && failedAvatarUserId !== authUser.id ? (
                <img
                  src={`/api/auth/telegram?avatar=${encodeURIComponent(String(authUser.id))}`}
                  width={36}
                  height={36}
                  alt={authUser.first_name || 'Collector'}
                  onError={() => setFailedAvatarUserId(authUser.id)}
                  className="h-full w-full rounded-full object-cover"
                />
              ) : (
                <User className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>
        </div>
      </header>

      {!isOnline && (
        <div className="relative z-20 border-b border-amber-gold/20 bg-amber-gold/10 px-4 py-1.5 text-center text-[11px] font-semibold text-amber-soft">
          <span>Offline mode · </span>
          <Link to="/library?tab=offline" className="underline text-amber-gold font-bold">
            Open Offline Vault
          </Link>
        </div>
      )}

      {/* Main Content Area */}
      <main
        id="main-content"
        className={`relative z-10 mx-auto max-w-5xl px-4 pt-3 sm:px-6 sm:pt-5 ${
          hasActiveTrack ? 'pb-40 md:pb-28' : 'pb-24 md:pb-14'
        }`}
      >
        {children}
      </main>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed inset-x-0 bottom-0 z-40 border-t border-white/[0.08] bg-obsidian-950/92 backdrop-blur-xl pb-[env(safe-area-inset-bottom)]"
      >
        <div className="grid grid-cols-4 px-2 py-1.5">
          {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              onClick={() => triggerHaptic('light')}
              className={({ isActive }) =>
                `flex flex-col items-center justify-center gap-1 rounded-xl py-1.5 text-[10px] font-bold transition-colors ${
                  isActive ? 'text-amber-gold' : 'text-slate-400 hover:text-slate-200'
                }`
              }
            >
              <Icon className="h-4 w-4" aria-hidden="true" />
              <span>{label}</span>
            </NavLink>
          ))}
        </div>
      </nav>

      {/* Global Floating Editorial Toast (pointer-events-none, floats cleanly above MiniPlayer) */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          style={{
            borderColor: 'rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.35)',
          }}
          className={`toast-pop-spring pointer-events-none fixed left-1/2 ${
            hasActiveTrack
              ? 'bottom-[calc(142px+env(safe-area-inset-bottom))] md:bottom-[92px]'
              : 'bottom-[calc(80px+env(safe-area-inset-bottom))] md:bottom-6'
          } z-[250] inline-flex max-w-[90vw] items-center gap-2.5 rounded-full border bg-obsidian-900/94 px-4 py-2.5 text-xs font-bold text-ivory-bright shadow-[0_14px_40px_rgba(0,0,0,0.7)] backdrop-blur-xl`}
        >
          <span
            aria-hidden="true"
            className="h-2 w-2 rounded-full flex-shrink-0"
            style={{ background: 'var(--player-accent)' }}
          />
          <span dir="auto" className="truncate">
            {toastMessage}
          </span>
        </div>
      )}
    </div>
  );
}
