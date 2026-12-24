/**
 * S4.6: the Pricing page and "My plan" rendered to static HTML in both languages with the real message catalogs, for every state a
 * plan can be in. A missing message key throws (`onError`), so this is also the test that every key the screens ask for exists in
 * en and am. No status badge may say "verified" (decision D17).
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
  usePathname: () => '/dashboard/plan',
}));
vi.mock('@Gezalink/api/modules/billing/actions', () => {
  const ok = async () => ({ data: {}, error: null });
  return {
    subscribeAction: ok, renewSubscriptionAction: ok, upgradeSubscriptionAction: ok, downgradeSubscriptionAction: ok, cancelSubscriptionAction: ok,
  };
});

import { PlanView } from '@/components/plan/plan-view';
import { PricingView } from '@/components/plan/pricing-view';
import type { MyPlan, PricingPlan, SubscriptionView } from '@Gezalink/api/modules/billing';

const render = (locale: 'en' | 'am', el: ReturnType<typeof createElement>) =>
  renderToStaticMarkup(
    createElement(NextIntlClientProvider, {
      locale, messages: locale === 'en' ? en : am, timeZone: 'Africa/Addis_Ababa',
      onError: (e: Error) => { throw e; },
    } as never, el),
  );

const plan = (code: 'basic' | 'pro' | 'agency', quota: number, monthly: string | null, yearly: string | null, over: Partial<PricingPlan> = {}): PricingPlan => ({
  id: `plan-${code}`, code, name_en: code === 'basic' ? 'Basic' : code === 'pro' ? 'Pro' : 'Agency', name_am: code === 'basic' ? 'መሠረታዊ' : code === 'pro' ? 'ፕሮ' : 'ኤጀንሲ',
  listing_quota: quota, monthly_boost_credits: { premium: quota > 10 ? 2 : 0, featured: 1, refresh: 3 }, max_listing_duration_days: 90,
  analytics: code !== 'basic', priority_support: code === 'agency', badge: code === 'basic' ? null : code === 'pro' ? 'pro_member' : 'agency_member',
  allowed_account_types: code === 'agency' ? ['agency'] : ['individual', 'agency'],
  prices: { monthly: monthly ? { product_id: `p-${code}-m`, amount: monthly } : null, yearly: yearly ? { product_id: `p-${code}-y`, amount: yearly } : null },
  ...over,
});

const PLANS = [plan('basic', 5, '300.00', '3000.00'), plan('pro', 25, '1000.00', '10000.00'), plan('agency', 100, '2500.00', null)];

describe.each(['en', 'am'] as const)('the pricing page (%s)', (locale) => {
  it('shows every plan with its price, its places and its credits', () => {
    const html = render(locale, createElement(PricingView, { plans: PLANS, signedIn: false, current: null }));
    for (const p of PLANS) expect(html).toContain(locale === 'am' ? p.name_am : p.name_en);
    expect(html).toContain('300');
    expect(html).toContain('1,000');
    expect(html).toContain('2,500');
    expect(html).toContain('href="/?signin=1&amp;redirect=/pricing"');
  });

  it('a plan with no price for a period cannot be chosen, and a visitor who is signed in gets a button', () => {
    const html = render(locale, createElement(PricingView, { plans: [plan('pro', 25, null, null)], signedIn: true, current: null }));
    expect(html).toContain('disabled');
    const ok = render(locale, createElement(PricingView, { plans: PLANS, signedIn: true, current: null }));
    expect(ok).not.toContain('signin=1');
  });

  it('marks the plan the visitor is on, and sends the others to My plan', () => {
    const html = render(locale, createElement(PricingView, { plans: PLANS, signedIn: true, current: { code: 'pro', listing_quota: 25 } }));
    expect(html.match(/href="\/dashboard\/plan"/g)).toHaveLength(3);
  });

  it('never calls a member badge "verified"', () => {
    const html = render(locale, createElement(PricingView, { plans: PLANS, signedIn: false, current: null }));
    expect(html.toLowerCase()).not.toContain('verified');
  });
});

const sub = (over: Partial<SubscriptionView> = {}): SubscriptionView => ({
  id: 's1', status: 'active',
  plan: { id: 'plan-pro', code: 'pro', name_en: 'Pro', name_am: 'ፕሮ', listing_quota: 25, monthly_boost_credits: { premium: 2, featured: 1, refresh: 3 }, badge: 'pro_member' },
  billing_period: 'monthly', current_period_start: '2026-12-01T00:00:00.000Z', current_period_end: '2027-01-01T00:00:00.000Z', grace_until: null,
  cancel_at_period_end: false, pending_plan: null, ended_at: null, end_reason: null, ...over,
});

const mine = (over: Partial<MyPlan> = {}): MyPlan => ({
  subscription: sub(),
  usage: {
    listings_used: 7, listing_quota: 25, slots_available: 18,
    credits: { premium: { count: 2, expires_at: '2027-01-01T00:00:00.000Z' }, featured: { count: 0, expires_at: null }, refresh: { count: 3, expires_at: '2027-01-01T00:00:00.000Z' } },
  },
  renewal_order: null, open_order: null,
  payments: [{ action: 'start', period_from: '2026-12-01T00:00:00.000Z', period_to: '2027-01-01T00:00:00.000Z', order_id: 'o1', reference: 'K7M4QX', status: 'confirmed', total: '1000.00', confirmed_at: '2026-12-01T10:00:00.000Z' }],
  ...over,
});

describe.each(['en', 'am'] as const)('my plan (%s)', (locale) => {
  const view = (data: MyPlan, feesCharged = false) => render(locale, createElement(PlanView, { plan: data, plans: PLANS, feesCharged }));

  it('an active plan: usage bars, credits, the renewal, the ways to change it and the payments', () => {
    const html = view(mine());
    expect(html).toContain('7');
    expect(html).toContain('25');
    expect(html).toContain('role="img"');
    expect(html).toContain('K7M4QX');
    expect(html).toContain('1,000');
  });

  it('offers an upgrade to the bigger plan with its price, and a switch to the smaller one', () => {
    const html = view(mine());
    expect(html).toContain('id="plan-change"');
    expect(html).toContain('2,500');
    expect(html).toContain(locale === 'en' ? 'Switch to Basic' : 'ወደ መሠረታዊ ይቀይሩ');
    expect(html).toContain(locale === 'en' ? 'Upgrade to Agency' : 'ወደ ኤጀንሲ ያሳድጉ');
  });

  it('a renewal order that waits is a button to pay it; without one the plan can open it', () => {
    const waiting = view(mine({ renewal_order: { id: 'o2', reference: 'ABCD23', status: 'awaiting_payment', total: '1000.00', expires_at: '2026-12-28T00:00:00.000Z', action: 'renew' } }));
    expect(waiting).toContain('href="/dashboard/orders/o2"');
    expect(waiting).toContain('ABCD23');
    expect(view(mine())).not.toContain('href="/dashboard/orders/o2"');
  });

  it('past due: says until when the listings stay live, offers no change of plan', () => {
    const html = view(mine({ subscription: sub({ status: 'past_due', grace_until: '2027-01-08T00:00:00.000Z' }) }));
    expect(html).toContain('role="status"');
    expect(html).not.toContain('id="plan-change"');
  });

  it('cancelling: says when it ends and offers to take it back', () => {
    const html = view(mine({ subscription: sub({ cancel_at_period_end: true }) }));
    expect(html).toContain(locale === 'en' ? 'Keep my plan renewing' : 'ዕቅዴ እንዲታደስ ይቀጥል');
  });

  it('a downgrade that waits is shown with its date and can be taken back', () => {
    const html = view(mine({ subscription: sub({ pending_plan: { id: 'plan-basic', code: 'basic', name_en: 'Basic', name_am: 'መሠረታዊ', listing_quota: 5, at: '2027-01-01T00:00:00.000Z' } }) }));
    expect(html).toContain(locale === 'en' ? 'Keep my plan' : 'ዕቅዴን አቆይ');
  });

  it('no plan, and a plan that ended: a way to the pricing page', () => {
    for (const data of [mine({ subscription: null, usage: null, payments: [] }), mine({ subscription: sub({ status: 'lapsed', ended_at: '2027-01-08T00:00:00.000Z' }), usage: null })]) {
      expect(view(data)).toContain('href="/pricing"');
    }
  });

  it('mentions the posting fee only when posting is charged (dec-23 4.3)', () => {
    const fee = (locale === 'en' ? en : am).plan.none.postingFee;
    const none = mine({ subscription: null, usage: null, payments: [] });
    expect(view(none)).not.toContain(fee);
    expect(view(none, true)).toContain(fee);
  });

  it('never calls a member badge "verified"', () => {
    expect(view(mine()).toLowerCase()).not.toContain('verified');
  });
});
