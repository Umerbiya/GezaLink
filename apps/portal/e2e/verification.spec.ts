import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';

import am from '../messages/am.json';
import { db, dbUrl, expect, photo, test } from './fixtures';

/**
 * dec-23 phase 3: a member sends an ID on the web, an admin approves it in the console, and the badge shows on their listing.
 * Needs the local SMS and email captures (`E2E_SMS_LOG`, `E2E_EMAIL_LOG`), a writable media store, a throwaway database
 * (`E2E_DB_URL`) with `v2_verification` on. Never staging with a real SMS provider.
 */
const SMS_LOG = process.env.E2E_SMS_LOG ?? '';
const EMAIL_LOG = process.env.E2E_EMAIL_LOG ?? '';
const stamp = String(Date.now()).slice(-8);
const local = `09${stamp}`;
const e164 = `+251${local.slice(1)}`;
const NAME = 'Selam Testverified';
const PASSWORD = 'E2e-Passw0rd!42';
const ADMIN = `e2e-admin-${stamp}@local.invalid`;
const TITLE = `E2E verified listing ${stamp}`;

const captured = (file: string, to: string) =>
  readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
    .filter((m) => JSON.stringify(m).includes(to)).at(-1);

test.describe.configure({ mode: 'serial' });
test.describe('ID verification on the web', () => {
  test.skip(!SMS_LOG || !EMAIL_LOG || !dbUrl, 'set E2E_SMS_LOG, E2E_EMAIL_LOG and E2E_DB_URL (throwaway local database)');
  let member: Page;
  let memberId = '';
  let listingId = '';

  test.beforeAll(async ({ browser }) => {
    member = await browser.newPage();
  });
  test.afterAll(async () => {
    await member?.close();
  });
  const main = () => member.locator('main');
  /** Sign up by phone in the header's window, as any member does. */
  async function register(page: Page, number: string, name: string) {
    const to = `+251${number.slice(1)}`;
    const smsCode = () => captured(SMS_LOG, to)?.message.match(/\d{6}/)?.[0];
    await page.goto('/en');
    const dialog = page.getByRole('dialog');
    await expect(async () => {
      await page.getByRole('button', { name: 'Sign up' }).click();
      await expect(dialog).toBeVisible({ timeout: 1000 });
    }).toPass();
    await dialog.getByRole('textbox', { name: 'Phone' }).fill(number);
    await dialog.getByRole('button', { name: 'Send code' }).click();
    await expect.poll(smsCode).toBeTruthy();
    await dialog.getByRole('textbox', { name: 'Verification code 1 / 6' }).pressSequentially(smsCode()!);
    const passwords = dialog.locator('input[type="password"]');
    await passwords.nth(0).fill(PASSWORD);
    await passwords.nth(1).fill(PASSWORD);
    await dialog.getByRole('textbox', { name: 'Full name' }).fill(name);
    await passwords.nth(1).press('Enter');
    await expect(dialog).toBeHidden();
    return db(`select id from profiles where phone_number = '${to}'`);
  }

  test('a member sends an ID and sees it waiting', async () => {
    memberId = await register(member, local, NAME);

    await member.goto('/en/account/verification');
    const card = main().locator('[data-kind="identity"]');
    await expect(card).toContainText('Not submitted');
    await expect(main().locator('[data-kind="business_license"]')).toContainText('agency account');
    await card.getByRole('button', { name: 'Add a document' }).click();

    // an empty form names what is missing and sends nothing
    await card.getByRole('button', { name: 'Send for review' }).click();
    await expect(card.getByText('This is required.').first()).toBeVisible();

    await card.locator('input[type="file"]').setInputFiles([await photo(member, 'front.jpg', 30), await photo(member, 'back.jpg', 200)]);
    await card.getByRole('combobox').selectOption('national_id');
    await card.getByRole('textbox', { name: 'Document number' }).fill('ET-123456');
    await card.getByRole('textbox', { name: 'Name on the document' }).fill(NAME);
    await card.getByRole('button', { name: 'Send for review' }).click();
    await expect(card).toContainText('Waiting for review');
    await expect(card.getByRole('button', { name: 'Add a document' })).toHaveCount(0);
    expect(db(`select array_length(evidence_keys, 1) from verifications where profile_id = '${memberId}' and kind = 'identity'`)).toBe('2');
  });

  test('the page fits a phone in Amharic', async () => {
    await member.setViewportSize({ width: 390, height: 844 });
    await member.goto('/am/account/verification');
    await expect(main().getByRole('heading', { level: 1, name: am.verification.title })).toBeVisible();
    expect(await member.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390);
    await member.setViewportSize({ width: 1280, height: 800 });
  });

  test('an admin approves it and the badge shows on the listing', async ({ browser }) => {
    // staff: a second ordinary account, promoted in the throwaway database, which then signs in as staff do (email, then the code)
    const staff = await browser.newPage();
    const adminId = await register(staff, `07${stamp}`, 'E2E Admin');
    db(`update ba_user set email = '${ADMIN}', "emailVerified" = true where id::text = '${adminId}';
        update profiles set email = '${ADMIN}', role = 'admin' where id = '${adminId}'`);
    await staff.context().clearCookies();

    await staff.goto('/en/auth/login');
    await staff.locator('input[name="email"]').fill(ADMIN);
    await staff.locator('input[name="password"]').fill(PASSWORD);
    await staff.locator('button[type="submit"]').click();
    const otp = () => JSON.stringify(captured(EMAIL_LOG, ADMIN) ?? '').match(/\b\d{6}\b/)?.[0];
    await expect(staff).toHaveURL(/verify-2fa/);
    await expect.poll(otp).toBeTruthy();
    await staff.locator('input').first().pressSequentially(otp()!);
    await staff.locator('button[type="submit"]').click({ timeout: 2000 }).catch(() => {});
    await expect(staff).toHaveURL(/\/en\/admin/);

    const id = db(`select id from verifications where profile_id = '${memberId}' and kind = 'identity'`);
    await staff.goto(`/en/admin/verifications/${id}`);
    await staff.getByRole('button', { name: 'Approve' }).click();
    await staff.getByRole('dialog').getByRole('button', { name: 'Approve' }).click();
    await expect.poll(() => db(`select status from verifications where id = '${id}'`)).toBe('approved');
    await staff.close();

    // a live listing of the member's, inserted directly: publishing one is `registration-and-lister.spec.ts`'s job
    listingId = db(`set session_replication_role = replica;
      insert into listings (id, owner_id, title, description, price, property_type, purpose, sub_city_id, status, published_at, ranked_at, expires_at, updated_at)
      select gen_random_uuid(), '${memberId}', '${TITLE}', 'A bright two bedroom apartment close to the main road.', 15000, 'apartment', 'rent',
             (select id from sub_cities limit 1), 'active', now(), now(), now() + interval '60 days', now() returning id`);
    db(`insert into property_metadata (id) values ('${listingId}')`);
    await member.goto(`/en/listings/${listingId}`);
    await expect(main().getByText('Verified Owner').first()).toBeVisible();
    await member.goto('/en/account/verification');
    await expect(main().locator('[data-kind="identity"]')).toContainText('Verified');
  });
});
