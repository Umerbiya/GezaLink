import { db, dbUrl, expect, registerByPhone, signInAsStaff, test } from './fixtures';

/**
 * Property references end to end (docs/architecture/listing-reference.md): a customer finds a listing by its reference and messages the
 * lister, the lister sees which listing it is, and an admin finds the same listing by the same number.
 *
 * Needs the local SMS and email captures and a throwaway database (`E2E_DB_URL`) with `v2_messaging` on and one sub-city.
 */
const SMS_LOG = process.env.E2E_SMS_LOG ?? '';
const EMAIL_LOG = process.env.E2E_EMAIL_LOG ?? '';
const stamp = String(Date.now()).slice(-7);
const PASSWORD = 'E2e-Passw0rd!42';
const TITLE = `E2E referenced flat ${stamp}`;

test.describe.configure({ mode: 'serial' });
test.describe('property reference: customer, lister, admin', () => {
  test.skip(!SMS_LOG || !EMAIL_LOG || !dbUrl, 'set E2E_SMS_LOG, E2E_EMAIL_LOG and E2E_DB_URL (throwaway local database)');
  let listingId = '';
  let reference = '';

  test('a customer finds the listing by its reference and messages the lister; the lister sees the reference', async ({ browser }) => {
    test.setTimeout(240_000);
    const lister = await (await browser.newContext()).newPage();
    const listerId = await registerByPhone(lister, `091${stamp}`, 'Lister Reference', PASSWORD);
    listingId = db(`insert into listings (id, owner_id, title, description, price, property_type, purpose, sub_city_id, status, activated_at, published_at, ranked_at, expires_at, updated_at)
      values (gen_random_uuid(), '${listerId}', '${TITLE}', 'A bright flat close to the main road.', 15000, 'apartment', 'rent',
              (select id from sub_cities limit 1), 'active', now(), now(), now(), now() + interval '60 days', now()) returning id`);
    db(`insert into property_metadata (id) values ('${listingId}')`);
    reference = db(`select reference_number from listings where id = '${listingId}'`);
    expect(reference).toMatch(/^GZ-\d{4}-\d{6,}$/);

    const buyer = await (await browser.newContext()).newPage();
    await registerByPhone(buyer, `092${stamp}`, 'Buyer Reference', PASSWORD);
    // typed the way a person would read it out
    await buyer.goto(`/en/listings?q=${encodeURIComponent(reference.toLowerCase().replace(/-/g, ' '))}`);
    await buyer.locator('main a', { hasText: TITLE }).first().click();
    await expect(buyer.getByTestId('listing-reference')).toHaveText(reference);

    await buyer.locator('main').getByRole('button', { name: 'Message', exact: true }).first().click();
    await expect(buyer).toHaveURL(/\/inbox\//);
    await expect(buyer.locator('main')).toContainText(reference);
    await buyer.getByRole('textbox', { name: /message/i }).fill(`Is ${reference} still available?`);
    await buyer.getByRole('button', { name: 'Send', exact: true }).click();
    await expect.poll(() => db(`select count(*) from messages m join conversations c on c.id = m.conversation_id where c.listing_id = '${listingId}' and m.kind = 'text'`)).toBe('1');

    await lister.goto('/en/inbox');
    await expect(lister.locator('main')).toContainText(reference);
    await lister.goto(`/en/dashboard?q=${reference}`);
    await expect(lister.locator('main')).toContainText(TITLE);
    await expect(lister.locator('main')).toContainText(reference);
  });

  test('an admin finds the same listing by its reference', async ({ browser }) => {
    test.setTimeout(180_000);
    const staff = await (await browser.newContext()).newPage();
    await signInAsStaff(staff, 'admin', `093${stamp}`, `e2e-ref-admin-${stamp}@local.invalid`, PASSWORD);
    await staff.goto(`/en/admin/listings?search=${reference.toLowerCase().replace(/-/g, '')}`);
    await expect(staff.locator('tbody tr')).toHaveCount(1);
    await expect(staff.locator('tbody tr')).toContainText(TITLE);
    await expect(staff.locator('tbody tr')).toContainText(reference);
    await staff.goto(`/en/admin/moderation/listings/${listingId}`);
    await expect(staff.locator('main').getByText(reference)).toBeVisible();
  });
});
