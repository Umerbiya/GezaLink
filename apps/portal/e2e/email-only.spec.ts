import { readFileSync } from 'node:fs';

import { expect, photo, recoverPassword, test, testListing } from './fixtures';

/**
 * Registration by email alone is complete: no phone number is asked for, and the member can use the site. Needs the capture file
 * of a local email gateway (`E2E_EMAIL_LOG`, one JSON message per line with `to`). Two accounts an hour per IP, like the phone spec.
 */
const EMAIL_LOG = process.env.E2E_EMAIL_LOG ?? '';
const SMS_LOG = process.env.E2E_SMS_LOG ?? '';
const email = `e2e-${Date.now()}@qa.invalid`;
const NAME = 'Liya Emailonly';
const PASSWORD = 'E2e-Passw0rd!42';

test.describe.configure({ mode: 'serial' });
test.describe('an email-only account', () => {
  test.skip(!EMAIL_LOG, 'set E2E_EMAIL_LOG (local email capture)');

  const code = () => {
    const last = readFileSync(EMAIL_LOG, 'utf8').trim().split('\n').filter((l) => l.includes(email)).at(-1);
    return last?.match(/(?<![#\w])\d{6}(?!\w)/)?.[0];
  };

  test('registers without a phone and can use the member area and contact a lister', async ({ page }) => {
    test.setTimeout(120_000);
    await page.goto('/en');
    const dialog = page.getByRole('dialog');
    await expect(async () => {
      await page.getByRole('button', { name: 'Sign up' }).click();
      await expect(dialog).toBeVisible({ timeout: 1000 });
    }).toPass();
    await dialog.getByRole('button', { name: 'Email', exact: true }).click();
    await dialog.getByRole('textbox', { name: 'Email' }).fill(email);
    await dialog.getByRole('button', { name: 'Send code' }).click();
    await expect.poll(code).toBeTruthy();
    await dialog.getByRole('textbox', { name: 'Verification code 1 / 6' }).pressSequentially(code()!);
    await dialog.getByRole('textbox', { name: 'Full name' }).fill(NAME);
    await dialog.locator('input[type="password"]').nth(0).fill(PASSWORD);
    await dialog.locator('input[type="password"]').nth(1).fill(PASSWORD);
    await dialog.locator('input[type="password"]').nth(1).press('Enter');
    await expect(dialog).toBeHidden();

    await page.goto('/en/account');
    await expect(page.locator('main')).toContainText(NAME);
    await expect(page.locator('main')).not.toContainText('pending:');

    // publishing is not blocked: the dashboard does not ask for a phone
    await page.goto('/en/dashboard');
    await expect(page.locator('main').getByRole('heading', { level: 1 })).toBeVisible();
    await expect(page.getByText(/to publish/)).toHaveCount(0);

    // and publishes a listing: no phone is asked for anywhere on the way
    await page.goto('/en/dashboard/listings/new');
    const main = page.locator('main');
    const next = () => main.getByRole('button', { name: 'Continue' }).click();
    await expect(main.getByRole('heading').first()).toBeVisible();
    if (await main.getByRole('button', { name: 'Rent it out' }).count()) {
      await expect(async () => {
        await main.getByRole('button', { name: 'Rent it out' }).click();
        await expect(main.getByRole('button', { name: 'Rent it out' })).toHaveAttribute('aria-pressed', 'true', { timeout: 500 });
      }).toPass();
      await main.getByRole('button', { name: 'Apartment' }).click();
      await next();
      await main.getByRole('combobox', { name: 'Sub-city' }).click();
      await page.getByRole('option').first().click();
      await next();
      await main.getByRole('textbox', { name: 'Title' }).fill(`E2E email-only listing ${Date.now()}`);
      await main.getByRole('textbox', { name: 'Description' }).fill('A test listing by a member who registered with email only. Bright rooms, a kitchen and a balcony, water tank.');
      for (const field of ['Bedrooms', 'Bathrooms', 'Floors in the building']) await main.getByRole('textbox', { name: field }).fill('2');
      await next();
      await next();
      await main.locator('input[type="file"]').setInputFiles([await photo(page, 'g.jpg', 90), await photo(page, 'h.jpg', 220), await photo(page, 'i.jpg', 340)]);
      await expect(main.getByText('3 of 20 photos')).toBeVisible();
      await next();
      await main.getByRole('textbox', { name: /ETB/ }).fill('12000');
      await next();
      await main.getByRole('button', { name: 'Submit for review' }).click();
      await expect(main.getByRole('heading', { name: /Submitted/ })).toBeVisible();
    }

    // a phone can be added afterwards on the profile page (dec-23 2.1)
    if (SMS_LOG) {
      const local = `09${String(Date.now()).slice(-8)}`;
      const sms = () => {
        const lines = readFileSync(SMS_LOG, 'utf8').trim().split('\n').filter((l) => l.includes(`+251${local.slice(1)}`));
        return lines.at(-1)?.match(/(?<!\d)\d{6}(?!\d)/)?.[0];
      };
      await page.goto('/en/account/profile');
      const section = page.locator('#phone');
      await expect(async () => {
        await section.getByRole('textbox').first().fill(local);
        await section.getByRole('button', { name: 'Send code' }).click({ timeout: 1000 });
        await expect.poll(sms, { timeout: 5000 }).toBeTruthy();
      }).toPass();
      await section.locator('#phone-code').fill(sms()!);
      await section.getByRole('button', { name: 'Verify phone' }).click();
      const password = section.locator('input[type="password"]');
      await expect(password).toBeVisible();
      await password.fill(PASSWORD);
      await section.getByRole('button', { name: 'Verify phone' }).click();
      await expect(section.getByText(/verified/i).first()).toBeVisible();
    }

    test.skip(!testListing, 'set E2E_LISTING_ID for the contact part');
    await page.goto(`/en/listings/${testListing}`);
    await expect(async () => {
      await page.getByRole('button', { name: 'Message', exact: true }).first().click({ timeout: 2000 });
      await expect(page).toHaveURL(/\/en\/inbox\/[0-9a-f-]{36}/, { timeout: 5000 });
    }).toPass();
    await page.locator('main textarea').fill('E2E message from an email-only account');
    await page.locator('main textarea').press('Enter');
    await expect(page.locator('main').getByText('E2E message from an email-only account').last()).toBeVisible();
  });

  test('recovers the password by email', async ({ page }) => {
    await recoverPassword(page, 'Email', email, code, 'E2e-Recovered!43');
  });
});
