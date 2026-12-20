export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

declare global {
  interface Window {
    __sdInstallPrompt?: BeforeInstallPromptEvent | null;
  }
}

export function isStandalonePwa(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  if (nav.standalone === true) return true;
  if (typeof window.matchMedia === 'function') {
    return window.matchMedia('(display-mode: standalone)').matches;
  }
  return false;
}

export function isIosSafari(): boolean {
  if (typeof window === 'undefined') return false;
  const ua = window.navigator.userAgent || '';
  const isIos = /iPad|iPhone|iPod/.test(ua);
  const isOtherIosBrowser = /CriOS|FxiOS|EdgiOS|OPiOS|Telegram/i.test(ua);
  return isIos && !isOtherIosBrowser && /Safari/i.test(ua);
}

export function getDeferredInstallPrompt(): BeforeInstallPromptEvent | null {
  if (typeof window === 'undefined') return null;
  return window.__sdInstallPrompt ?? null;
}

export function subscribeInstallPrompt(onChange: (available: boolean) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const onBeforeInstall = (e: Event) => {
    e.preventDefault();
    window.__sdInstallPrompt = e as BeforeInstallPromptEvent;
    onChange(true);
  };
  const onInstalled = () => {
    window.__sdInstallPrompt = null;
    onChange(false);
  };
  window.addEventListener('beforeinstallprompt', onBeforeInstall);
  window.addEventListener('appinstalled', onInstalled);
  return () => {
    window.removeEventListener('beforeinstallprompt', onBeforeInstall);
    window.removeEventListener('appinstalled', onInstalled);
  };
}

export async function promptPwaInstall(): Promise<'accepted' | 'dismissed' | 'unavailable'> {
  const promptEvent = getDeferredInstallPrompt();
  if (!promptEvent || typeof promptEvent.prompt !== 'function') {
    return 'unavailable';
  }
  try {
    await promptEvent.prompt();
    const choice = await promptEvent.userChoice;
    window.__sdInstallPrompt = null;
    return choice.outcome === 'accepted' ? 'accepted' : 'dismissed';
  } catch {
    return 'unavailable';
  }
}

export async function requestPersistentStorage(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !navigator.storage?.persist) return false;
  try {
    const already = navigator.storage.persisted ? await navigator.storage.persisted() : false;
    if (already) return true;
    return await navigator.storage.persist();
  } catch {
    return false;
  }
}

export async function getStorageEstimate(): Promise<{ usedMb: number; quotaMb: number } | null> {
  if (typeof navigator === 'undefined' || !navigator.storage?.estimate) return null;
  try {
    const est = await navigator.storage.estimate();
    const usedMb = Math.round(((est.usage ?? 0) / (1024 * 1024)) * 10) / 10;
    const quotaMb = Math.round((est.quota ?? 0) / (1024 * 1024));
    return { usedMb, quotaMb };
  } catch {
    return null;
  }
}

export function initPwaLifecycle(onToast: (msg: string) => void): () => void {
  if (typeof window === 'undefined') return () => {};

  const onBeforeInstall = (e: Event) => {
    e.preventDefault();
    window.__sdInstallPrompt = e as BeforeInstallPromptEvent;
  };
  const onInstalled = () => {
    window.__sdInstallPrompt = null;
    void requestPersistentStorage();
    onToast('The Song Drop installed on your device');
  };
  const onOffline = () => onToast('Offline mode · Saved vault & cached tracks ready');
  const onOnline = () => onToast('Back online');

  let lastUpdateCheck = Date.now();
  const onVisibilityChange = () => {
    if (document.visibilityState !== 'visible') return;
    if (Date.now() - lastUpdateCheck < 30 * 60_000) return;
    lastUpdateCheck = Date.now();
    if ('serviceWorker' in navigator) {
      void navigator.serviceWorker
        .getRegistration()
        .then((reg) => reg?.update().catch(() => {}))
        .catch(() => {});
    }
  };

  if (isStandalonePwa()) {
    void requestPersistentStorage();
  }

  window.addEventListener('beforeinstallprompt', onBeforeInstall);
  window.addEventListener('appinstalled', onInstalled);
  window.addEventListener('offline', onOffline);
  window.addEventListener('online', onOnline);
  document.addEventListener('visibilitychange', onVisibilityChange);

  return () => {
    window.removeEventListener('beforeinstallprompt', onBeforeInstall);
    window.removeEventListener('appinstalled', onInstalled);
    window.removeEventListener('offline', onOffline);
    window.removeEventListener('online', onOnline);
    document.removeEventListener('visibilitychange', onVisibilityChange);
  };
}
