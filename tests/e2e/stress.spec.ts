import { type BrowserContext, expect, test } from '@playwright/test';

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

async function installContextApiMocks(context: BrowserContext) {
  await context.route('**/api/new-tracks**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, tracks: [], overrides: {} }),
    });
  });

  await context.route('**/api/cover**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'image/png',
      body: Buffer.from(TINY_PNG_BASE64, 'base64'),
    });
  });

  await context.route('**/api/lyrics**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ syncedLyrics: '', plainLyrics: '' }),
    });
  });

  await context.route('**/api/stream**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ ok: true, warmed: true }),
    });
  });
}

test.describe('Polish & Stress E2E — Web Vitals CLS, Rapid Mood Switching & Offline Mode', () => {
  test('maintains CLS <= 0.05 and zero errors during rapid Mood Tab switching on Home', async ({
    page,
    context,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.addInitScript(() => {
      (window as unknown as { __sdCls?: number }).__sdCls = 0;
      if (typeof PerformanceObserver === 'undefined') return;
      try {
        const obs = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            const ls = entry as PerformanceEntry & { value?: number; hadRecentInput?: boolean };
            if (!ls.hadRecentInput && typeof ls.value === 'number') {
              (window as unknown as { __sdCls: number }).__sdCls += ls.value;
            }
          }
        });
        obs.observe({ type: 'layout-shift', buffered: true });
      } catch {
        // Unsupported in this browser engine
      }
    });

    await installContextApiMocks(context);

    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Play current session' })).toBeEnabled({
      timeout: 15_000,
    });

    const tabs = [
      'Deep Focus',
      'Coffee & Calm',
      'Night Drive',
      'Groove & Dance',
      'Jazz & Soul',
      'Guitar & Riff',
      'This Hour',
    ];
    for (const tabName of tabs) {
      await page.getByRole('tab', { name: tabName }).click();
    }

    await page.waitForTimeout(250);
    const cls = await page.evaluate(() => (window as unknown as { __sdCls?: number }).__sdCls ?? 0);
    expect(cls).toBeLessThanOrEqual(0.05);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('displays Offline mode banner with Offline Vault link under real context.setOffline(true)', async ({
    page,
    context,
  }) => {
    const pageErrors: string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await installContextApiMocks(context);

    await page.goto('/');
    await expect(page.getByRole('button', { name: 'Play current session' })).toBeEnabled({
      timeout: 15_000,
    });

    await context.setOffline(true);
    const offlineLink = page.getByRole('link', { name: 'Open Offline Vault' });
    await expect(offlineLink).toBeVisible({ timeout: 5_000 });
    await expect(offlineLink).toHaveAttribute('href', '/library?tab=offline');

    await context.setOffline(false);
    await expect(offlineLink).toBeHidden({ timeout: 5_000 });
    expect(pageErrors).toEqual([]);
  });
});
