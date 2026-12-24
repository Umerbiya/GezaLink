/** dec-23 4.1: the orders list in both languages with the real catalogs; a missing key throws. */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { NextIntlClientProvider } from 'next-intl';
import { describe, expect, it, vi } from 'vitest';

import en from '../../messages/en.json';
import am from '../../messages/am.json';

vi.mock('@/i18n/navigation', () => ({
  Link: ({ href, children, ...rest }: { href: string; children: unknown } & Record<string, unknown>) =>
    createElement('a', { href, ...rest }, children as never),
}));

import { OrdersView } from '@/components/orders/orders-view';
import type { MyOrderRow } from '@Gezalink/api/modules/billing';

const render = (locale: 'en' | 'am', orders: MyOrderRow[]) =>
  renderToStaticMarkup(
    createElement(NextIntlClientProvider, {
      locale, messages: locale === 'en' ? en : am, timeZone: 'Africa/Addis_Ababa',
      onError: (e: Error) => { throw e; },
    } as never, createElement(OrdersView, { orders })),
  );

const row = (id: string, status: string, kind: string, over: Partial<MyOrderRow> = {}): MyOrderRow =>
  ({
    id, reference: id.toUpperCase(), status, total: '1150.00', created_at: '2026-12-07T10:00:00.000Z', expires_at: '2026-12-10T10:00:00.000Z',
    items: [{ product_kind: kind }], listing_title: null, plan_name_en: null, plan_name_am: null, invoice: null, ...over,
  }) as MyOrderRow;

describe.each(['en', 'am'] as const)('the orders list (%s)', (locale) => {
  it('every status and every kind of purchase renders, each row linking to its order', () => {
    const statuses = ['awaiting_payment', 'payment_submitted', 'confirmed', 'rejected', 'expired', 'cancelled', 'refunded'];
    const kinds = ['posting_fee', 'boost_premium', 'boost_featured', 'boost_refresh', 'subscription'];
    const html = render(locale, [
      ...statuses.map((s, i) => row(`s${i}`, s, 'posting_fee', { listing_title: 'Bole flat' })),
      ...kinds.map((k, i) => row(`k${i}`, 'confirmed', k, { plan_name_en: 'Pro', plan_name_am: 'ፕሮ' })),
    ]);
    for (let i = 0; i < statuses.length; i++) expect(html).toContain(`href="/dashboard/orders/s${i}"`);
    expect(html).toContain('Bole flat');
    expect(html).toContain('1,150');
  });

  it('links a confirmed order to its invoice, and only where there is one', () => {
    const html = render(locale, [row('a', 'confirmed', 'subscription', { invoice: { id: 'inv1', number: 'GZ-INV-2026-000001' } })]);
    expect(html).toContain('href="/dashboard/invoices#invoice-inv1"');
    expect(render(locale, [row('b', 'awaiting_payment', 'subscription')])).not.toContain('/dashboard/invoices');
  });

  it('says so when there is no order', () => {
    expect(render(locale, [])).not.toContain('<li');
  });
});
