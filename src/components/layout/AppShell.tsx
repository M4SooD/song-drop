import { ArrowLeft, Compass, Disc3, Home, Library, Search, User } from 'lucide-react';
import type { ReactNode } from 'react';
import { useEffect } from 'react';
import { NavLink, useLocation, useNavigate } from 'react-router';
import { getTelegramWebApp, triggerHaptic } from '@/services/telegram';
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

  // Sync Telegram Mini App native BackButton with React Router
  useEffect(() => {
    const tg = getTelegramWebApp();
    if (!tg?.BackButton) return;
    if (isRootRoute) {
      tg.BackButton.hide();
      return;
    }
    tg.BackButton.show();
    const onBack = () => navigate(-1);
    tg.BackButton.onClick(onBack);
    return () => {
      tg.BackButton?.offClick(onBack);
    };
  }, [isRootRoute, navigate]);

  return (
    <div className="min-h-screen bg-obsidian-950 text-ivory-bright relative">
      {/* App-Wide Dynamic Ambient Top Glow (visibly tints Home & all views with active cover palette) */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-x-0 top-0 h-[520px] transition-opacity duration-700"
        style={{
          background:
            'radial-gradient(ellipse 90% 65% at 50% -10%, rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.24) 0%, rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.08) 45%, transparent 76%)',
        }}
      />

      {/* Sticky Top Header */}
      <header className="sticky top-0 z-30 border-b border-white/8 bg-obsidian-950/85 backdrop-blur-xl">
        <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-3 px-4 sm:px-6">
          <div className="flex items-center gap-2.5 min-w-0">
            {!isRootRoute ? (
              <button
                type="button"
                onClick={() => {
                  triggerHaptic('light');
                  navigate(-1);
                }}
                aria-label="Go back"
                className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-white/10 bg-white/5 text-slate-200 transition-colors hover:bg-white/10 hover:text-white"
              >
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              </button>
            ) : (
              <NavLink
                to="/"
                className="flex items-center gap-2.5 text-white no-underline group"
                onClick={() => triggerHaptic('light')}
              >
                <span className="inline-flex h-8 w-8 items-center justify-center rounded-xl bg-amber-gold/15 text-amber-gold border border-amber-gold/25">
                  <Disc3 className="h-4 w-4" aria-hidden="true" />
                </span>
                <span className="text-sm font-extrabold tracking-tight text-ivory-bright">
                  The Song Drop
                </span>
              </NavLink>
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

          {/* Right Actions: Profile Passport */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => {
                triggerHaptic('light');
                setProfileSheetOpen(true);
              }}
              aria-label="Open Collector Profile"
              title="Vinyl Passport"
              className="inline-flex h-9 w-9 items-center justify-center rounded-full border border-amber-gold/30 bg-amber-gold/10 text-amber-gold hover:bg-amber-gold/20 transition-colors cursor-pointer"
            >
              <User className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        </div>
      </header>

      {/* Main Content Area */}
      <main
        className={`relative z-10 mx-auto max-w-5xl px-4 pt-5 sm:px-6 ${
          hasActiveTrack ? 'pb-40 md:pb-28' : 'pb-24 md:pb-14'
        }`}
      >
        {children}
      </main>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Mobile navigation"
        className="md:hidden fixed inset-x-0 bottom-0 z-40 border-t border-white/10 bg-obsidian-950/92 backdrop-blur-xl pb-[env(safe-area-inset-bottom)]"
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

      {/* Global Floating Editorial Toast (bottom-anchored, cover-accent dot, spring slide-up) */}
      {toastMessage && (
        <div
          role="status"
          aria-live="polite"
          style={{
            borderColor: 'rgba(var(--accent-r), var(--accent-g), var(--accent-b), 0.35)',
          }}
          className="toast-pop-spring fixed left-1/2 bottom-[calc(80px+env(safe-area-inset-bottom))] md:bottom-6 z-[250] inline-flex max-w-[90vw] items-center gap-2.5 rounded-full border bg-obsidian-900/94 px-4 py-2.5 text-xs font-bold text-ivory-bright shadow-[0_14px_40px_rgba(0,0,0,0.7)] backdrop-blur-xl"
        >
          <span
            aria-hidden="true"
            className="h-2 w-2 rounded-full flex-shrink-0"
            style={{ background: 'var(--player-accent)' }}
          />
          <span className="truncate">{toastMessage}</span>
        </div>
      )}
    </div>
  );
}
