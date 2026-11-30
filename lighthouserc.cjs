/**
 * Lighthouse CI config for the public marketplace (apps/portal, routes under (public)).
 *
 * Phase 0 of docs/UI/public_web/impelementation_plan.md; Phase 5.10 made the budgets blocking.
 * The four budgets from the plan (LCP, CLS, accessibility, best practices) are "error": a run
 * that misses one fails the job. Performance and SEO scores stay "warn" (they move with the
 * runner's CPU and are not part of the programme's definition of done).
 *
 * The listing-detail URL needs a real listing id, so the workflow resolves one from the seeded
 * database and passes it in as LHCI_LISTING_ID. Without it that URL is simply left out.
 *
 * Run by .github/workflows/lighthouse.yml, which starts the portal and then calls
 * `lhci autorun` twice (mobile = the default preset, desktop = --collect.settings.preset=desktop).
 */
const origin = process.env.LHCI_ORIGIN || 'http://localhost:3000';
const listingId = process.env.LHCI_LISTING_ID;

module.exports = {
  ci: {
    collect: {
      url: [
        `${origin}/en`,
        `${origin}/en/listings`,
        ...(listingId ? [`${origin}/en/listings/${listingId}`] : []),
      ],
      numberOfRuns: 3,
    },
    assert: {
      assertions: {
        'largest-contentful-paint': ['error', { maxNumericValue: 2500 }],
        'cumulative-layout-shift': ['error', { maxNumericValue: 0.1 }],
        'categories:accessibility': ['error', { minScore: 0.95 }],
        'categories:best-practices': ['error', { minScore: 0.95 }],
        'categories:performance': ['warn', { minScore: 0.85 }],
        'categories:seo': ['warn', { minScore: 0.9 }],
      },
    },
    upload: {
      target: 'temporary-public-storage',
    },
  },
};
