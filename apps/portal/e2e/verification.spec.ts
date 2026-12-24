import type { Page } from '@playwright/test';

import am from '../messages/am.json';
import { db, dbUrl, expect, photo, registerByPhone, signInAsStaff, test } from './fixtures';

/**
 * dec-23 phase 3: a member sends an ID on the web, an admin approves it in the console, and the badge shows on their listing.
 * Needs the local SMS and email captures (`E2E_SMS_LOG`, `E2E_EMAIL_LOG`), a writable media store, a throwaway database
 * (`E2E_DB_URL`) with `v2_verification` on. Never staging with a real SMS provider.
 */
const SMS_LOG = process.env.E2E_SMS_LOG ?? '';
const EMAIL_LOG = process.env.E2E_EMAIL_LOG ?? '';
const stamp = String(Date.now()).slice(-8);
const local = `09${stamp}`;
const NAME = 'Selam Testverified';
const PASSWORD = 'E2e-Passw0rd!42';
const ADMIN = `e2e-admin-${stamp}@local.invalid`;
const TITLE = `E2E verified listing ${stamp}`;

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
  test('a member sends an ID and sees it waiting', async () => {
    memberId = await registerByPhone(member, local, NAME, PASSWORD);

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
    const staff = await browser.newPage();
    await signInAsStaff(staff, 'admin', `07${stamp}`, ADMIN, PASSWORD);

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
