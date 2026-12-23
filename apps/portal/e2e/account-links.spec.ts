import type { Page } from '@playwright/test';
import am from '../messages/am.json';
import en from '../messages/en.json';
import { account, expect, signIn, test } from './fixtures';

/**
 * dec-23 1.7: every page the account area links to opens, and none scrolls sideways. It follows what is on screen, so it holds with any
 * set of feature flags: a link to a page whose flag is off is the failure it looks for.
 */
const WIDTHS = [390, 768, 1366];
const CATALOGS = { en, am } as const;

/** Not in the sidebar or on the Overview, but one click away from them (My listings, the footer and the help pages). */
const ALSO = ['/become-agency', '/help/posting'];

async function hrefs(page: Page, selector: string) {
  return page.locator(selector).evaluateAll((links) => links.map((a) => a.getAttribute('href') ?? ''));
}

async function open(page: Page, locale: keyof typeof CATALOGS, path: string) {
  const at = `${path} at ${page.viewportSize()!.width}px`;
  console.log(at);
  const response = await page.goto(path);
  await expect.soft(page.locator('h1:visible, h2:visible, main input:visible').first(), `${at}: page content`).toBeVisible({ timeout: 20_000 });
  // Client parts that ask a Server Action after load (the plan links) get a moment to appear.
  await page.waitForTimeout(400);
  expect.soft(response?.status(), `${at}: status`).toBeLessThan(400);
  expect.soft(page.url(), `${at}: not signed out`).not.toContain('signin=1');
  // A streamed page can answer 200 and still render the not-found or the error screen.
  const { notFound, globalError } = CATALOGS[locale].errors;
  for (const title of [notFound, globalError]) {
    await expect.soft(page.getByRole('heading', { name: title, exact: true }), `${at}: "${title}"`).toHaveCount(0);
  }
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect.soft(overflow, `${at}: sideways scroll in px`).toBeLessThanOrEqual(0);
}

test.describe('account links', () => {
  test.skip(!account.id || !account.password, 'set E2E_USER and E2E_PASSWORD (a dedicated test account)');

  for (const locale of ['en', 'am'] as const) {
    test(`every sidebar link and Overview card opens and fits (${locale})`, async ({ page }) => {
      test.setTimeout(600_000);
      await page.goto('/en');
      await expect(await signIn(page)).toBeHidden();

      for (const width of WIDTHS) {
        await page.setViewportSize({ width, height: 900 });
        await open(page, locale, `/${locale}/account`);
        const nav = await hrefs(page, `nav[aria-label="${CATALOGS[locale].account.accountLabel}"] a`);
        const cards = await hrefs(page, '[data-testid="overview-cards"] a');
        expect(nav.length, 'sidebar links found').toBeGreaterThan(5);
        expect(cards.length, 'Overview cards found').toBeGreaterThan(2);

        const paths = new Set([...nav, ...cards, ...ALSO.map((p) => `/${locale}${p}`)]);
        const pricing = new Set<string>();
        for (const path of paths) {
          await open(page, locale, path);
          for (const link of await hrefs(page, 'a[href$="/pricing"]')) pricing.add(link);
        }
        for (const path of pricing) await open(page, locale, path);
        test.info().annotations.push({ type: `${width}px`, description: `${paths.size} pages, pricing linked: ${pricing.size > 0}` });
      }
    });
  }
});
