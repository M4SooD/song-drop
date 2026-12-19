import { expect, type Page, test } from '@playwright/test';

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';

async function installHomeMocks(page: Page) {
  await page.route('**/api/cover**', async (route) => {
    await route.fulfill({
      status: 200,
      contentType: 'image/png',
      body: Buffer.from(TINY_PNG_BASE64, 'base64'),
    });
  });

  await page.route('**/api/stream**', async (route) => {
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

test.describe('Home E2E — Header Logo, Vinyl Stage Hero, Curated Rooms, Daily Pressing & Fresh Drops', () => {
  test.beforeEach(async ({ page }) => {
    await installHomeMocks(page);
  });

  test('renders Logo Option 1, zero horizontal overflow, zero nested buttons in Phase 1-2 cards, and zero errors', async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = attachErrorGuards(page);
    await page.goto('/');

    // 1. Logo Option 1 loads cleanly in header
    const logoImg = page.locator('header a[aria-label="The Song Drop — Home"] img');
    await expect(logoImg).toBeVisible();
    await expect
      .poll(() => logoImg.evaluate((el: HTMLImageElement) => el.naturalWidth))
      .toBeGreaterThan(0);

    // 2. Zero horizontal overflow
    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);

    // 3. Zero nested <button> inside <button> across Hero, Curated Rooms, Daily Pressing & Fresh Drops
    const nestedButtons = await page.evaluate(() => document.querySelectorAll('button button').length);
    expect(nestedButtons).toBe(0);

    // 4. Interactive Daily Pressing Stamp button shows 90% guidance toast
    const stampBtn = page.getByRole('button', { name: /Listen to 90%/i });
    await expect(stampBtn).toBeVisible({ timeout: 15_000 });
    await stampBtn.click();
    await expect(page.getByText(/90% of today's pressing/i)).toBeVisible();

    // 5. Fresh Drops displays Spin 32 Drops CTA
    await expect(page.getByRole('button', { name: /Spin \d+ Drops/i })).toBeVisible();

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('Mood Tabs update Hero and directly-connected Curated Rooms in unison, and Spin Session starts playback', async ({
    page,
  }) => {
    const { consoleErrors, pageErrors } = attachErrorGuards(page);
    await page.goto('/');

    // Switch Mood Tab to Night Drive -> Hero & Rooms rail both update in unison
    await page.getByRole('tab', { name: 'Night Drive' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Open Road & Neon' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Night Drive Rooms' })).toBeVisible();

    // Switch Mood Tab to Coffee & Calm -> Hero & Rooms rail update again
    await page.getByRole('tab', { name: 'Coffee & Calm' }).click();
    await expect(page.getByRole('heading', { level: 1, name: 'Analog Café' })).toBeVisible();
    await expect(page.getByRole('heading', { level: 2, name: 'Coffee & Calm Rooms' })).toBeVisible();

    // Spin Session starts playback and surfaces Fresh Mix button + MiniPlayer
    const spinBtn = page.getByRole('button', { name: 'Play current session' });
    await expect(spinBtn).toBeEnabled({ timeout: 15_000 });
    await spinBtn.click();

    await expect(page.getByRole('button', { name: /Open fullscreen player/i })).toBeVisible({
      timeout: 10_000,
    });
    await expect(
      page.getByRole('button', { name: 'Spin a fresh mix for this session' }),
    ).toBeVisible();

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
