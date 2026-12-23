import { cards, expect, openSignIn, test } from './fixtures';

test('a guest can save a home and it survives a reload', async ({ page }) => {
  await page.goto('/en/listings');
  const card = cards(page).first();
  const href = (await card.locator('a[href*="/listings/"]').first().getAttribute('href'))!;
  const saved = page.locator(`main a[href="${href}"]`).first();
  await expect(async () => {
    await card.getByRole('button', { name: 'Save home' }).click({ timeout: 2000 });
    await expect(card.getByRole('button', { name: 'Save home' })).toHaveCount(0, { timeout: 1000 });
  }).toPass();
  await page.goto('/en/favorites');
  await expect(saved).toBeAttached();
  await page.reload();
  await expect(saved).toBeAttached();
});

test('a guest is asked to sign in for the dashboard', async ({ page }) => {
  await page.goto('/en/dashboard');
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page).not.toHaveURL(/\/en\/dashboard/);
});

test('sign-up and reset entry points are reachable', async ({ page }) => {
  await page.goto('/en');
  const dialog = await openSignIn(page);
  await dialog.getByText(/forgot/i).click();
  await expect(dialog.getByRole('button', { name: 'Send reset code' })).toBeDisabled();
});

test('the contact form requires a message', async ({ page }) => {
  await page.goto('/en/company/contact');
  await expect(async () => {
    await page.getByRole('button', { name: 'Send by email' }).click();
    await expect(page.getByText('Write a message first.')).toBeVisible({ timeout: 1000 });
  }).toPass();
});

test('Amharic pages declare their language', async ({ page }) => {
  for (const path of ['/am', '/am/listings', '/am/help']) {
    await page.goto(path);
    await expect(page.locator('html')).toHaveAttribute('lang', 'am');
    await expect(page.getByRole('heading', { level: 1 })).toContainText(/[\u1200-\u137F]/);
  }
});

test('the retired property-request page redirects away', async ({ page }) => {
  await page.goto('/en/account/requests');
  await expect(page).not.toHaveURL(/requests/);
});

test('robots.txt and sitemap.xml are served', async ({ request }) => {
  const robots = await request.get('/robots.txt');
  expect(await robots.text()).toContain('Sitemap:');
  const sitemap = await request.get('/sitemap.xml');
  expect(await sitemap.text()).toContain('/en/listings/');
});

for (const [width, height] of [[1366, 768], [768, 1024], [390, 844], [360, 800]]) {
  test(`no horizontal scroll at ${width}x${height}`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    for (const path of ['/en', '/en/listings', '/en/agencies', '/en/pricing', '/en/company/contact']) {
      await page.goto(path);
      const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
      expect(overflow, path).toBeLessThanOrEqual(0);
    }
  });
}

test('the mobile menu opens and closes', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('/en');
  const dialog = page.getByRole('dialog');
  await expect(async () => {
    await page.getByRole('button', { name: 'Open menu' }).click();
    await expect(dialog).toBeVisible({ timeout: 1000 });
  }).toPass();
  await expect(dialog.getByRole('link', { name: 'Saved Homes' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});
