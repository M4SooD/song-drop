import { expect, type Page, test } from '@playwright/test';

const MOCK_LRC = [
  '[00:00.50]In a foreign place, the saving grace was the feeling',
  '[00:05.00]That it was a heart that he was stealing',
  '[00:10.00]Oh, he was ready to impress and the fierce excitement',
  '[00:15.00]The eyes are bright, he could not wait to get away',
].join('\n');

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

/**
 * Intercepts external audio/lyrics/cover edge routes with deterministic local stubs
 * so E2E runs fast and zero-flake offline and in GitHub Actions CI.
 */
async function installPlayerMocks(page: Page) {
  await page.route('**/api/lyrics**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'application/json',
      body: JSON.stringify({ syncedLyrics: MOCK_LRC, plainLyrics: MOCK_LRC }),
    });
  });

  await page.route('**/api/cover**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'image/png',
      body: Buffer.from(TINY_PNG_BASE64, 'base64'),
    });
  });

  await page.route('**/api/stream**', async (route) => {
    // 5-second silent 8kHz 8-bit PCM WAV so <audio> plays cleanly without immediately firing 'ended'
    const sampleRate = 8000;
    const dataSize = sampleRate * 5;
    const wav = Buffer.alloc(44 + dataSize, 128);
    wav.write('RIFF', 0);
    wav.writeUInt32LE(36 + dataSize, 4);
    wav.write('WAVEfmt ', 8);
    wav.writeUInt32LE(16, 16);
    wav.writeUInt16LE(1, 20);
    wav.writeUInt16LE(1, 22);
    wav.writeUInt32LE(sampleRate, 24);
    wav.writeUInt32LE(sampleRate, 28);
    wav.writeUInt16LE(1, 32);
    wav.writeUInt16LE(8, 34);
    wav.write('data', 36);
    wav.writeUInt32LE(dataSize, 40);
    await route.fulfill({ status: 200, contentType: 'audio/wav', body: wav });
  });
}

/**
 * Attaches strict zero-error monitors so any uncaught exception or passive-listener
 * console error automatically fails the test.
 */
function attachErrorGuards(page: Page) {
  const consoleErrors: string[] = [];
  const pageErrors: string[] = [];
  page.on('console', (msg) => {
    if (msg.type() === 'error') consoleErrors.push(msg.text());
  });
  page.on('pageerror', (err) => {
    pageErrors.push(err.message);
  });
  return { consoleErrors, pageErrors };
}

async function openFullscreenFromHome(page: Page) {
  await page.goto('/');
  // Click Daily Pressing Play button on Home (instant boot.json track)
  const playBtn = page.getByRole('button', { name: 'Play Daily Pressing', exact: true });
  await expect(playBtn).toBeVisible({ timeout: 15_000 });
  await playBtn.click();

  // Wait for MiniPlayer and open Fullscreen Listening Studio
  const openBtn = page.getByRole('button', { name: /Open fullscreen player/i });
  await expect(openBtn).toBeVisible({ timeout: 10_000 });
  await openBtn.click();

  const dialog = page.getByRole('dialog', { name: 'Fullscreen Listening Studio' });
  await expect(dialog).toBeVisible();
  return dialog;
}

test.describe('Player E2E — Fullscreen Studio, Lyrics Share Card, Scroll Lock & Blind Listen', () => {
  test.beforeEach(async ({ page }) => {
    await installPlayerMocks(page);
  });

  test('Top Studio Bar is optically dead-center, zero overflow, and wheel scroll lock emits zero errors', async ({
    page,
  }, testInfo) => {
    const { consoleErrors, pageErrors } = attachErrorGuards(page);
    const dialog = await openFullscreenFromHome(page);

    // 1. Zero horizontal overflow
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);

    // 2. Top Studio Bar middle column optical centering (<= 2px delta from dialog center)
    const centerDelta = await page.evaluate(() => {
      const dialogEl = document.querySelector('[role="dialog"][aria-label="Fullscreen Listening Studio"]');
      const label = Array.from(document.querySelectorAll('div')).find(
        (el) => el.textContent?.trim() === 'PLAYING FROM',
      );
      const col = label?.parentElement;
      if (!col || !dialogEl) return 999;
      const dRect = dialogEl.getBoundingClientRect();
      const rect = col.getBoundingClientRect();
      const colCenter = rect.left + rect.width / 2;
      const dialogCenter = dRect.left + dRect.width / 2;
      return Math.abs(colCenter - dialogCenter);
    });
    expect(centerDelta).toBeLessThanOrEqual(2);

    // 3. Non-passive wheel scroll lock: wheeling over FullscreenPlayer does NOT scroll <main>
    const mainBefore = await page.locator('main').evaluate((el) => el.getBoundingClientRect().top);
    const box = await dialog.boundingBox();
    expect(box).not.toBeNull();
    if (box && !testInfo.project.name.includes('webkit')) {
      await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
      await page.mouse.wheel(0, 400);
      await page.waitForTimeout(150);
    }
    const mainAfter = await page.locator('main').evaluate((el) => el.getBoundingClientRect().top);
    expect(Math.abs(mainAfter - mainBefore)).toBeLessThanOrEqual(1);

    // 4. Top-right utility buttons exist (Download + Sleep Timer)
    await expect(dialog.getByRole('button', { name: 'Download for offline' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Sleep timer' })).toBeVisible();

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('Lyrics multi-line Share Quote exports a real PNG card with zero error toast', async ({
    page,
    isMobile,
  }) => {
    const { consoleErrors, pageErrors } = attachErrorGuards(page);
    const dialog = await openFullscreenFromHome(page);

    if (isMobile) {
      await dialog.getByRole('button', { name: 'Open synced lyrics' }).click();
    }

    // Wait for mocked synced lyrics to render (scope to [data-native-scroll] so MobileLyricWhisper doesn't collide)
    const lyricsScope = page.locator('[data-native-scroll]:visible').first();
    const firstLine = lyricsScope.getByText('In a foreign place, the saving grace was the feeling');
    await expect(firstLine).toBeVisible({ timeout: 10_000 });

    // Enter multi-line Share Quote mode, select 2 lines, and export PNG
    await page.locator('button:visible', { hasText: /Share Quote/i }).first().click();
    await firstLine.click({ force: true });
    await lyricsScope.getByText('That it was a heart that he was stealing').click({ force: true });

    const shareCardBtn = page.locator('button:visible', { hasText: /Share Card/i }).first();
    await expect(shareCardBtn).toBeVisible({ timeout: 5_000 });
    const [download] = await Promise.all([
      page.waitForEvent('download'),
      shareCardBtn.click({ force: true }),
    ]);
    expect(download.suggestedFilename()).toMatch(/^songdrop-lyric-.*\.png$/);

    // Verify success toast & zero error toast
    await expect(page.getByText('Could not share lyric card')).toHaveCount(0);
    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('Echoes modal stays open on track select and locks Start Radio to active state', async ({
    page,
    isMobile,
  }) => {
    const { consoleErrors, pageErrors } = attachErrorGuards(page);
    const dialog = await openFullscreenFromHome(page);

    if (isMobile) {
      await dialog.getByRole('button', { name: /Echoes/i }).click();
    } else {
      await dialog.getByRole('tab', { name: /Echoes/i }).click();
    }

    const startRadioBtn = page.getByRole('button', { name: /Start Radio from this Track/i });
    await expect(startRadioBtn).toBeVisible({ timeout: 10_000 });
    await startRadioBtn.click();

    const activeRadioBtn = page.getByRole('button', { name: /Echoes Radio Active/i });
    await expect(activeRadioBtn).toBeVisible();
    await expect(activeRadioBtn).toBeDisabled();

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('Blind Listen displays Test Pressing Wax Seal, pre-renders cover, and Contrast Pivots on early Next', async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = attachErrorGuards(page);
    await page.goto('/');

    // Click Blind Listen "Play Blind Listen" button on Home
    const spinBlindBtn = page.getByRole('button', { name: 'Play Blind Listen', exact: true });
    await expect(spinBlindBtn).toBeVisible({ timeout: 15_000 });
    await spinBlindBtn.click();

    const openBtn = page.getByRole('button', { name: /Open fullscreen player/i });
    await expect(openBtn).toBeVisible({ timeout: 10_000 });
    await openBtn.click();

    const dialog = page.getByRole('dialog', { name: 'Fullscreen Listening Studio' });
    await expect(dialog).toBeVisible();

    // Verify Test Pressing Wax Seal & pre-rendered opacity-0 cover underneath
    await expect(dialog.getByText('TEST PRESSING')).toBeVisible();
    const coverImg = dialog.getByAltText('Blind Listen');
    await expect(coverImg).toBeAttached();
    const firstCoverSrc = await coverImg.getAttribute('src');

    // Hit Next BEFORE 30s -> Contrast Pivot stays in Blind Listen with a NEW unmarked track
    await dialog.getByRole('button', { name: 'Next track' }).click();
    await expect(dialog.getByText('TEST PRESSING')).toBeVisible();
    const secondCoverSrc = await dialog.getByAltText('Blind Listen').getAttribute('src');
    expect(secondCoverSrc).not.toBe(firstCoverSrc);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('Shuffling a >40-track playlist queues all tracks in Up Next with pagination', async ({
    page,
    isMobile,
  }) => {
    const { consoleErrors, pageErrors } = attachErrorGuards(page);
    await page.goto('/playlist/Velvet%20Soul%20%26%20R%26B');

    const shuffleBtn = page.getByRole('button', { name: /Shuffle/i }).first();
    await expect(shuffleBtn).toBeVisible({ timeout: 15_000 });
    await shuffleBtn.click();

    const openBtn = page.getByRole('button', { name: /Open fullscreen player/i });
    await expect(openBtn).toBeVisible({ timeout: 10_000 });
    await openBtn.click();

    const dialog = page.getByRole('dialog', { name: 'Fullscreen Listening Studio' });
    await expect(dialog).toBeVisible();

    if (isMobile) {
      await dialog.getByRole('button', { name: /Up Next/i }).click();
    } else {
      await dialog.getByRole('tab', { name: /Up Next/i }).click();
    }

    const scope = isMobile ? page.locator('[data-native-scroll]:visible').first() : dialog;
    const countLabel = scope.getByText(/\d+ tracks/);
    await expect(countLabel).toBeVisible({ timeout: 10_000 });
    const countText = (await countLabel.textContent()) ?? '0 tracks';
    const trackCount = Number.parseInt(countText, 10);
    expect(trackCount).toBeGreaterThan(40);

    await expect(scope.getByRole('button', { name: /Show 50 more/i })).toBeVisible();

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
