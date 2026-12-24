import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { expect, test as base, type Page } from '@playwright/test';

/** 1x1 PNG, served in place of CDN media when E2E_STUB_MEDIA=1 (a machine that cannot resolve the CDN host). */
const PIXEL = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpV9gAAAABJRU5ErkJggg==', 'base64');

export const test = base.extend({
  page: async ({ page }, provide) => {
    if (process.env.E2E_STUB_MEDIA === '1') {
      await page.route(/\/_next\/image\?|\.(jpe?g|png|webp)$/i, (route) => route.fulfill({ contentType: 'image/png', body: PIXEL }));
    }
    await provide(page);
  },
});
export { expect };

/** A dedicated test account and a listing owned by a dedicated test lister. Never point these at real people. */
export const account = { id: process.env.E2E_USER ?? '', password: process.env.E2E_PASSWORD ?? '' };
export const testListing = process.env.E2E_LISTING_ID ?? '';

export const cards = (page: Page) => page.locator('main article');
export const listingLinks = (page: Page) => page.locator('main a[href*="/listings/"]:not([aria-hidden="true"])');

/** The header button is server rendered; clicking before hydration does nothing, so retry until the dialog opens. */
export async function openSignIn(page: Page) {
  const dialog = page.getByRole('dialog');
  await expect(async () => {
    await page.getByRole('button', { name: 'Log in' }).click();
    await expect(dialog).toBeVisible({ timeout: 1000 });
  }).toPass();
  return dialog;
}

export async function signIn(page: Page, password = account.password) {
  const dialog = await openSignIn(page);
  await dialog.getByRole('textbox', { name: 'Email or phone' }).fill(account.id);
  await dialog.getByRole('textbox', { name: 'Password' }).fill(password);
  await dialog.getByRole('button', { name: 'Sign in', exact: true }).click();
  return dialog;
}

/** A real JPEG of at least the 800x600 the listing wizard asks for. */
export async function photo(page: Page, name: string, hue: number) {
  const data = await page.evaluate((h) => {
    const c = document.createElement('canvas');
    c.width = 1000;
    c.height = 750;
    const x = c.getContext('2d')!;
    x.fillStyle = `hsl(${h} 60% 45%)`;
    x.fillRect(0, 0, 1000, 750);
    x.fillStyle = '#fff';
    x.fillRect(h, 100, 200, 300);
    return c.toDataURL('image/jpeg').split(',')[1]!;
  }, hue);
  return { name, mimeType: 'image/jpeg', buffer: Buffer.from(data, 'base64') };
}

/**
 * "Forgot password" in the sign-in window, from a signed-out browser: code, new password, then a fresh sign-in with it. `code`
 * returns the newest code captured for the identifier; `previous` is the one already used, so a stale read is not typed in.
 */
export async function recoverPassword(
  page: Page,
  channel: 'Phone' | 'Email',
  identifier: string,
  code: () => string | undefined,
  password: string,
) {
  await page.context().clearCookies();
  const previous = code();
  await page.goto('/en');
  const dialog = page.getByRole('dialog');
  await expect(async () => {
    await page.getByRole('button', { name: 'Log in' }).first().click();
    await expect(dialog).toBeVisible({ timeout: 1000 });
  }).toPass();
  await dialog.getByRole('button', { name: 'Forgot password?' }).click();
  await dialog.getByRole('button', { name: channel, exact: true }).click();
  await dialog.getByRole('textbox', { name: channel }).fill(identifier);
  await dialog.getByRole('button', { name: 'Send reset code' }).click();
  await expect.poll(() => code() !== previous).toBe(true);
  await dialog.getByRole('textbox', { name: 'Verification code 1 / 6' }).pressSequentially(code()!);
  const fields = dialog.locator('input[type="password"]');
  await expect(fields).toHaveCount(2);
  await fields.nth(0).fill(password);
  await fields.nth(1).fill(password);
  await fields.nth(1).press('Enter');
  await expect(dialog).toBeHidden();

  await page.context().clearCookies();
  await page.goto('/en');
  await expect(async () => {
    await page.getByRole('button', { name: 'Log in' }).first().click();
    await expect(dialog).toBeVisible({ timeout: 1000 });
  }).toPass();
  await dialog.locator('input').first().fill(identifier);
  await dialog.locator('input[type="password"]').fill(password);
  await dialog.locator('input[type="password"]').press('Enter');
  await expect(dialog).toBeHidden();
  await page.goto('/en/account');
  await expect(page).toHaveURL(/\/en\/account/);
}

/**
 * A throwaway local database, for the steps only staff can do in the browser (approve, request changes). Refuses anything that
 * is not on this machine, and port 5432 (the usual SSH tunnel to production).
 */
export const dbUrl = process.env.E2E_DB_URL ?? '';
export function db(statement: string) {
  const url = new URL(dbUrl);
  if (!['localhost', '127.0.0.1'].includes(url.hostname) || url.port === '' || url.port === '5432') {
    throw new Error('E2E_DB_URL must be a throwaway local database');
  }
  return execFileSync('psql', [dbUrl, '-v', 'ON_ERROR_STOP=1', '-qAtc', statement], { encoding: 'utf8' }).trim();
}

/** The newest message a local SMS or email gateway captured for `to` (`E2E_SMS_LOG`, `E2E_EMAIL_LOG`: one JSON object per line). */
export function captured(file: string, to: string) {
  return readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l))
    .filter((m) => JSON.stringify(m).includes(to)).at(-1);
}

/** Signs up by phone in the header's window, as any member does, and returns the new profile's id. Needs the throwaway database. */
export async function registerByPhone(page: Page, number: string, name: string, password: string) {
  const to = `+251${number.slice(1)}`;
  const smsCode = () => captured(process.env.E2E_SMS_LOG ?? '', to)?.message.match(/\d{6}/)?.[0];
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
  await passwords.nth(0).fill(password);
  await passwords.nth(1).fill(password);
  await dialog.getByRole('textbox', { name: 'Full name' }).fill(name);
  await passwords.nth(1).press('Enter');
  await expect(dialog).toBeHidden();
  return db(`select id from profiles where phone_number = '${to}'`);
}

/**
 * A staff member in a page of their own: an ordinary account, promoted in the throwaway database, which then signs in as staff do
 * (email and password, then the emailed code).
 */
export async function signInAsStaff(page: Page, role: 'admin' | 'finance', number: string, email: string, password: string) {
  const id = await registerByPhone(page, number, `E2E ${role}`, password);
  db(`update ba_user set email = '${email}', "emailVerified" = true where id::text = '${id}';
      update profiles set email = '${email}', role = '${role}' where id = '${id}'`);
  await page.context().clearCookies();

  await page.goto('/en/auth/login');
  await page.locator('input[name="email"]').fill(email);
  await page.locator('input[name="password"]').fill(password);
  await page.locator('button[type="submit"]').click();
  const otp = () => JSON.stringify(captured(process.env.E2E_EMAIL_LOG ?? '', email) ?? '').match(/\b\d{6}\b/)?.[0];
  await expect(page).toHaveURL(/verify-2fa/);
  await expect.poll(otp).toBeTruthy();
  await page.locator('input').first().pressSequentially(otp()!);
  await page.locator('button[type="submit"]').click({ timeout: 2000 }).catch(() => {});
  await expect(page).toHaveURL(/\/en\/admin/);
}
