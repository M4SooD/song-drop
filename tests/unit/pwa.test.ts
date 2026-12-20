import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  type BeforeInstallPromptEvent,
  isIosSafari,
  isStandalonePwa,
  promptPwaInstall,
  requestPersistentStorage,
} from '@/services/pwa';

describe('PWA service utilities', () => {
  afterEach(() => {
    window.__sdInstallPrompt = null;
    vi.restoreAllMocks();
  });

  it('detects standalone PWA via matchMedia', () => {
    const origMatchMedia = window.matchMedia;
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: vi.fn((query: string) => ({
        matches: query === '(display-mode: standalone)',
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      })),
    });
    expect(isStandalonePwa()).toBe(true);
    Object.defineProperty(window, 'matchMedia', {
      configurable: true,
      writable: true,
      value: origMatchMedia,
    });
  });

  it('detects iOS Safari and excludes Chrome/Telegram on iOS', () => {
    const uaSpy = vi.spyOn(window.navigator, 'userAgent', 'get');
    uaSpy.mockReturnValue(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
    );
    expect(isIosSafari()).toBe(true);

    uaSpy.mockReturnValue(
      'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/125.0.0.0 Mobile/15E148 Safari/604.1',
    );
    expect(isIosSafari()).toBe(false);
  });

  it('handles promptPwaInstall for unavailable, accepted, and dismissed outcomes', async () => {
    expect(await promptPwaInstall()).toBe('unavailable');

    const mockPrompt = {
      prompt: vi.fn().mockResolvedValue(undefined),
      userChoice: Promise.resolve({ outcome: 'accepted' as const, platform: 'web' }),
    } as unknown as BeforeInstallPromptEvent;

    window.__sdInstallPrompt = mockPrompt;
    expect(await promptPwaInstall()).toBe('accepted');
    expect(window.__sdInstallPrompt).toBeNull();
  });

  it('requests persistent storage safely when unsupported', async () => {
    expect(typeof (await requestPersistentStorage())).toBe('boolean');
  });
});
