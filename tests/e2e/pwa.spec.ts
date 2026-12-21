import { expect, test } from '@playwright/test';

test.describe('PWA Architecture, Hidden Scrollbars & Detail Stacking E2E', () => {
  test('serves valid web app manifest with shortcuts and reachable icons', async ({ request }) => {
    const res = await request.get('/manifest.json');
    expect(res.status()).toBe(200);
    const manifest = (await res.json()) as {
      display?: string;
      display_override?: string[];
      launch_handler?: { client_mode?: string[] };
      shortcuts?: Array<{ name: string; url: string }>;
      icons?: Array<{ src: string; purpose?: string }>;
    };

    expect(manifest.display).toBe('standalone');
    expect(manifest.display_override).toContain('standalone');
    expect(manifest.launch_handler?.client_mode).toContain('navigate-existing');
    expect(manifest.shortcuts?.length).toBeGreaterThanOrEqual(3);
    expect(manifest.icons?.some((i) => i.purpose === 'maskable')).toBe(true);

    for (const icon of manifest.icons ?? []) {
      const iconRes = await request.get(icon.src);
      expect(iconRes.status()).toBe(200);
    }
  });

  test('serves updated service worker with navigationPreload and cacheFirstImmutable', async ({
    request,
  }) => {
    const swRes = await request.get('/sw.js');
    expect(swRes.status()).toBe(200);
    const swText = await swRes.text();
    expect(swText).toContain('the-song-drop-v145');
    expect(swText).toContain('navigationPreload');
    expect(swText).toContain('isImmutableAsset');
  });

  test('hides global scrollbars, sets mobile PWA meta tags, and keeps Parisian Touch pills layered cleanly', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    await page.goto('/');

    const homeMetrics = await page.evaluate(() => {
      const docStyle = getComputedStyle(document.documentElement);
      const bodyStyle = getComputedStyle(document.body);
      const appleCapable = document.querySelector('meta[name="apple-mobile-web-app-capable"]');
      const tgScript = document.querySelector('script[src="/assets/telegram-web-app.js"]');
      return {
        scrollbarWidth: docStyle.scrollbarWidth,
        bodyScrollbarWidth: bodyStyle.scrollbarWidth,
        overscrollY: bodyStyle.overscrollBehaviorY,
        appleCapable: appleCapable?.getAttribute('content'),
        tgAsync: tgScript?.hasAttribute('async') || tgScript?.hasAttribute('defer'),
      };
    });

    expect(homeMetrics.scrollbarWidth).toBe('none');
    expect(homeMetrics.bodyScrollbarWidth).toBe('none');
    expect(homeMetrics.overscrollY).toBe('none');
    expect(homeMetrics.appleCapable).toBe('yes');
    expect(homeMetrics.tgAsync).toBe(false);

    // Check Parisian Touch stacking & curation (0 Parcels tracks)
    await page.goto('/playlist/Parisian%20Touch');
    await expect(page.getByRole('button', { name: /The Groove Drops/i })).toBeVisible({
      timeout: 15_000,
    });

    const filterBtn = page.getByRole('button', { name: 'Search within list' });
    await filterBtn.click();
    await page.getByLabel('Filter tracks').fill('Parcels');
    await expect(page.getByText(/No tracks match/i)).toBeVisible();

    expect(consoleErrors).toEqual([]);
  });
});
