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
    expect(swText).toContain('the-song-drop-v157');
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

  test('serves standalone /lite player cleanly at 320x568 with search and audio stream wiring', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(msg.text());
    });

    const silentWav = Buffer.alloc(44 + 1600, 0x80);
    silentWav.write('RIFF', 0);
    silentWav.writeUInt32LE(36 + 1600, 4);
    silentWav.write('WAVEfmt ', 8);
    silentWav.writeUInt32LE(16, 16);
    silentWav.writeUInt16LE(1, 20);
    silentWav.writeUInt16LE(1, 22);
    silentWav.writeUInt32LE(8000, 24);
    silentWav.writeUInt32LE(8000, 28);
    silentWav.writeUInt16LE(1, 32);
    silentWav.writeUInt16LE(8, 34);
    silentWav.write('data', 36);
    silentWav.writeUInt32LE(1600, 40);

    await page.route('**/api/stream*', async (route) => {
      await route.fulfill({ status: 200, contentType: 'audio/wav', body: silentWav });
    });

    await page.route('**/api/lyrics*', async (route) => {
      await route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({ syncedLyrics: '[00:00.50] First line\n[00:04.00] Second line' }),
      });
    });

    await page.setViewportSize({ width: 320, height: 568 });
    const res = await page.goto('/lite/');
    expect(res?.status()).toBe(200);

    // Wait for catalog tracks to render
    const firstRowPlay = page.locator('.row-play').first();
    await expect(firstRowPlay).toBeVisible({ timeout: 15_000 });

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(overflow).toBe(false);

    // Verify search filters the list
    const initialCount = await page.locator('#countLabel').textContent();
    await page.locator('#searchInput').fill('Radiohead');
    await expect(page.locator('#countLabel')).not.toHaveText(initialCount || '', {
      timeout: 5_000,
    });
    await page.locator('#searchClear').click();

    // Clicking a track wires <audio> src directly to /api/stream?msg_id=
    await page.locator('.row-play').first().click();
    const audioSrc = await page.locator('#audioEl').getAttribute('src');
    expect(audioSrc).toContain('/api/stream?msg_id=');
    await expect(page.locator('#playerBar')).toHaveClass(/show/);

    // Searchable Playlist Picker modal
    await page.locator('#openRoomsBtn').click();
    await expect(page.locator('#roomsModal')).toHaveClass(/show/);
    await page.locator('#roomSearchInput').fill('Daily');
    await page.locator('#pickerList .picker-row[data-room="Daily"]').click();
    await expect(page.locator('#roomsModal')).not.toHaveClass(/show/);
    await expect(page.locator('#roomLabel')).toHaveText('Daily');

    // Simple Fullscreen Player + iOS Scroll Lock
    await page.locator('#openFullPlayerBtn').click();
    await expect(page.locator('#fullPlayer')).toHaveClass(/show/);
    expect(await page.evaluate(() => document.body.style.position)).toBe('fixed');
    const fpOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(fpOverflow).toBe(false);
    await page.locator('#fpLikeBtn').click();
    await expect(page.locator('#fpLikeBtn')).toHaveClass(/liked/);

    // Minimal Lyrics Sheet
    await page.locator('#openLyricsBtn').click();
    await expect(page.locator('#lyricsModal')).toHaveClass(/show/);
    await expect(page.locator('#lyricsBody')).toContainText('First line');
    await page.locator('#closeLyricsBtn').click();
    await expect(page.locator('#lyricsModal')).not.toHaveClass(/show/);

    // Full Queue Sheet
    await page.locator('#openQueueBtn').click();
    await expect(page.locator('#queueModal')).toHaveClass(/show/);
    const qOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth > window.innerWidth,
    );
    expect(qOverflow).toBe(false);
    const secondQueueRow = page.locator('#queueList .q-row').nth(1);
    await expect(secondQueueRow).toBeVisible();
    const secondTitle = await secondQueueRow.locator('.q-title').textContent();
    await secondQueueRow.click();
    await expect(page.locator('#queueModal')).not.toHaveClass(/show/);
    await expect(page.locator('#fpTitle')).toHaveText(secondTitle || '');

    // Single-Artist View from Fullscreen Player
    await page.locator('#fpArtistBtn').click();
    await expect(page.locator('#fullPlayer')).not.toHaveClass(/show/);
    expect(await page.evaluate(() => document.body.style.position)).toBe('');
    await expect(page.locator('#artistBanner')).toHaveClass(/show/);
    await page.locator('#clearArtistBtn').click();
    await expect(page.locator('#artistBanner')).not.toHaveClass(/show/);

    // Minimal Videos tab & modal
    await page.locator('#roomsBar .room-btn[data-room="Videos"]').click();
    await expect(page.locator('#videoTabs')).toHaveClass(/show/);
    const firstVideoRow = page.locator('#listRoot .row-play[data-action="video"]').first();
    await expect(firstVideoRow).toBeVisible({ timeout: 15_000 });
    await firstVideoRow.click();
    await expect(page.locator('#videoModal')).toHaveClass(/show/);
    const vidSrc = await page.locator('#vidFrame').getAttribute('src');
    expect(vidSrc).toContain('youtube.com/embed/');
    expect(vidSrc).toContain('origin=');
    expect(vidSrc).toContain('fs=1');
    expect(await page.locator('#vidFrame').getAttribute('referrerpolicy')).toBe(
      'strict-origin-when-cross-origin',
    );
    await expect(page.locator('#vidFsBtn')).toBeVisible();
    await page.locator('#vidFsBtn').click();

    // Minimize video to corner PiP without reloading iframe & unlock background scroll
    await page.locator('#minVideoBtn').click();
    await expect(page.locator('#videoModal')).toHaveClass(/minimized/);
    expect(await page.evaluate(() => document.body.style.position)).toBe('');
    expect(await page.locator('#vidFrame').getAttribute('src')).toBe(vidSrc);

    // Expand back to full modal & re-lock background scroll
    await page.locator('#vidExpandBtn').click();
    await expect(page.locator('#videoModal')).not.toHaveClass(/minimized/);
    expect(await page.evaluate(() => document.body.style.position)).toBe('fixed');

    await page.locator('#closeVideoBtn').click();
    await expect(page.locator('#videoModal')).not.toHaveClass(/show/);
    expect(await page.evaluate(() => document.body.style.position)).toBe('');

    expect(errors).toEqual([]);
  });

  test('serves robots.txt, sitemap.xml, and dedicated 404 screen for unknown routes', async ({
    page,
    request,
  }) => {
    const robotsRes = await request.get('/robots.txt');
    expect(robotsRes.status()).toBe(200);
    expect(await robotsRes.text()).toContain('Disallow: /admin');

    const sitemapRes = await request.get('/sitemap.xml');
    expect(sitemapRes.status()).toBe(200);
    expect(await sitemapRes.text()).toContain('<urlset');

    await page.goto('/non-existent-route-404');
    await expect(page.getByText('404 · SIDE B MISSING')).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole('button', { name: 'Return Home' })).toBeVisible();
  });
});
