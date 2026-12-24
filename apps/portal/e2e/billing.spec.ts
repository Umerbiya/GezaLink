import type { Page } from '@playwright/test';

import am from '../messages/am.json';
import { db, dbUrl, expect, photo, registerByPhone, signInAsStaff, test } from './fixtures';

/**
 * dec-23 4.5: a member buys a plan, leaves the page, finds the order from the sidebar, sends a receipt, Finance confirms it on the
 * Finance screen, and the member downloads the invoice. Then billing is switched off and the order and invoice are still theirs.
 *
 * Needs the local SMS and email captures, a writable media store, and a throwaway database (`E2E_DB_URL`) prepared with `v2_billing`
 * and `v2_subscriptions` on, the Basic plan active with a made-up monthly price, and a made-up company bank account.
 * `E2E_DRAIN_URL` and `E2E_CRON_SECRET` point at the local API, which renders the invoice PDF. Never a shared database.
 */
const SMS_LOG = process.env.E2E_SMS_LOG ?? '';
const EMAIL_LOG = process.env.E2E_EMAIL_LOG ?? '';
const DRAIN_URL = process.env.E2E_DRAIN_URL ?? '';
const stamp = String(Date.now()).slice(-8);
const PASSWORD = 'E2e-Passw0rd!42';
const FINANCE = `e2e-finance-${stamp}@local.invalid`;

test.describe.configure({ mode: 'serial' });
test.describe('buying a plan on the web', () => {
  test.skip(!SMS_LOG || !EMAIL_LOG || !dbUrl || !DRAIN_URL, 'set E2E_SMS_LOG, E2E_EMAIL_LOG, E2E_DB_URL and E2E_DRAIN_URL');
  let member: Page;
  let memberId = '';
  let orderId = '';
  let reference = '';

  test.beforeAll(async ({ browser }) => {
    member = await browser.newPage();
  });
  test.afterAll(async () => {
    db(`update feature_flags set enabled = true where key = 'v2_billing'`);
    await member?.close();
  });
  const main = () => member.locator('main');
  const sidebar = () => member.getByRole('navigation', { name: 'Account', exact: true });
  const overflow = () => member.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);

  test('chooses a plan and leaves the payment page', async () => {
    memberId = await registerByPhone(member, `09${stamp}`, 'E2E Buyer', PASSWORD);
    // Creating a first listing is what gives an account its type, and a plan is refused without one.
    db(`update profiles set account_type = 'individual' where id = '${memberId}'`);
    await member.goto('/en/pricing');
    // posting is free in this database, so no posting fee is mentioned (ACC-09)
    await expect(main()).not.toContainText('posting fee');
    await member.getByRole('button', { name: 'Choose Basic' }).click();
    await expect(member).toHaveURL(/\/en\/dashboard\/orders\/[0-9a-f-]{36}$/);
    orderId = member.url().split('/').pop()!;
    reference = db(`select reference from orders where id = '${orderId}'`);
    await expect(main().getByRole('heading', { level: 1, name: 'Pay for your plan' })).toBeVisible();
    await expect(main().getByRole('link', { name: 'Back to my plan' })).toHaveAttribute('href', '/en/dashboard/plan');
    await member.goto('about:blank');
  });

  test('finds the order from the sidebar and sends a receipt', async () => {
    await member.goto('/en/account');
    await sidebar().getByRole('link', { name: 'Orders' }).click();
    await expect(main().getByRole('heading', { level: 1, name: 'Orders' })).toBeVisible();
    await expect(main()).toContainText('Basic plan');
    await expect(main()).toContainText('Waiting for payment');
    await expect(main()).toContainText('777');
    await member.getByRole('link', { name: `Pay order ${reference}` }).click();
    await expect(member).toHaveURL(new RegExp(orderId));

    await member.getByLabel('Receipt (photo or PDF)').setInputFiles(await photo(member, 'receipt.jpg', 90));
    await member.getByLabel('Name on the transfer').fill('E2E Buyer');
    await member.getByLabel('When you paid').fill('2026-01-15T10:30');
    await member.getByRole('button', { name: 'Send receipt' }).click();
    await expect(main()).toContainText('We are checking your payment');
    expect(db(`select status from orders where id = '${orderId}'`)).toBe('payment_submitted');
    expect(db(`select count(*) from orders where user_id = '${memberId}'`)).toBe('1');
  });

  test('Finance confirms it on the Finance screen', async ({ browser }) => {
    const finance = await browser.newPage();
    await signInAsStaff(finance, 'finance', `07${stamp}`, FINANCE, PASSWORD);
    await finance.goto('/en/admin/payments');
    await finance.locator(`a[href$="/admin/payments/${orderId}"]`).first().click();
    await expect(finance.locator('main')).toContainText(reference);
    await finance.getByRole('button', { name: 'Confirm payment' }).click();
    await finance.getByRole('dialog').getByRole('button', { name: 'Confirm payment' }).click();
    await expect.poll(() => db(`select status from orders where id = '${orderId}'`)).toBe('confirmed');
    await finance.close();
  });

  test('downloads the invoice', async () => {
    // the API's job queue renders the PDFs; the scheduler would call this every minute
    const drained = await member.request.post(DRAIN_URL, { headers: { authorization: `Bearer ${process.env.E2E_CRON_SECRET}` } });
    expect(drained.ok()).toBe(true);

    await member.goto(`/en/dashboard/orders/${orderId}`);
    await expect(main()).toContainText('Your plan is ready.');
    await expect(main()).not.toContainText('listing is now in review');

    // the payment page has no sidebar of its own
    await member.goto('/en/account');
    await sidebar().getByRole('link', { name: 'Orders' }).click();
    const number = db(`select number from invoices where order_id = '${orderId}'`);
    await member.getByRole('link', { name: `Invoice ${number}` }).click();
    await expect(member).toHaveURL(/\/en\/dashboard\/invoices#invoice-/);

    for (const language of ['English', 'አማርኛ']) {
      const [request] = await Promise.all([
        member.context().waitForEvent('request', (r) => r.url().includes('/invoices/') && r.url().includes('.pdf')),
        member.getByRole('button', { name: new RegExp(`${number}.*${language}`) }).click(),
      ]);
      const pdf = await (await member.request.get(request.url())).body();
      expect(pdf.subarray(0, 5).toString()).toBe('%PDF-');
    }
  });

  test('the groups fit a laptop and a phone, in Amharic too', async () => {
    await member.setViewportSize({ width: 1366, height: 768 });
    await member.goto('/en/dashboard/orders');
    for (const group of ['Listing', 'Looking', 'Billing', 'Account']) await expect(sidebar().getByRole('list', { name: group })).toBeVisible();
    await member.screenshot({ path: 'test-results/orders-1366.png' });
    await member.setViewportSize({ width: 390, height: 844 });
    await member.goto('/am/dashboard/orders');
    await expect(main().getByRole('heading', { level: 1, name: am.orders.title })).toBeVisible();
    expect(await overflow()).toBeLessThanOrEqual(0);
    await member.screenshot({ path: 'test-results/orders-390-am.png' });
    await member.goto(`/am/dashboard/orders/${orderId}`);
    expect(await overflow()).toBeLessThanOrEqual(0);
    await member.setViewportSize({ width: 1280, height: 800 });
  });

  test('with billing switched off, the buyer keeps Orders and Invoices and a newcomer has neither', async ({ browser }) => {
    test.setTimeout(120_000);
    db(`update feature_flags set enabled = false where key = 'v2_billing'`);
    // the flag table is read at most once in 30 s per process
    await member.waitForTimeout(31_000);
    await member.goto('/en/dashboard/orders');
    await expect(main()).toContainText('Basic plan');
    await expect(sidebar().getByRole('link', { name: 'Invoices' })).toBeVisible();
    await expect(sidebar().getByRole('link', { name: 'My plan' })).toHaveCount(0);
    await member.goto('/en/dashboard/invoices');
    await expect(main().getByRole('heading', { level: 1, name: 'Invoices' })).toBeVisible();

    const other = await browser.newPage();
    await registerByPhone(other, `09${String(Number(stamp) + 1).padStart(8, '0').slice(-8)}`, 'E2E Newcomer', PASSWORD);
    await other.goto('/en/account');
    await expect(other.getByRole('navigation', { name: 'Account', exact: true }).getByRole('link', { name: 'Orders' })).toHaveCount(0);
    await other.goto('/en/dashboard/orders');
    await expect(other.getByRole('heading', { name: 'Page not found' })).toBeVisible();
    await other.close();
  });
});
