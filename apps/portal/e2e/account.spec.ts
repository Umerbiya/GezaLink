import { account, expect, signIn, test, testListing } from './fixtures';

test.describe('signed-in flows', () => {
  test.skip(!account.id || !account.password, 'set E2E_USER and E2E_PASSWORD (a dedicated test account)');

  test('wrong password is refused', async ({ page }) => {
    await page.goto('/en');
    const dialog = await signIn(page, 'not-the-password-123');
    await expect(dialog).toContainText(/incorrect|password/i);
    await expect(page.getByRole('button', { name: 'Log in' }).or(dialog).first()).toBeVisible();
  });

  test('sign in, stay signed in, sign out', async ({ page }) => {
    await page.goto('/en');
    await expect(await signIn(page)).toBeHidden();
    await page.goto('/en/account');
    await page.reload();
    await expect(page).toHaveURL(/\/en\/account/);
    await page.getByRole('button', { name: 'Sign out' }).first().click();
    await expect(page.getByRole('button', { name: 'Log in' })).toBeVisible();
  });

  test('the test listing offers chat, and offer and viewing forms start incomplete', async ({ page }) => {
    test.skip(!testListing, 'set E2E_LISTING_ID (a listing of a dedicated test lister; the v2 flags must be on)');
    test.setTimeout(120_000);
    await page.goto('/en');
    await expect(await signIn(page)).toBeHidden();
    // Known issue: past 30 auth calls a minute get-session answers 429 and the pages look signed out. Wait for the window.
    await expect.poll(async () => (await page.request.get('/api/auth/get-session')).status(), { timeout: 75_000, intervals: [5000] }).toBe(200);
    await page.goto(`/en/listings/${testListing}`);
    const dialog = page.getByRole('dialog');
    for (const [open, send] of [['Make an offer', 'Send offer'], ['Request a viewing', 'Send request']]) {
      const button = page.getByRole('button', { name: open });
      if (!(await button.count())) continue; // already open for this account
      await button.first().click();
      await expect(dialog.getByRole('button', { name: send })).toBeDisabled();
      await page.keyboard.press('Escape');
    }
    await expect(async () => {
      await page.getByRole('button', { name: 'Message', exact: true }).first().click({ timeout: 2000 });
      await expect(page).toHaveURL(/\/en\/inbox\/[0-9a-f-]{36}/, { timeout: 5000 });
    }).toPass();
    const text = `E2E message ${Date.now()}`;
    await page.locator('main textarea').fill(text);
    await page.locator('main textarea').press('Enter');
    await expect(page.locator('main').getByText(text).last()).toBeVisible();
  });
});
