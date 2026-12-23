import { expect, test } from './fixtures';

// Confirmed bugs from the QA audit. `test.fail()` keeps the run green while the bug exists and turns it red once fixed:
// then delete the `test.fail()` line, and the test stays as the regression test.

test('a member page never publishes the pending i18n key in the agency title', async ({ page }) => {
  await page.goto('/en/agencies');
  const link = page.locator('main a[href*="/agencies/"]').first();
  test.skip(!(await link.count()), 'no agency with a live listing');
  await page.goto((await link.getAttribute('href'))!);
  test.fail();
  await expect(page).not.toHaveTitle(/listerPage\./, { timeout: 2000 });
});

test('loading more results uses a translated label', async ({ page }) => {
  const errors: string[] = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  await page.goto('/en/listings');
  await page.mouse.wheel(0, 20000);
  await expect(async () => {
    await page.mouse.wheel(0, 20000);
    expect(errors.join()).toContain('common.loadingMore');
  }).toPass({ timeout: 15_000 }).catch(() => {});
  test.fail();
  expect(errors.filter((e) => e.includes('MISSING_MESSAGE'))).toEqual([]);
});

test('"%" is searched as text, not as a wildcard', async ({ page }) => {
  await page.goto('/en/listings?q=%25%25%25%25');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  await page.waitForTimeout(1500); // the assertion below is an absence: let the results render first
  test.fail();
  await expect(page.locator('main article')).toHaveCount(0, { timeout: 3000 });
});

test('an unknown agency answers 404', async ({ request }) => {
  test.fail();
  expect((await request.get('/en/agencies/no-such-agency')).status()).toBe(404);
});

test('the Amharic contact page fits a 360px screen', async ({ page }) => {
  await page.setViewportSize({ width: 360, height: 800 });
  await page.goto('/am/company/contact');
  test.fail();
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0);
});
