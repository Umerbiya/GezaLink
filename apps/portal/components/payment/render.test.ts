/**
 * S4.4: the payment page rendered to static HTML in both languages with the real message catalogs, for every state an order can be
 * in. A missing message key throws (`onError`), so this is also the test that every key the page asks for exists in en and am.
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
  usePathname: () => '/dashboard/orders/x',
}));
vi.mock('@Gezalink/api/modules/billing/actions', () => {
  const ok = async () => ({ data: {}, error: null });
  return { cancelOrderAction: ok, uploadReceiptAction: ok, getPaymentInstructionsAction: ok };
});
vi.mock('@Gezalink/api/modules/listings/actions', () => ({ cancelSubmissionAction: async () => ({ data: {}, error: null }) }));

import { PaymentView, type PaymentData } from '@/components/payment/payment-view';

const render = (locale: 'en' | 'am', el: ReturnType<typeof createElement>) =>
  renderToStaticMarkup(
    createElement(NextIntlClientProvider, {
      locale, messages: locale === 'en' ? en : am, timeZone: 'Africa/Addis_Ababa',
      onError: (e: Error) => { throw e; },
    } as never, el),
  );

const data = (status: string, over: Partial<PaymentData['order']> = {}, rest: Partial<PaymentData> = {}): PaymentData => ({
  order: {
    id: '8f6c2f5e-5d0d-4d58-9a61-0a4c8d5b7c11', reference: 'K7M4QX', status, subtotal: '1000.00', vat_amount: '150.00', total: '1150.00',
    currency: 'ETB', provider: 'manual_bank', expires_at: '2026-12-10T10:00:00.000Z', confirmed_at: null, rejected_at: null,
    rejection_reason: null, cancelled_at: null, refunded_at: null, created_at: '2026-12-07T10:00:00.000Z', items: [], ...over,
  } as PaymentData['order'],
  reference: 'K7M4QX',
  accounts: [
    { id: 'a1', bank_name: 'Commercial Bank of Ethiopia', account_name: 'Gezalink PLC', account_number: '1000123456789', kind: 'bank' },
    { id: 'a2', bank_name: 'Telebirr', account_name: 'Gezalink PLC', account_number: '0911000000', kind: 'wallet' },
  ],
  listing: { id: 'l1', title: 'Two bedroom apartment in Bole', status: 'pending_payment' },
  receipt_uploaded: false,
  ...rest,
});

describe.each(['en', 'am'] as const)('the payment page (%s)', (locale) => {
  it.each(['awaiting_payment', 'payment_submitted', 'confirmed', 'rejected', 'expired', 'cancelled', 'refunded'])('renders an order that is %s', (status) => {
    const html = render(locale, createElement(PaymentView, { plansOpen: true, data: data(status, status === 'rejected' ? { rejection_reason: 'unreadable_receipt' } : {}) }));
    expect(html).toContain('K7M4QX');
    expect(html).toContain('1,150');
  });

  it('shows the accounts and the receipt form only while the order can still take a receipt', () => {
    const open = render(locale, createElement(PaymentView, { plansOpen: true, data: data('awaiting_payment') }));
    expect(open).toContain('1000123456789');
    expect(open).toContain('type="file"');
    expect(open).toContain('name="payer_name"');
    for (const status of ['confirmed', 'expired', 'cancelled', 'refunded']) {
      const closed = render(locale, createElement(PaymentView, { plansOpen: true, data: data(status) }));
      expect(closed).not.toContain('1000123456789');
      expect(closed).not.toContain('type="file"');
    }
  });

  it('offers to replace a receipt that is already with us, and offers no cancel while Finance checks it', () => {
    const html = render(locale, createElement(PaymentView, { plansOpen: true, data: data('payment_submitted', {}, { receipt_uploaded: true }) }));
    expect(html).toContain('type="file"');
    expect(html).not.toContain(locale === 'en' ? 'Cancel this order' : 'ይህን ትዕዛዝ ሰርዝ');
  });

  it('puts the reference in large type, copyable', () => {
    const html = render(locale, createElement(PaymentView, { plansOpen: true, data: data('awaiting_payment') }));
    expect(html).toMatch(/text-4xl[^>]*>K7M4QX</);
  });
});

describe.each(['en', 'am'] as const)('the order page words what is bought (dec-23 4.3) (%s)', (locale) => {
  const of = (kind: string, status = 'awaiting_payment', plansOpen = true) =>
    render(
      locale,
      createElement(PaymentView, {
        plansOpen,
        data: data(status, { items: [{ product_kind: kind }] as never }, kind === 'subscription' ? { listing: null } : {}),
      }),
    );
  const words = (locale === 'en' ? en : am).payment;

  it('heads the page by what is bought', () => {
    expect(of('posting_fee')).toContain(`>${words.heading.posting}</h1>`);
    expect(of('boost_premium')).toContain(`>${words.heading.boost}</h1>`);
    expect(of('subscription')).toContain(`>${words.heading.plan}</h1>`);
  });

  it('calls only a posting fee a posting fee', () => {
    const posting = words.forListing.replace('{title}', 'Two bedroom apartment in Bole');
    expect(of('posting_fee')).toContain(posting);
    expect(of('boost_featured')).not.toContain(posting);
    expect(of('boost_featured')).toContain(words.forBoost.replace('{title}', 'Two bedroom apartment in Bole'));
  });

  it('goes back to My plan from a plan order, or to the orders while plans are closed', () => {
    expect(of('subscription')).toContain('href="/dashboard/plan"');
    expect(of('subscription', 'awaiting_payment', false)).not.toContain('href="/dashboard/plan"');
    expect(of('subscription', 'awaiting_payment', false)).toContain('href="/dashboard/orders"');
    expect(of('boost_premium')).toContain('href="/dashboard"');
  });

  it('does not tell the buyer of a boost or a plan that a listing is in review or waiting', () => {
    // an expired or cancelled boost order does send the buyer back to their listings, so those two keep the posting words
    for (const status of ['confirmed', 'rejected'] as const) expect(of('boost_premium', status)).not.toContain(words.status[status].body);
    for (const status of ['confirmed', 'rejected', 'expired', 'cancelled'] as const) {
      expect(of('subscription', status)).not.toContain(words.status[status].body);
    }
  });
});
