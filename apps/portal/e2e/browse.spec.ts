import { cards, expect, listingLinks, test } from './fixtures';

test('home page: heading, navigation and listings', async ({ page }) => {
  await page.goto('/en');
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
  for (const name of ['Buy', 'Rent', 'Map']) {
    await expect(page.getByRole('banner').getByRole('link', { name, exact: true })).toBeVisible();
  }
  await page.getByRole('banner').getByRole('link', { name: 'Rent', exact: true }).click();
  await expect(page).toHaveURL(/\/en\/listings\?.*purpose=rent/);
});

test('rent search shows only monthly prices', async ({ page }) => {
  await page.goto('/en/listings?purpose=rent');
  await expect(cards(page).first()).toBeVisible();
  const prices = await page.locator('main').getByText(/ETB/).allInnerTexts();
  const cardPrices = prices.filter((p) => /^[\d.,]+[KM]? ETB/.test(p.trim()));
  expect(cardPrices.length).toBeGreaterThan(0);
  expect(cardPrices.filter((p) => !p.includes('/mo'))).toEqual([]);
});

test('price sort is ascending', async ({ page }) => {
  await page.goto('/en/listings?purpose=rent&sort=price_asc');
  await expect(cards(page).first()).toBeVisible();
  const prices = (await page.locator('main').getByText(/^[\d.,]+[KM]? ETB\/mo$/).allInnerTexts()).map((t) => {
    const [, n, unit] = t.match(/^([\d.,]+)([KM]?)/)!;
    return Number(n.replace(/,/g, '')) * (unit === 'M' ? 1e6 : unit === 'K' ? 1e3 : 1);
  });
  expect(prices.length).toBeGreaterThan(1);
  expect(prices).toEqual([...prices].sort((a, b) => a - b));
});

test('a search with no match offers to clear the filters', async ({ page }) => {
  await page.goto('/en/listings?q=zzqx-no-such-home');
  await expect(cards(page)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /clear/i }).or(page.getByRole('link', { name: /clear/i })).first()).toBeVisible();
});

test('filter sheet counts the homes it will show', async ({ page }) => {
  await page.goto('/en/listings');
  const dialog = page.getByRole('dialog');
  await expect(async () => {
    await page.getByRole('button', { name: /filters/i }).first().click();
    await expect(dialog).toBeVisible({ timeout: 1000 });
  }).toPass();
  await expect(dialog.getByRole('button', { name: /show \d+ home/i })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('a card opens its listing', async ({ page }) => {
  await page.goto('/en/listings');
  const link = listingLinks(page).first();
  const href = (await link.getAttribute('href'))!;
  await link.click();
  await expect(page).toHaveURL(new RegExp(`${href}$`));
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible();
});

test('gallery opens and closes with the keyboard', async ({ page }) => {
  await page.goto('/en/listings');
  await expect(listingLinks(page).first()).toBeVisible();
  const open = page.getByRole('button', { name: /show all photos/i });
  const hrefs = [...new Set(await listingLinks(page).evaluateAll((a) => a.map((x) => x.getAttribute('href')!)))];
  for (const href of hrefs.slice(0, 5)) {
    await page.goto(href);
    if (await open.count()) break;
  }
  test.skip(!(await open.count()), 'no listing with several photos among the first five');
  const dialog = page.getByRole('dialog');
  await expect(async () => {
    await open.click();
    await expect(dialog).toBeVisible({ timeout: 1000 });
  }).toPass();
  await page.keyboard.press('ArrowRight');
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('the map page shows a map and a result count', async ({ page }) => {
  await page.goto('/en/map');
  await expect(page.getByRole('region', { name: 'Map', exact: true })).toBeVisible();
  await expect(page.getByText(/\d+ results? in this area/i)).toBeVisible({ timeout: 30_000 });
});
