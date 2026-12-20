import { expect, test } from '@playwright/test';

test.describe('Detail Pages E2E — Playlist, Comma-Artist, Sticky Mini-Header & Mobile Ergonomics', () => {
  test('Kinetic Indie shows live verified signature artists, zero nested buttons, zero overflow, and reveals sticky mini-header', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/playlist/Kinetic%20Indie');

    // Live signature artist Muse should appear without numbers (and stale 0-track Blur/Kasabian must NOT)
    await expect(page.getByRole('button', { name: 'Muse', exact: true }).first()).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByRole('button', { name: 'Download playlist for offline' })).toBeVisible();
    await expect(page.getByRole('button', { name: /^Blur\b/ })).toHaveCount(0);

    // Zero horizontal overflow & zero nested <button>
    const metrics = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      nestedButtons: document.querySelectorAll('button button').length,
    }));
    expect(metrics.scrollWidth).toBeLessThanOrEqual(metrics.innerWidth);
    expect(metrics.nestedButtons).toBe(0);

    // Scroll past Hero to reveal Sticky Mini-Header (validates cold-load callback ref IntersectionObserver)
    await page.evaluate(() => window.scrollTo(0, 700));
    await expect(
      page.getByRole('button', { name: 'Play Kinetic Indie', exact: true }).first(),
    ).toBeVisible();

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test('Tyler, The Creator ArtistDetailPage loads tracks cleanly (comma-in-name fix) and shows Sonic Neighbors', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });
    page.on('pageerror', (err) => pageErrors.push(err.message));

    await page.goto('/artist/Tyler%2C%20The%20Creator');

    await expect(page.getByRole('heading', { name: 'Tyler, The Creator' })).toBeVisible({
      timeout: 15_000,
    });
    await expect(page.getByText(/\d+ curated drops/)).toBeVisible();
    await expect(page.getByLabel('Sonic neighbors')).toBeVisible({ timeout: 15_000 });

    const overflow = await page.evaluate(() => ({
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
    }));
    expect(overflow.scrollWidth).toBeLessThanOrEqual(overflow.innerWidth);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
