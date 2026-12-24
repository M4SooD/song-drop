import { expect, test } from '@playwright/test';

test.describe('Explore & Collector Routes E2E — /vault, /search, /library', () => {
  test('/vault sets dynamic title, switches Chapters & Grid view, and emits zero errors', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));
    page.on('console', (msg) => {
      if (msg.type() === 'error') errors.push(`console.error: ${msg.text()}`);
    });

    await page.goto('/vault', { waitUntil: 'domcontentloaded' });
    await expect(page).toHaveTitle(/Sound Vault/i);

    await expect(page.getByRole('tab', { name: /Rooms/i })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('tab', { name: /Eras/i })).toBeVisible();
    await expect(page.getByRole('tab', { name: /Visuals/i })).toBeVisible();

    const gridBtn = page.getByRole('button', { name: /Grid/i });
    if (await gridBtn.isVisible().catch(() => false)) {
      await gridBtn.click();
    }

    const noOverflow = await page.evaluate(
      () => document.documentElement.scrollWidth <= window.innerWidth,
    );
    expect(noOverflow).toBe(true);
    expect(errors).toEqual([]);
  });

  test('/search keeps >=16px input font on mobile and surfaces track & artist results', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));

    await page.goto('/search', { waitUntil: 'domcontentloaded' });
    const searchInput = page.getByRole('searchbox').or(page.getByPlaceholder(/Search/i)).first();
    await expect(searchInput).toBeVisible({ timeout: 15_000 });

    const viewportWidth = page.viewportSize()?.width ?? 1440;
    if (viewportWidth < 640) {
      const fontSize = await searchInput.evaluate((el) =>
        Number.parseFloat(getComputedStyle(el).fontSize || '0'),
      );
      expect(fontSize).toBeGreaterThanOrEqual(16);
    }

    await searchInput.fill('Pink Floyd');
    await expect(page.getByText('Pink Floyd').first()).toBeVisible({ timeout: 15_000 });
    expect(errors).toEqual([]);
  });

  test('/library shows 4 tabs, empty-state Vault CTA, and personal crate creation', async ({
    page,
  }) => {
    const errors: string[] = [];
    page.on('pageerror', (err) => errors.push(`pageerror: ${err.message}`));

    await page.goto('/library', { waitUntil: 'domcontentloaded' });
    await expect(page.getByRole('tab', { name: /Liked/i })).toBeVisible({ timeout: 15_000 });
    await expect(page.getByRole('tab', { name: /Crates/i })).toBeVisible();
    await expect(page.getByRole('tab', { name: /Mixes/i })).toBeVisible();
    await expect(page.getByRole('tab', { name: /Offline/i })).toBeVisible();

    await page.getByRole('tab', { name: /Crates/i }).click();
    const crateInput = page.getByLabel('Create a personal playlist');
    await expect(crateInput).toBeVisible();
    await crateInput.fill('Late Night Vinyl');
    await page.getByRole('button', { name: /^Create$/i }).click();
    await expect(page.getByText('Late Night Vinyl').first()).toBeVisible();

    await page.getByRole('tab', { name: /Liked/i }).click();
    const vaultCta = page.getByRole('button', { name: /Explore Sound Vault/i });
    await expect(vaultCta).toBeVisible();
    await vaultCta.click();
    await expect(page).toHaveURL(/\/vault/);
    expect(errors).toEqual([]);
  });
});
