#!/usr/bin/env node
/**
 * Accessibility + responsive audit for the public marketplace (Phase 5, tasks 5.6 / 5.7 / 5.8).
 *
 * For every  page x locale x theme x width  it records:
 *   - axe-core violations (WCAG 2.0/2.1/2.2 A + AA tags), reporting `serious` and `critical`
 *     as failures and `moderate`/`minor` as notes;
 *   - horizontal overflow: the page is wider than the viewport (the "no horizontal scroll at any
 *     width" check), with the first few elements that stick out;
 *   - with --pseudo, the same two checks after every text node is padded by 40 % (the plan's
 *     "+40 % padded en" pseudo-localisation), so truncation and wrapping problems show up in
 *     English without needing the Amharic strings.
 *
 * Exits 1 when any combination has a serious/critical violation or overflows.
 *
 * Playwright and axe are NOT dependencies of this repo. Run it from a scratch folder:
 *
 *   mkdir /tmp/pw && cd /tmp/pw && npm init -y >/dev/null
 *   PLAYWRIGHT_SKIP_BROWSER_DOWNLOAD=1 npm i playwright @axe-core/playwright
 *   cp <repo>/docs/UI/public_web/baseline/audit.mjs .
 *   BASE_URL=http://localhost:3000 PW_CHANNEL=chrome node audit.mjs --out audit-report.json
 *
 * `PW_CHANNEL=chrome` drives an installed Google Chrome (no ~200 MB Chromium download); unset it
 * to use Playwright's own Chromium after `npx playwright install chromium`.
 *
 * Options: --locales en,am  --themes light,dark  --widths 320,375,768,1024,1280,1536
 *          --pages home,listings,...  --listing <id>  --pseudo  --out <file>
 */
import { writeFile } from 'node:fs/promises';
import { parseArgs } from 'node:util';

const { values: args } = parseArgs({
  options: {
    out: { type: 'string', default: 'audit-report.json' },
    locales: { type: 'string', default: 'en,am' },
    themes: { type: 'string', default: 'light,dark' },
    widths: { type: 'string', default: '320,375,768,1024,1280,1536' },
    pages: { type: 'string' },
    listing: { type: 'string' },
    pseudo: { type: 'boolean', default: false },
  },
});

const BASE = (process.env.BASE_URL ?? 'http://localhost:3000').replace(/\/$/, '');
const list = (s) => s.split(',').map((x) => x.trim()).filter(Boolean);

const { chromium } = await import('playwright').catch(() => {
  console.error('playwright is not installed. See the header of this file for setup.');
  process.exit(2);
});
const { default: AxeBuilder } = await import('@axe-core/playwright').catch(() => {
  console.error('@axe-core/playwright is not installed. See the header of this file for setup.');
  process.exit(2);
});

const PAGES = [
  { key: 'home', path: '/' },
  { key: 'listings', path: '/listings' },
  { key: 'listings-filtered', path: '/listings?q=bole&purpose=rent&bedrooms=2' },
  { key: 'listings-empty', path: '/listings?q=zzzz-no-such-place-zzzz' },
  { key: 'listing-detail', path: '/listings/{id}' },
  { key: 'map', path: '/map' },
  { key: 'discounts', path: '/discounts' },
  { key: 'favorites', path: '/favorites' },
  { key: 'saved-searches', path: '/saved-searches' },
  { key: 'owner', path: '/owner' },
  { key: 'company-about', path: '/company/about' },
  { key: 'company-contact', path: '/company/contact' },
  { key: 'company-faq', path: '/company/faq' },
  { key: 'company-privacy', path: '/company/privacy' },
  { key: 'company-terms', path: '/company/terms' },
  { key: 'not-found', path: '/this-page-does-not-exist' },
];
const wanted = args.pages ? new Set(list(args.pages)) : null;
const pages = PAGES.filter((p) => !wanted || wanted.has(p.key));

const browser = await chromium.launch({ channel: process.env.PW_CHANNEL || undefined });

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

/** Pads every visible text node by 40 %: a cheap stand-in for a longer translation. */
function padText() {
  const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  const nodes = [];
  while (walker.nextNode()) nodes.push(walker.currentNode);
  for (const n of nodes) {
    const parent = n.parentElement;
    if (!parent || /^(SCRIPT|STYLE|NOSCRIPT)$/.test(parent.tagName)) continue;
    const text = n.nodeValue ?? '';
    const trimmed = text.trim();
    if (trimmed.length < 3) continue;
    n.nodeValue = text.replace(trimmed, `${trimmed} ${'·'.repeat(Math.ceil(trimmed.length * 0.4))}`);
  }
}

/** Elements whose right edge is past the viewport, i.e. what makes the page scroll sideways. */
function findOverflow() {
  const vw = document.documentElement.clientWidth;
  const out = [];
  for (const el of document.body.querySelectorAll('*')) {
    const r = el.getBoundingClientRect();
    if (r.width === 0 || r.height === 0 || r.right <= vw + 1) continue;
    // Anything inside a scroller that is meant to scroll sideways is fine.
    let p = el.parentElement;
    let scrolls = false;
    while (p && p !== document.body) {
      const ox = getComputedStyle(p).overflowX;
      if (ox === 'auto' || ox === 'scroll' || ox === 'hidden' || ox === 'clip') { scrolls = true; break; }
      p = p.parentElement;
    }
    if (scrolls) continue;
    out.push(`${el.tagName.toLowerCase()}${el.className && typeof el.className === 'string' ? '.' + el.className.trim().split(/\s+/).slice(0, 3).join('.') : ''} (+${Math.round(r.right - vw)}px)`);
    if (out.length >= 4) break;
  }
  return { overflows: document.documentElement.scrollWidth > vw + 1, culprits: out, scrollWidth: document.documentElement.scrollWidth, viewport: vw };
}

const listingId = await findListingId();
if (!listingId) console.warn('No listing found: the listing-detail page will be skipped.');

const report = { base: BASE, ranAt: new Date().toISOString(), pseudo: args.pseudo, results: [], errors: [] };
const locales = list(args.locales);
const themes = list(args.themes);
const widths = list(args.widths).map(Number);

for (const locale of locales) {
  for (const theme of themes) {
    for (const width of widths) {
      const ctx = await browser.newContext({
        viewport: { width, height: width >= 1024 ? 900 : 800 },
        colorScheme: theme,
        hasTouch: width < 768,
        reducedMotion: 'reduce',
      });
      await ctx.addInitScript((t) => {
        try { localStorage.setItem('theme', t); } catch {}
      }, theme);
      const page = await ctx.newPage();
      for (const p of pages) {
        if (p.path.includes('{id}') && !listingId) continue;
        const url = `${BASE}/${locale}${p.path.replace('{id}', listingId ?? '')}`.replace(/\/$/, '');
        try {
          const res = await page.goto(url, { waitUntil: 'networkidle', timeout: 60_000 });
          await page.addStyleTag({ content: '*{animation:none!important;transition:none!important}.reveal{opacity:1!important;transform:none!important}' });
          if (args.pseudo) await page.evaluate(padText);
          const axe = await new AxeBuilder({ page })
            .withTags(['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'])
            .analyze();
          const overflow = await page.evaluate(findOverflow);
          const violations = axe.violations.map((v) => ({
            id: v.id,
            impact: v.impact,
            help: v.help,
            nodes: v.nodes.length,
            sample: v.nodes.slice(0, 2).map((n) => n.target.join(' ')),
          }));
          report.results.push({
            page: p.key, locale, theme, width, url, status: res?.status(),
            blocking: violations.filter((v) => v.impact === 'serious' || v.impact === 'critical'),
            other: violations.filter((v) => v.impact !== 'serious' && v.impact !== 'critical'),
            overflow: overflow.overflows ? overflow : null,
          });
        } catch (err) {
          report.errors.push({ page: p.key, locale, theme, width, url, error: String(err).split('\n')[0] });
        }
      }
      await ctx.close();
    }
  }
}
await browser.close();

const bad = report.results.filter((r) => r.blocking.length || r.overflow);
await writeFile(args.out, JSON.stringify(report, null, 2));
console.log(`${report.results.length} combinations checked, ${bad.length} with a serious/critical violation or overflow, ${report.errors.length} errors -> ${args.out}`);
for (const r of bad.slice(0, 40)) {
  const tag = `${r.page} ${r.locale}/${r.theme}/${r.width}`;
  for (const v of r.blocking) console.log(`  A11Y ${tag}: ${v.id} (${v.impact}, ${v.nodes}) ${v.sample[0] ?? ''}`);
  if (r.overflow) console.log(`  OVERFLOW ${tag}: ${r.overflow.scrollWidth}px > ${r.overflow.viewport}px ${r.overflow.culprits.join(' | ')}`);
}
for (const e of report.errors.slice(0, 10)) console.log(`  ERROR ${e.url} (${e.width}px ${e.theme}): ${e.error}`);
if (bad.length || report.errors.length) process.exitCode = 1;
