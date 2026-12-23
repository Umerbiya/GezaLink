import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';

import { expect, photo, recoverPassword, test, testListing } from './fixtures';

/**
 * Regression tests for the four bugs of the 2026-12-22 audit. They register one new phone account per run, so they need the SMS
 * capture file of a local gateway (`E2E_SMS_LOG`, one JSON `{to, message}` per line) and a writable media store. Never staging
 * with a real SMS provider. Registration is limited to two accounts per hour per IP: flush the local Redis between runs.
 */
const SMS_LOG = process.env.E2E_SMS_LOG ?? '';
const local = `09${String(Date.now()).slice(-8)}`;
const e164 = `+251${local.slice(1)}`;
const NAME = 'Selam Testregistrant';
const PASSWORD = 'E2e-Passw0rd!42';
const PHONE = /(\+251|\b0)9\d{8}\b/;

test.describe.configure({ mode: 'serial' });
test.describe('a newly registered phone account', () => {
  test.skip(!SMS_LOG, 'set E2E_SMS_LOG (local SMS capture)');
  let page: Page;

  test.beforeAll(async ({ browser }) => {
    page = await browser.newPage();
  });
  test.afterAll(async () => {
    await page?.close();
  });

  const code = () =>
    readFileSync(SMS_LOG, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((m) => m.to === e164).at(-1)?.message.match(/\d{6}/)?.[0];

  const main = () => page.locator('main');
  const next = () => main().getByRole('button', { name: 'Continue' }).click();
  const step = (n: number) => expect(main().getByText(new RegExp(`Step ${n} of 7 ·`))).toBeVisible();

  test('registration keeps the typed name and never shows the phone as a name', async () => {
    await page.goto('/en');
    const dialog = page.getByRole('dialog');
    await expect(async () => {
      await page.getByRole('button', { name: 'Sign up' }).click();
      await expect(dialog).toBeVisible({ timeout: 1000 });
    }).toPass();
    await dialog.getByRole('textbox', { name: 'Phone' }).fill(local);
    await dialog.getByRole('button', { name: 'Send code' }).click();
    await expect.poll(code).toBeTruthy();
    await dialog.getByRole('textbox', { name: 'Verification code 1 / 6' }).pressSequentially(code()!);

    const name = dialog.getByRole('textbox', { name: 'Full name' });
    const passwords = dialog.locator('input[type="password"]');
    await expect(name).toBeVisible();
    await passwords.nth(0).fill(PASSWORD);
    await passwords.nth(1).fill(PASSWORD);
    await name.fill(e164); // a phone number typed as a name is refused
    await passwords.nth(1).press('Enter');
    await expect(dialog.getByRole('alert')).toBeVisible();
    await name.fill(NAME);
    await passwords.nth(1).press('Enter');
    await expect(dialog).toBeHidden();

    await page.goto('/en/account/profile');
    await expect(main().getByRole('textbox').first()).toHaveValue(NAME); // the field has no programmatic label
  });

  test('become-agency: a member without an agency gets the onboarding form', async () => {
    await page.goto('/en/become-agency');
    await expect(main().getByRole('heading', { level: 1, name: 'Become an agency' })).toBeVisible();
    await expect(main().getByRole('textbox', { name: 'Business name' })).toBeVisible();
    await expect(main().getByRole('button', { name: 'Create agency page' })).toBeDisabled();
  });

  test('wizard: photo uploads keep the step and the form, and the listing is submitted with them', async () => {
    await page.goto('/en/dashboard/listings/new');
    await expect(main().getByRole('heading').first()).toBeVisible();
    test.skip(!(await main().getByRole('button', { name: 'Rent it out' }).count()), 'v2_listing_wizard is off');
    await expect(async () => {
      await main().getByRole('button', { name: 'Rent it out' }).click();
      await expect(main().getByRole('button', { name: 'Rent it out' })).toHaveAttribute('aria-pressed', 'true', { timeout: 500 });
    }).toPass();
    await main().getByRole('button', { name: 'Apartment' }).click();
    await next();
    await main().getByRole('combobox', { name: 'Sub-city' }).click();
    await page.getByRole('option').first().click();
    await next();
    await step(3);
    const title = `E2E wizard listing ${Date.now()}`;
    await main().getByRole('textbox', { name: 'Title' }).fill(title);
    await main().getByRole('textbox', { name: 'Description' }).fill('An automated test listing. Two bright rooms, a kitchen and a balcony close to the main road, water tank.');
    await main().getByRole('textbox', { name: 'Bedrooms' }).fill('2');
    await main().getByRole('textbox', { name: 'Bathrooms' }).fill('1');
    await main().getByRole('textbox', { name: 'Floors in the building' }).fill('3');
    await next();
    await step(4);
    await next();
    await step(5);

    // a failed upload says so and keeps the step
    await page.route('**/dashboard/listings/**', (route) =>
      route.request().headers()['content-type']?.startsWith('multipart/') ? route.abort() : route.fallback());
    const input = main().locator('input[type="file"]');
    await input.setInputFiles([await photo(page, 'broken.jpg', 10)]);
    await expect(main().getByRole('alert')).toContainText('broken.jpg');
    await step(5);
    await page.unroute('**/dashboard/listings/**');

    await input.setInputFiles([await photo(page, 'a.jpg', 40), await photo(page, 'b.jpg', 160)]);
    await expect(main().getByText('2 of 20 photos')).toBeVisible();
    await input.setInputFiles([await photo(page, 'c.jpg', 280)]);
    await expect(main().getByText('3 of 20 photos')).toBeVisible();
    // the button is enabled again once the last action has answered (a refresh that remounts the wizard arrives with it)
    await expect(main().getByRole('button', { name: /photos/i }).first()).toBeEnabled();
    await step(5);

    await main().getByRole('button', { name: 'Back' }).click();
    await main().getByRole('button', { name: 'Back' }).click();
    await expect(main().getByRole('textbox', { name: 'Title' })).toHaveValue(title);
    await next();
    await next();
    await expect(main().getByText('3 of 20 photos')).toBeVisible();

    // reloading resumes the saved draft, photos included
    await page.reload();
    await expect(page).toHaveURL(/\/dashboard\/listings\/[0-9a-f-]{36}\/edit/);
    await step(1);
    for (let n = 2; n <= 5; n++) {
      await next();
      await step(n);
    }
    await expect(main().getByText('3 of 20 photos')).toBeVisible();
    await next();
    await main().getByLabel('Rent per month (ETB)').fill('15000');
    await next();
    await step(7);
    await expect(main().getByText('3 of 20 photos')).toBeVisible();
    await main().getByRole('button', { name: 'Submit for review' }).click();
    await expect(main().getByRole('heading', { name: /Submitted/ })).toBeVisible();
  });

  test('wizard: a listing submitted straight from /new shows the confirmation', async () => {
    await page.goto('/en/dashboard/listings/new');
    await expect(main().getByRole('heading').first()).toBeVisible();
    test.skip(!(await main().getByRole('button', { name: 'Sell it' }).count()), 'v2_listing_wizard is off');
    await expect(async () => {
      await main().getByRole('button', { name: 'Sell it' }).click();
      await expect(main().getByRole('button', { name: 'Sell it' })).toHaveAttribute('aria-pressed', 'true', { timeout: 500 });
    }).toPass();
    await main().getByRole('button', { name: 'House' }).click();
    await next();
    await main().getByRole('combobox', { name: 'Sub-city' }).click();
    await page.getByRole('option').first().click();
    await next();
    await main().getByRole('textbox', { name: 'Title' }).fill(`E2E direct listing ${Date.now()}`);
    await main().getByRole('textbox', { name: 'Description' }).fill('A second automated test listing for sale, with a small garden, parking for one car and a water tank in the yard.');
    await main().getByRole('textbox', { name: 'Bedrooms' }).fill('3');
    await main().getByRole('textbox', { name: 'Bathrooms' }).fill('2');
    await main().getByRole('textbox', { name: 'Floors in the building' }).fill('2');
    await next();
    await next();
    await main().locator('input[type="file"]').setInputFiles([await photo(page, 'd.jpg', 60), await photo(page, 'e.jpg', 200), await photo(page, 'f.jpg', 320)]);
    await expect(main().getByText('3 of 20 photos')).toBeVisible();
    await next();
    await main().getByRole('textbox', { name: /ETB/ }).fill('3500000');
    await next();
    await main().getByRole('button', { name: 'Submit for review' }).click();
    await expect(main().getByRole('heading', { name: /Submitted/ })).toBeVisible();
  });

  test('become-agency: after creating the agency the member gets the edit screen', async () => {
    await page.goto('/en/become-agency');
    const business = `E2E Homes ${Date.now()}`;
    const field = main().getByRole('textbox', { name: 'Business name' });
    await expect(async () => {
      await field.fill(business);
      await expect(main().getByText('This address is free.')).toBeVisible({ timeout: 3000 });
    }).toPass();
    await main().getByRole('button', { name: 'Create agency page' }).click();
    await expect(main().getByRole('heading', { name: 'Your agency page is ready.' })).toBeVisible();
    await page.goto('/en/become-agency');
    await expect(main().getByRole('heading', { level: 1, name: 'Your agency page' })).toBeVisible();
    await expect(main().getByRole('textbox', { name: 'Business name' })).toHaveValue(business);
  });

  test('recovers the password by phone', async () => {
    await recoverPassword(page, 'Phone', local, code, 'E2e-Recovered!43');
  });
});

test('become-agency sends a guest to sign in', async ({ page }) => {
  await page.goto('/en/become-agency');
  await expect(page.getByRole('dialog')).toBeVisible();
  await expect(page).not.toHaveURL(/become-agency(\?|$)/);
});

test('a listing never shows a phone number as its lister', async ({ page }) => {
  test.skip(!testListing, 'set E2E_LISTING_ID');
  await page.goto(`/en/listings/${testListing}`);
  const card = page.locator('[aria-labelledby="lister-card-title"]').filter({ visible: true }).first();
  await expect(card).toBeVisible();
  await expect(card).not.toContainText(PHONE);
  const profile = card.getByRole('link', { name: /live listing/i });
  if (await profile.count()) {
    await page.goto((await profile.getAttribute('href'))!);
    await expect(page.getByRole('heading', { level: 1 })).not.toContainText(PHONE);
    await expect(page).not.toHaveTitle(PHONE);
  }
});
