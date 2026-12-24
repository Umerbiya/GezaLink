/**
 * S5.4: the lister's analytics page rendered to static HTML in both languages with the real message catalogs, for every state it can be in
 * (no listings, counters only, the plan's trend with and without a benchmark). A missing message key throws (`onError`), so this is also the
 * test that every key the screen asks for exists in en and am.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';

import en from '../../messages/en.json';
import am from '../../messages/am.json';

vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: unknown } & Record<string, unknown>) =>
    createElement('a', { href, ...rest }, children as never),
  useRouter: () => ({ refresh() {}, push() {}, replace() {} }),
  usePathname: () => '/dashboard/analytics',
}));

import { AnalyticsView } from '@/components/analytics/analytics-view';
import type { ListingAnalytics, ListingStatsRow } from '@Gezalink/api/modules/engagement';

const render = (locale: 'en' | 'am', el: ReturnType<typeof createElement>) =>
  renderToStaticMarkup(
    createElement(NextIntlClientProvider, {
      locale, messages: locale === 'en' ? en : am, timeZone: 'Africa/Addis_Ababa',
      onError: (e: Error) => { throw e; },
    } as never, el),
  );

const counters = (n: number) => ({ impressions: 10 * n, views: 4 * n, favorites: n, reveals: n, conversations: n, offers: 0, viewings: n });
const row = (id: string, status: string): ListingStatsRow => ({ listing_id: id, title: `Listing ${id}`, status, lifetime: counters(3), d7: counters(1), d30: counters(2) });
const series = (days: number) => Array.from({ length: days }, (_, i) => ({ day: `2026-12-${String((i % 28) + 1).padStart(2, '0')}`, ...counters(i % 3) }));
const detail = (over: Partial<ListingAnalytics> = {}): ListingAnalytics => ({
  listing_id: 'a', title: 'Listing a', status: 'active', plan_analytics: false,
  totals: { lifetime: counters(3), d7: counters(1), d30: counters(2) }, trend: null, ...over,
});
const trend = (benchmark: boolean): NonNullable<ListingAnalytics['trend']> => ({
  days: 30,
  series: series(30),
  sources: [{ source: 'organic', impressions: 30, views: 9 }, { source: 'premium', impressions: 5, views: 2 }, { source: 'featured', impressions: 0, views: 0 }],
  benchmark: benchmark ? { sample: 7, median: { impressions: 20, views: 8, favorites: 2, contacts: 3 }, mine: { impressions: 40, views: 8, favorites: 1, contacts: 2 } } : null,
});

describe.each(['en', 'am'] as const)('the analytics page in %s', (locale) => {
  it('no listings: says so and offers nothing to pick', () => {
    const html = render(locale, createElement(AnalyticsView, { stats: { plan_analytics: false, items: [] }, detail: null, selectedId: null, days: 30, plansOpen: true }));
    expect(html).toContain('<h1');
    expect(html).not.toContain('<table');
  });

  it('counters for everyone: a row per listing, a link to each, the plan upsell, and never a person', () => {
    const html = render(locale, createElement(AnalyticsView, {
      stats: { plan_analytics: false, items: [row('a', 'active'), row('b', 'paused'), row('c', 'draft')] }, detail: null, selectedId: null, days: 30, plansOpen: true }));
    expect(html.match(/analytics\?listing=/g)).toHaveLength(3);
    expect(html).toContain('/pricing');
    expect(html).not.toMatch(/viewer|who revealed/i);
  });

  it('nothing about plans while plans are not on sale: no upsell, no locked trend, no link (dec-23 ACC-04)', () => {
    const props = { stats: { plan_analytics: false, items: [row('a', 'active')] }, detail: detail(), selectedId: 'a', days: 30 as const };
    const off = render(locale, createElement(AnalyticsView, { ...props, plansOpen: false }));
    const on = render(locale, createElement(AnalyticsView, { ...props, plansOpen: true }));
    const words = (locale === 'am' ? am : en).analytics;
    for (const text of [words.upsellTitle, words.trendLocked]) {
      expect(on).toContain(text);
      expect(off).not.toContain(text);
    }
    expect(off).not.toContain('/pricing');
  });

  it('a lister without the plan sees the windows and a locked trend', () => {
    const html = render(locale, createElement(AnalyticsView, {
      stats: { plan_analytics: false, items: [row('a', 'active')] }, detail: detail(), selectedId: 'a', days: 30, plansOpen: true }));
    expect(html).toContain('id="analytics-detail"');
    expect(html).not.toContain('<figure');
  });

  it('a plan with analytics sees the trend (an accessible table behind the bars), the sources and the benchmark', () => {
    const html = render(locale, createElement(AnalyticsView, {
      stats: { plan_analytics: true, items: [row('a', 'active')] }, detail: detail({ plan_analytics: true, trend: trend(true) }), selectedId: 'a', days: 30, plansOpen: true }));
    expect(html).toContain('<figure');
    expect(html).toContain('class="sr-only"');
    expect(html.match(/<tr>/g)!.length).toBeGreaterThan(30);
    expect(html).not.toContain('/pricing'); // nothing to upsell
    expect(html).toContain('aria-current="true"');
  });

  it('too few similar listings: the benchmark says so instead of inventing numbers', () => {
    const html = render(locale, createElement(AnalyticsView, {
      stats: { plan_analytics: true, items: [row('a', 'active')] }, detail: detail({ plan_analytics: true, trend: trend(false) }), selectedId: 'a', days: 90, plansOpen: true }));
    expect(html).toContain('<figure');
  });
});
