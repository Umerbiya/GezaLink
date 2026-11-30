#!/usr/bin/env node
/**
 * Visual-baseline capture for the public marketplace (Phase 0, task 0.1).
 *
 * Captures the verification matrix from impelementation_plan.md §0.3:
 *   pages x locale (en, am) x theme (light, dark) x width (320, 375, 768, 1024, 1280, 1536).
 * Every phase ends by re-running this with a different --out and diffing the two folders.
 *
 * Playwright is NOT a dependency of this repo (adding it is a product decision). Run it with:
 *
 *   cd docs/UI/public_web/baseline
 *   npm init -y >/dev/null && npm i --no-save playwright && npx playwright install chromium
 *   BASE_URL=http://localhost:3000 node capture.mjs --out shots/before
 *
 * Options (all optional):
 *   --out <dir>          output folder (default shots/baseline)
 *   --locales en,am      --themes light,dark      --widths 375,1280
 *   --pages home,listings   only pages whose key is listed (see PAGES below)
 *   --listing <id>       listing id for the detail page (default: first card on /listings)
 *
 * Needs the portal running against a database that has active, public listings. A database with
 * none still captures the empty states, but those are not a useful baseline for Phase 3 and 4.
 */
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';

const { values: args } = parseArgs({
  options: {
    out: { type: 'string', default: 'shots/baseline' },
    locales: { type: 'string', default: 'en,am' },
    themes: { type: 'string', default: 'light,dark' },
    widths: { type: 'string', default: '320,375,768,1024,1280,1536' },
    pages: { type: 'string' },
    listing: { type: 'string' },
  },
});

const BASE = (process.env.BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const list = (s) => s.split(',').map((x) => x.trim()).filter(Boolean);
const locales = list(args.locales);
const themes = list(args.themes);
const widths = list(args.widths).map(Number);

const { chromium } = await import('playwright').catch(() => {
  console.error('playwright is not installed. See the header of this file for setup.');
  process.exit(2);
});

// `{id}` is filled in from --listing or by reading the first card on /listings.
const PAGES = [
  { key: 'home', path: '/' },
  { key: 'listings', path: '/listings' },
  { key: 'listings-filtered', path: '/listings?q=bole&purpose=rent&bedrooms=2' },
  { key: 'listings-empty', path: '/listings?q=zzzz-no-such-place-zzzz' },
  { key: 'listing-detail', path: '/listings/{id}' },
  { key: 'map', path: '/map' },
  { key: 'discounts', path: '/discounts' },
  { key: 'favorites', path: '/favorites' },
  { key: 'owner', path: '/owner' },
  { key: 'company-about', path: '/company/about' },
  { key: 'company-contact', path: '/company/contact' },
  { key: 'company-faq', path: '/company/faq' },
  { key: 'not-found', path: '/this-page-does-not-exist' },
];
const wanted = args.pages ? new Set(list(args.pages)) : null;
const pages = PAGES.filter((p) => !wanted || wanted.has(p.key));

const browser = await chromium.launch();
const manifest = { base: BASE, capturedAt: new Date().toISOString(), shots: [], failures: [] };

async function findListingId() {
  if (args.listing) return args.listing;
  const ctx = await browser.newContext();
  const page = await ctx.newPage();
  try {
    await page.goto(`${BASE}/en/listings`, { waitUntil: 'networkidle' });
    const href = await page
      .locator('a[href*="/listings/"]')
      .evaluateAll((as) => as.map((a) => a.getAttribute('href')).find((h) => /\/listings\/[^/?#]+$/.test(h ?? '')));
    return href ? href.split('/').pop() : null;
  } catch {
    return null;
  } finally {
    await ctx.close();
  }
}

const listingId = await findListingId();
if (!listingId) console.warn('No listing found: the listing-detail page will be skipped.');

for (const locale of locales) {
  for (const theme of themes) {
    for (const width of widths) {
      // One context per (theme, width): next-themes reads localStorage 'theme' before first paint.
      const ctx = await browser.newContext({
        viewport: { width, height: width >= 1024 ? 900 : 800 },
        deviceScaleFactor: 1,
        colorScheme: theme,
        hasTouch: width < 768,
      });
      await ctx.addInitScript((t) => {
        try { localStorage.setItem('theme', t); } catch {}
      }, theme);
      const page = await ctx.newPage();

      for (const p of pages) {
        if (p.path.includes('{id}') && !listingId) continue;
        const url = `${BASE}/${locale}${p.path.replace('{id}', listingId ?? '')}`.replace(/\/$/, '');
        const name = `${p.key}__${locale}__${theme}__${width}.png`;
        try {
          await page.goto(url, { waitUntil: 'networkidle', timeout: 45_000 });
          await page.emulateMedia({ reducedMotion: 'reduce' });
          await page.addStyleTag({ content: '*{animation:none!important;transition:none!important}' });
          // `.reveal` content starts at opacity 0 until scrolled into view (audit C-27): force it
          // visible so the shot shows layout, not the animation state.
          await page.addStyleTag({ content: '.reveal{opacity:1!important;transform:none!important}' });
          const dir = join(args.out, p.key);
          await mkdir(dir, { recursive: true });
          await page.screenshot({ path: join(dir, name), fullPage: true });
          manifest.shots.push({ page: p.key, locale, theme, width, url, file: join(p.key, name) });
        } catch (err) {
          manifest.failures.push({ page: p.key, locale, theme, width, url, error: String(err).split('\n')[0] });
        }
      }
      await ctx.close();
    }
  }
}

await browser.close();
await mkdir(args.out, { recursive: true });
await writeFile(join(args.out, 'manifest.json'), JSON.stringify(manifest, null, 2));
console.log(`captured ${manifest.shots.length} screenshots, ${manifest.failures.length} failures -> ${args.out}`);
if (manifest.failures.length) {
  for (const f of manifest.failures.slice(0, 10)) console.log(`  FAIL ${f.url} (${f.width}px ${f.theme}): ${f.error}`);
  process.exitCode = 1;
}
