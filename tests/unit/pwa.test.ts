import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type BeforeInstallPromptEvent,
  getStorageEstimate,
  initPwaLifecycle,
  isIosSafari,
  isStandalonePwa,
  promptPwaInstall,
  requestPersistentStorage,
  subscribeInstallPrompt,
} from '@/services/pwa';

function stubMatchMedia(matchesStandalone: boolean) {
  const orig = window.matchMedia;
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: vi.fn((query: string) => ({
      matches: matchesStandalone && query === '(display-mode: standalone)',
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    })),
  });
  return () => {
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: orig,
    });
  };
}

describe('PWA service utilities', () => {
  afterEach(() => {
    window.__sdInstallPrompt = null;
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('detects standalone PWA via matchMedia and navigator.standalone', () => {
    const restoreMatchMedia = stubMatchMedia(true);
    expect(isStandalonePwa()).toBe(true);
    restoreMatchMedia();

    const restoreFalse = stubMatchMedia(false);
    const nav = window.navigator as Navigator & { standalone?: boolean };
    nav.standalone = true;
    expect(isStandalonePwa()).toBe(true);

    nav.standalone = false;
    expect(isStandalonePwa()).toBe(false);
    delete nav.standalone;
    restoreFalse();
  });

  it('detects iPhone/iPadOS Safari and excludes Chrome, Firefox, and Telegram on iOS', () => {
    const uaSpy = vi.spyOn(window.navigator, 'userAgent', 'get');
    let touchPoints = 0;
    const origTpDesc = Object.getOwnPropertyDescriptor(window.navigator, 'maxTouchPoints');
    Object.defineProperty(window.navigator, 'maxTouchPoints', {
      configurable: true,
      get: () => touchPoints,
    });

    try {
      uaSpy.mockReturnValue(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
      );
      expect(isIosSafari()).toBe(true);

      // Modern iPadOS desktop-mode UA
      uaSpy.mockReturnValue(
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Safari/605.1.15',
      );
      touchPoints = 5;
      expect(isIosSafari()).toBe(true);

      // Desktop macOS (0 touch points)
      touchPoints = 0;
      expect(isIosSafari()).toBe(false);

      // iOS Chrome & Telegram WebView excluded
      uaSpy.mockReturnValue(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/125.0.0.0 Mobile/15E148 Safari/604.1',
      );
      expect(isIosSafari()).toBe(false);

      uaSpy.mockReturnValue(
        'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1 Telegram',
      );
      expect(isIosSafari()).toBe(false);
    } finally {
      if (origTpDesc) {
        Object.defineProperty(window.navigator, 'maxTouchPoints', origTpDesc);
      } else {
        delete (window.navigator as { maxTouchPoints?: number }).maxTouchPoints;
      }
    }
  });

  it('subscribes to beforeinstallprompt and appinstalled cleanly and unsubscribes', () => {
    const onChange = vi.fn();
    const unsub = subscribeInstallPrompt(onChange);

    const promptEvt = new Event('beforeinstallprompt', {
      cancelable: true,
    }) as BeforeInstallPromptEvent;
    promptEvt.prompt = vi.fn().mockResolvedValue(undefined);
    promptEvt.userChoice = Promise.resolve({ outcome: 'accepted', platform: 'web' });

    window.dispatchEvent(promptEvt);
    expect(promptEvt.defaultPrevented).toBe(true);
    expect(onChange).toHaveBeenCalledWith(true);

    window.dispatchEvent(new Event('appinstalled'));
    expect(onChange).toHaveBeenCalledWith(false);
    expect(window.__sdInstallPrompt).toBeNull();

    unsub();
    onChange.mockClear();
    window.dispatchEvent(new Event('beforeinstallprompt', { cancelable: true }));
    expect(onChange).not.toHaveBeenCalled();
  });

  it('handles promptPwaInstall for unavailable, accepted, dismissed, and error outcomes', async () => {
    expect(await promptPwaInstall()).toBe('unavailable');

    const acceptedPrompt = {
      prompt: vi.fn().mockResolvedValue(undefined),
      userChoice: Promise.resolve({ outcome: 'accepted' as const, platform: 'web' }),
    } as unknown as BeforeInstallPromptEvent;
    window.__sdInstallPrompt = acceptedPrompt;
    expect(await promptPwaInstall()).toBe('accepted');
    expect(window.__sdInstallPrompt).toBeNull();

    const dismissedPrompt = {
      prompt: vi.fn().mockResolvedValue(undefined),
      userChoice: Promise.resolve({ outcome: 'dismissed' as const, platform: 'web' }),
    } as unknown as BeforeInstallPromptEvent;
    window.__sdInstallPrompt = dismissedPrompt;
    expect(await promptPwaInstall()).toBe('dismissed');
    expect(window.__sdInstallPrompt).toBeNull();

    const failingPrompt = {
      prompt: vi.fn().mockRejectedValue(new Error('Prompt blocked')),
      userChoice: Promise.resolve({ outcome: 'dismissed' as const, platform: 'web' }),
    } as unknown as BeforeInstallPromptEvent;
    window.__sdInstallPrompt = failingPrompt;
    expect(await promptPwaInstall()).toBe('unavailable');
    expect(window.__sdInstallPrompt).toBeNull();
  });

  it('handles requestPersistentStorage and getStorageEstimate', async () => {
    const origStorage = navigator.storage;
    const persistMock = vi.fn().mockResolvedValue(true);
    const persistedMock = vi.fn().mockResolvedValue(false);
    const estimateMock = vi.fn().mockResolvedValue({
      usage: 5 * 1024 * 1024 + 256 * 1024,
      quota: 512 * 1024 * 1024,
    });

    Object.defineProperty(navigator, 'storage', {
      configurable: true,
      value: {
        persist: persistMock,
        persisted: persistedMock,
        estimate: estimateMock,
      },
    });

    expect(await requestPersistentStorage()).toBe(true);
    expect(persistMock).toHaveBeenCalledTimes(1);

    persistedMock.mockResolvedValue(true);
    expect(await requestPersistentStorage()).toBe(true);
    expect(persistMock).toHaveBeenCalledTimes(1);

    const est = await getStorageEstimate();
    expect(est).toEqual({ usedMb: 5.3, quotaMb: 512 });

    Object.defineProperty(navigator, 'storage', {
      configurable: true,
      value: origStorage,
    });
  });

  it('manages offline/online transitions, throttled SW update checks, and AbortController cleanup', async () => {
    vi.useFakeTimers();
    const restoreMatchMedia = stubMatchMedia(false);
    const onLineSpy = vi.spyOn(window.navigator, 'onLine', 'get').mockReturnValue(true);
    const updateMock = vi.fn().mockResolvedValue(undefined);
    const origSw = navigator.serviceWorker;
    Object.defineProperty(navigator, 'serviceWorker', {
      configurable: true,
      value: {
        getRegistration: vi.fn().mockResolvedValue({ update: updateMock }),
      },
    });

    const onToast = vi.fn();
    const cleanup = initPwaLifecycle(onToast);

    // Spurious online event without prior offline should not toast
    window.dispatchEvent(new Event('online'));
    expect(onToast).not.toHaveBeenCalled();

    // Offline -> Online transition
    onLineSpy.mockReturnValue(false);
    window.dispatchEvent(new Event('offline'));
    expect(onToast).toHaveBeenCalledWith('Offline mode · Saved vault & cached tracks ready');

    onLineSpy.mockReturnValue(true);
    window.dispatchEvent(new Event('online'));
    expect(onToast).toHaveBeenCalledWith('Back online');

    // Installed toast
    window.dispatchEvent(new Event('appinstalled'));
    expect(onToast).toHaveBeenCalledWith('The Song Drop installed on your device');

    // Visibility update check throttled to 30m
    Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
    document.dispatchEvent(new Event('visibilitychange'));
    await Promise.resolve();
    expect(updateMock).not.toHaveBeenCalled();

    vi.advanceTimersByTime(31 * 60_000);
    document.dispatchEvent(new Event('visibilitychange'));
    await vi.runAllTicks();
    expect(updateMock).toHaveBeenCalledTimes(1);

    // Cleanup aborts all listeners
    cleanup();
    onToast.mockClear();
    window.dispatchEvent(new Event('offline'));
    expect(onToast).not.toHaveBeenCalled();

    Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: origSw });
    restoreMatchMedia();
  });
});
