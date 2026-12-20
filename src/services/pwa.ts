export interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed'; platform: string }>;
}

declare global {
  interface Window {
    __sdInstallPrompt?: BeforeInstallPromptEvent | null;
  }
}

const installSubscribers = new Set<(available: boolean) => void>();

function notifyInstallSubscribers(available: boolean): void {
  for (const cb of installSubscribers) {
    cb(available);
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
  const isIosDevice = /iPad|iPhone|iPod/.test(ua);
  const isIpadOsDesktop = /Macintosh/i.test(ua) && (window.navigator.maxTouchPoints ?? 0) > 1;
  if (!isIosDevice && !isIpadOsDesktop) return false;
  const isOtherIosBrowser = /CriOS|FxiOS|EdgiOS|OPiOS|Telegram/i.test(ua);
  return !isOtherIosBrowser && /Safari/i.test(ua);
}

export function getDeferredInstallPrompt(): BeforeInstallPromptEvent | null {
  if (typeof window === 'undefined') return null;
  return window.__sdInstallPrompt ?? null;
}

export function subscribeInstallPrompt(onChange: (available: boolean) => void): () => void {
  if (typeof window === 'undefined') return () => {};
  installSubscribers.add(onChange);

  const ac = new AbortController();
  const { signal } = ac;

  window.addEventListener(
    'beforeinstallprompt',
    (e: Event) => {
      e.preventDefault();
      window.__sdInstallPrompt = e as BeforeInstallPromptEvent;
      notifyInstallSubscribers(true);
    },
    { signal },
  );
  window.addEventListener(
    'appinstalled',
    () => {
      window.__sdInstallPrompt = null;
      notifyInstallSubscribers(false);
    },
    { signal },
  );

  return () => {
    installSubscribers.delete(onChange);
    ac.abort();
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
    notifyInstallSubscribers(false);
    return choice.outcome === 'accepted' ? 'accepted' : 'dismissed';
  } catch {
    window.__sdInstallPrompt = null;
    notifyInstallSubscribers(false);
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

const SW_UPDATE_THROTTLE_MS = 30 * 60_000;

export function initPwaLifecycle(onToast: (msg: string) => void): () => void {
  if (typeof window === 'undefined') return () => {};

  const ac = new AbortController();
  const { signal } = ac;
  let wasOffline = typeof navigator !== 'undefined' && navigator.onLine === false;
  let lastUpdateCheck = Date.now();

  if (isStandalonePwa()) {
    void requestPersistentStorage();
  }

  window.addEventListener(
    'beforeinstallprompt',
    (e: Event) => {
      e.preventDefault();
      window.__sdInstallPrompt = e as BeforeInstallPromptEvent;
      notifyInstallSubscribers(true);
    },
    { signal },
  );

  window.addEventListener(
    'appinstalled',
    () => {
      window.__sdInstallPrompt = null;
      notifyInstallSubscribers(false);
      void requestPersistentStorage();
      onToast('The Song Drop installed on your device');
    },
    { signal },
  );

  window.addEventListener(
    'offline',
    () => {
      wasOffline = true;
      onToast('Offline mode · Saved vault & cached tracks ready');
    },
    { signal },
  );

  window.addEventListener(
    'online',
    () => {
      if (!wasOffline) return;
      wasOffline = false;
      onToast('Back online');
    },
    { signal },
  );

  document.addEventListener(
    'visibilitychange',
    () => {
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastUpdateCheck < SW_UPDATE_THROTTLE_MS) return;
      lastUpdateCheck = Date.now();
      if ('serviceWorker' in navigator) {
        void navigator.serviceWorker
          .getRegistration()
          .then((reg) => reg?.update().catch(() => {}))
          .catch(() => {});
      }
    },
    { signal },
  );

  return () => ac.abort();
}
