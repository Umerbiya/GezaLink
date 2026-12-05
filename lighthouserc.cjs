/**
 * Lighthouse CI config for the public marketplace (apps/portal, routes under (public)).
 *
 * Phase 0 of docs/UI/public_web/impelementation_plan.md made it a gate; Phase 5.10 made the budgets blocking; S6.3 widened it to the
 * v2 pages. The four budgets (LCP, CLS, accessibility, best practices) are "error": a run that misses one fails the job. Performance
 * and SEO scores stay "warn" (they move with the runner's CPU and are not part of the definition of done).
 *
 * Pages measured (each in English, and the listing page in Amharic too, because the Ethiopic script has its own font and line height):
 *   home · results · results with a filter · listing detail · pricing · agencies · help centre · a help topic · terms.
 * The listing-detail URL needs a real listing id and the filtered results page needs a real sub-city, so the workflow resolves them
 * from the seeded database (LHCI_LISTING_ID, LHCI_SUB_CITY_ID); without one the URL is simply left out.
 *
 * Budgets are per page group (`assertMatrix`): a content page has no photos, so its LCP budget is tighter than a listing's; the
 * home page and the results carry card images, so theirs is the shared one. Accessibility is held at 0.95 on every page, and
 * the audits that are the keyboard and screen-reader basics are asserted by name as errors so one cannot hide inside the score.
 *
 * Run by .github/workflows/lighthouse.yml, which starts the portal and then calls
 * `lhci autorun` twice (mobile = the default preset, desktop = --collect.settings.preset=desktop).
 */
const origin = process.env.LHCI_ORIGIN || 'http://localhost:3000';
const listingId = process.env.LHCI_LISTING_ID;
const subCityId = process.env.LHCI_SUB_CITY_ID;

const url = (path) => `${origin}${path}`;

const contentPages = ['/en/pricing', '/en/agencies', '/en/help', '/en/help/safety', '/en/company/terms'];

module.exports = {
  ci: {
    collect: {
      url: [
        url('/en'),
        url('/en/listings'),
        ...(subCityId ? [url(`/en/listings?purpose=rent&sub_city_id=${subCityId}`)] : []),
        ...(listingId ? [url(`/en/listings/${listingId}`), url(`/am/listings/${listingId}`)] : []),
        ...contentPages.map(url),
      ],
      numberOfRuns: 3,
    },
    assert: {
      // `assertMatrix` and `assertions` cannot be combined in one config, so both groups are matrix rows. A URL that matches
      // several rows is asserted against each, so the content pages meet the shared budgets AND their own tighter paint.
      assertMatrix: [
        {
          // Every page: the four budgets of the programme plus the audits behind the accessibility score that must never regress.
          matchingUrlPattern: '.*',
          assertions: {
            'largest-contentful-paint': ['error', { maxNumericValue: 2500 }],
            'cumulative-layout-shift': ['error', { maxNumericValue: 0.1 }],
            'categories:accessibility': ['error', { minScore: 0.95 }],
            'categories:best-practices': ['error', { minScore: 0.95 }],
            'categories:performance': ['warn', { minScore: 0.85 }],
            'categories:seo': ['warn', { minScore: 0.9 }],
            'color-contrast': 'error',
            label: 'error',
            'button-name': 'error',
            'link-name': 'error',
            'image-alt': 'error',
            'document-title': 'error',
            'html-has-lang': 'error',
            'meta-viewport': 'error',
            'heading-order': 'warn',
          },
        },
        {
          // Pages with no photo above the fold are held to a tighter paint: the budget is the page's, not the runner's slack.
          matchingUrlPattern: `^${origin.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/en/(pricing|agencies|help|help/[a-z]+|company/terms)$`,
          assertions: {
            'largest-contentful-paint': ['error', { maxNumericValue: 2000 }],
            'total-blocking-time': ['warn', { maxNumericValue: 200 }],
          },
        },
      ],
    },
    upload: {
      target: 'temporary-public-storage',
    },
  },
};
