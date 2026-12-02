/**
 * S4.1: the catalog, plans and bank-account views rendered to static HTML with realistic data. Not a pixel check: it proves each view
 * renders without throwing in the states that matter (an all-TBD catalog, a priced and a scheduled cell, Admin and Finance) and that
 * the facts an admin needs are in the markup, and the controls only for the role that may use them.
 */
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('next/navigation', () => ({ useRouter: () => ({ refresh: () => {}, push: () => {} }) }));
vi.mock('@Gezalink/api/modules/billing/actions', () => ({
  setPriceAction: async () => ({}),
  setProductActiveAction: async () => ({}),
  updatePlanAction: async () => ({}),
  createBankAccountAction: async () => ({}),
  updateBankAccountAction: async () => ({}),
}));

import type { BankAccount, CatalogAdmin, CatalogAdminProduct, Plan } from '@Gezalink/api/modules/billing';
import { BankAccountsView } from './BankAccountsView';
import { BillingPage, BillingUnavailable } from './BillingPage';
import { CatalogView } from './CatalogView';
import { PlansView } from './PlansView';

const html = (el: ReturnType<typeof createElement>) => renderToStaticMarkup(el);

const product = (over: Partial<CatalogAdminProduct>): CatalogAdminProduct => ({
  product_id: crypto.randomUUID(), code: 'x', kind: 'posting_fee', purpose: null, category: null, duration_days: null, pack_size: null, plan_id: null,
  plan_code: null, billing_period: null, name_en: 'X', name_am: 'X', sort_order: 0, is_active: false, current: null, scheduled: null, versions: [], ...over,
});
const version = (id: string, amount: string, from: string) => ({ price_id: id, amount, effective_from: from, created_by: null, created_at: from });

function catalog(): CatalogAdmin {
  const fee30 = version('v-fee-old', '1000.00', '2026-11-01T00:00:00Z');
  const fee30b = version('v-fee-now', '1150.00', '2026-12-01T00:00:00Z');
  const fee30c = version('v-fee-next', '1300.00', '2999-01-01T00:00:00Z');
  const products: CatalogAdminProduct[] = [];
  for (const [purpose, category] of [['rent', 'residential'], ['rent', 'commercial'], ['sale', 'residential'], ['sale', 'commercial'], ['sale', 'land']] as const)
    for (const d of [30, 60, 90])
      products.push(product({ code: `posting_fee_${purpose}_${category}_${d}d`, name_en: `Posting fee · ${purpose} · ${category} · ${d} days`, kind: 'posting_fee', purpose, category, duration_days: d }));
  for (const kind of ['boost_premium', 'boost_featured'] as const) for (const d of [7, 14, 30]) products.push(product({ code: `${kind}_${d}d`, name_en: `${kind} ${d}`, kind, duration_days: d }));
  for (const n of [1, 5, 10]) products.push(product({ code: `boost_refresh_pack_${n}`, name_en: `Refresh ${n}`, kind: 'boost_refresh', pack_size: n }));
  for (const plan of ['basic', 'pro', 'agency']) for (const b of ['monthly', 'yearly'] as const) products.push(product({ code: `subscription_${plan}_${b}`, name_en: `${plan} ${b}`, kind: 'subscription', plan_code: plan, billing_period: b }));
  products[0] = { ...products[0]!, is_active: true, current: fee30b, scheduled: fee30c, versions: [fee30c, fee30b, fee30] };
  return { currency: 'ETB', vat_rate: '0.1500', products };
}

describe('CatalogView', () => {
  it('shows the four sheets, TBD for an unpriced product, a price with its on-sale state, and a scheduled change', () => {
    const out = html(createElement(CatalogView, { catalog: catalog(), canEdit: true }));
    for (const title of ['Posting fees', 'Boosts', 'Refresh packs', 'Subscriptions', 'Price history']) expect(out).toContain(title);
    for (const label of ['Rent · Residential', 'Sale · Land', 'Premium', 'Featured', '1 refresh', '10 refreshes', 'Monthly', 'Yearly']) expect(out).toContain(label);
    expect(out).toContain('1,150');
    expect(out).toContain('1,300 from');
    expect(out).toContain('On sale');
    expect(out.replace(/<[^>]+>/g, '')).toContain('29 of 30 products have no price yet');
    expect((out.match(/>TBD</g) ?? []).length).toBeGreaterThanOrEqual(29);
  });

  it('says the prices include VAT and what the rate is, and that an old order keeps its price', () => {
    const out = html(createElement(CatalogView, { catalog: catalog(), canEdit: true }));
    expect(out).toContain('ETB and include VAT');
    expect(out).toContain('15%');
    expect(out).toContain('keep the price they were bought at');
  });

  it('lists every version in the history with its state, newest first', () => {
    const out = html(createElement(CatalogView, { catalog: catalog(), canEdit: true }));
    const history = out.slice(out.indexOf('Price history'));
    expect(history.indexOf('1,300')).toBeLessThan(history.indexOf('1,150'));
    expect(history.indexOf('1,150')).toBeLessThan(history.indexOf('1,000'));
    for (const state of ['in force', 'scheduled', 'replaced']) expect(history).toContain(state);
  });

  it('gives Admin the controls and Finance none: no edit button, a disabled switch, and the reason', () => {
    const admin = html(createElement(CatalogView, { catalog: catalog(), canEdit: true }));
    const finance = html(createElement(CatalogView, { catalog: catalog(), canEdit: false }));
    expect(admin).toContain('Set a new price for');
    expect(finance).not.toContain('Set a new price for');
    expect(finance).toContain('only an administrator can change it');
    expect(finance).toMatch(/role="switch"[^>]*disabled/);
    expect(finance).toContain('1,150');
  });

  it('an empty catalog renders (no products at all)', () => {
    const out = html(createElement(CatalogView, { catalog: { currency: 'ETB', vat_rate: '0.1500', products: [] }, canEdit: false }));
    expect(out).toContain('No price has been set yet');
  });
});

const plan = (over: Partial<Plan> = {}): Plan => ({
  id: crypto.randomUUID(), code: 'pro', name_en: 'Pro', name_am: 'ፕሮ', listing_quota: null, monthly_boost_credits: null, max_listing_duration_days: null,
  analytics: false, priority_support: false, badge: 'pro_member', allowed_account_types: ['individual', 'agency'], is_active: false, sort_order: 20,
  updated_at: '2026-12-02T00:00:00Z', ...over,
});

describe('PlansView', () => {
  it('shows a TBD plan as not for sale, with its badge in plain words that never say verified', () => {
    const out = html(createElement(PlansView, { plans: [plan(), plan({ code: 'basic', name_en: 'Basic', badge: null })], canEdit: true }));
    expect(out).toContain('Terms are TBD: not for sale yet');
    expect(out).toContain('Pro member badge while the plan is paid');
    expect(out).toContain('No status badge.');
    expect(out.toLowerCase()).not.toContain('verified');
    expect(out).toContain('Save plan');
  });

  it('shows a complete plan with its numbers and on sale', () => {
    const out = html(createElement(PlansView, {
      plans: [plan({ listing_quota: 15, monthly_boost_credits: { premium: 2, featured: 1, refresh: 5 }, max_listing_duration_days: 90, is_active: true })],
      canEdit: true,
    }));
    expect(out).toContain('value="15"');
    expect(out).toContain('value="90"');
    expect(out).toContain('On sale');
    expect(out).not.toContain('Terms are TBD');
  });

  it('lets Finance read it and nothing more', () => {
    const out = html(createElement(PlansView, { plans: [plan()], canEdit: false }));
    expect(out).not.toContain('Save plan');
    expect(out).toContain('only an administrator can change them');
    const inputs = out.match(/<input[^>]*>/g) ?? [];
    expect(inputs.length).toBeGreaterThan(5);
    for (const input of inputs) expect(input, input).toContain('disabled');
  });
});

const account = (over: Partial<BankAccount> = {}): BankAccount => ({
  id: crypto.randomUUID(), bank_name: 'Commercial Bank of Ethiopia', account_name: 'Gezalink PLC', account_number: '1000 1234 5678 9', kind: 'bank',
  is_active: true, sort_order: 10, created_at: '2026-12-01T00:00:00Z', updated_at: '2026-12-01T00:00:00Z', ...over,
});

describe('BankAccountsView', () => {
  it('lists accounts with their kind and state, and offers Admin an add form and Retire / Restore', () => {
    const out = html(createElement(BankAccountsView, {
      accounts: [account(), account({ bank_name: 'Telebirr', kind: 'wallet', account_number: '0911223344' }), account({ bank_name: 'Awash Bank', is_active: false, account_number: '0132 0044 5566' })],
      canEdit: true,
    }));
    for (const text of ['Commercial Bank of Ethiopia', 'Telebirr', 'Mobile wallet', 'Bank account', 'Shown at checkout', 'Retired', 'Add an account', 'Retire', 'Restore', 'Edit']) expect(out).toContain(text);
  });

  it('shows Finance the list with no form and no buttons', () => {
    const out = html(createElement(BankAccountsView, { accounts: [account()], canEdit: false }));
    expect(out).toContain('1000 1234 5678 9');
    for (const text of ['Add an account', 'Retire', 'Restore', '>Edit<']) expect(out).not.toContain(text);
    expect(out).toContain('only an administrator can change them');
  });

  it('says what happens with no account at all', () => {
    expect(html(createElement(BankAccountsView, { accounts: [], canEdit: true }))).toContain('A buyer cannot pay until one is added');
  });
});

describe('BillingPage and BillingUnavailable', () => {
  it('render a title and a refusal in plain words', () => {
    expect(html(createElement(BillingPage, { title: 'Catalog', subtitle: 'What can be sold.' }, 'body'))).toContain('Catalog');
    expect(html(createElement(BillingUnavailable, { what: 'The catalog', code: 'FORBIDDEN' }))).toContain('Your account cannot read this right now.');
    expect(html(createElement(BillingUnavailable, { what: 'The catalog', code: 'INTERNAL' }))).toContain('Try again in a moment.');
  });
});
