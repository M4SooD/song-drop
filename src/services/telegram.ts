import type { TelegramUser } from '@shared/types';

interface TelegramHapticFeedback {
  impactOccurred?: (style: 'light' | 'medium' | 'heavy') => void;
  notificationOccurred?: (type: 'error' | 'success' | 'warning') => void;
  selectionChanged?: () => void;
}

interface TelegramBackButton {
  show: () => void;
  hide: () => void;
  onClick: (cb: () => void) => void;
  offClick: (cb: () => void) => void;
}

interface TelegramWebAppInstance {
  initData?: string;
  initDataUnsafe?: { user?: TelegramUser; start_param?: string };
  ready: () => void;
  expand: () => void;
  setHeaderColor?: (color: string) => void;
  setBackgroundColor?: (color: string) => void;
  HapticFeedback?: TelegramHapticFeedback;
  BackButton?: TelegramBackButton;
}

declare global {
  interface Window {
    Telegram?: { WebApp?: TelegramWebAppInstance };
  }
}

export type HapticStyle = 'light' | 'medium' | 'heavy' | 'success' | 'selection';

export function getTelegramWebApp(): TelegramWebAppInstance | null {
  return window.Telegram?.WebApp ?? null;
}

export function initTelegramBridge(): void {
  const tg = getTelegramWebApp();
  if (!tg) return;
  try {
    tg.ready();
    tg.expand();
    tg.setHeaderColor?.('#07080c');
    tg.setBackgroundColor?.('#07080c');
  } catch {
    // Ignore outside Telegram WebView
  }
}

export function triggerHaptic(style: HapticStyle = 'light'): void {
  const hf = getTelegramWebApp()?.HapticFeedback;
  try {
    if (hf) {
      if (style === 'success') {
        hf.notificationOccurred?.('success');
      } else if (style === 'selection') {
        hf.selectionChanged?.();
      } else {
        hf.impactOccurred?.(style);
      }
      return;
    }
    if (typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
      navigator.vibrate(style === 'heavy' ? 18 : style === 'medium' ? 12 : 6);
    }
  } catch {
    // Haptics unsupported
  }
}

export function getTelegramUser(): TelegramUser | null {
  return getTelegramWebApp()?.initDataUnsafe?.user ?? null;
}
