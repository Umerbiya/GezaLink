import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { ACCOUNT_NUMBER_PATTERN, toMinor, type CatalogAdminProduct, type Plan } from '@Gezalink/api/modules/billing';

import { EMPTY_ACCOUNT, accountDraft, accountFromDraft, nextSortOrder } from './bank-accounts';
import { BILLING_ERRORS, billingErrorText, buildMatrix, catalogSummary, isAmountInput, percentText, priceText, versionState } from './billing';
import { planDraft, planPatchFromDraft, planTermsComplete } from './plans';

const MODULE = join(__dirname, '..', '..', '..', 'packages', 'api', 'src', 'modules', 'billing');

/** Every bare code the billing module raises: `new DomainError('<code>')` in its sources, and the codes its migration RAISEs. */
function raisedCodes(): Set<string> {
  const out = new Set<string>();
  for (const f of readdirSync(MODULE).filter((n) => n.endsWith('.ts'))) {
    for (const m of readFileSync(join(MODULE, f), 'utf8').matchAll(/new DomainError\('([a-z][a-z0-9_]*)'/g)) out.add(m[1]!);
  }
  const migration = readFileSync(join(__dirname, '..', '..', '..', 'packages', 'database', 'prisma', 'migrations', '20261202140000_v2_catalog_plans', 'migration.sql'), 'utf8');
  for (const m of migration.matchAll(/RAISE EXCEPTION '([a-z][a-z0-9_]*)'/g)) out.add(m[1]!);
  // S4.3: the one door an admin screen calls directly is the grant (the others are the lister's, on the listing screens)
  const ent = readFileSync(join(__dirname, '..', '..', '..', 'packages', 'database', 'prisma', 'migrations', '20261203100000_v2_entitlements', 'migration.sql'), 'utf8');
  const grantDoor = ent.slice(ent.indexOf('CREATE OR REPLACE FUNCTION public._grant_entitlement('), ent.indexOf('-- consume a listing slot'));
  for (const m of grantDoor.matchAll(/RAISE EXCEPTION '([a-z][a-z0-9_]*)'/g)) out.add(m[1]!);
  return out;
}

const product = (over: Partial<CatalogAdminProduct>): CatalogAdminProduct => ({
  product_id: crypto.randomUUID(), code: 'x', kind: 'posting_fee', purpose: null, category: null, duration_days: null, pack_size: null, plan_id: null,
  plan_code: null, billing_period: null, name_en: 'X', name_am: 'X', sort_order: 0, is_active: false, current: null, scheduled: null, versions: [], ...over,
});

/** The seed's shape: 15 posting fees, 3 + 3 boosts, 3 refresh packs, 6 subscriptions. */
function seedShaped(): CatalogAdminProduct[] {
  const out: CatalogAdminProduct[] = [];
  for (const [purpose, category] of [['rent', 'residential'], ['rent', 'commercial'], ['sale', 'residential'], ['sale', 'commercial'], ['sale', 'land']] as const)
    for (const d of [30, 60, 90]) out.push(product({ code: `posting_fee_${purpose}_${category}_${d}d`, kind: 'posting_fee', purpose, category, duration_days: d }));
  for (const kind of ['boost_premium', 'boost_featured'] as const) for (const d of [7, 14, 30]) out.push(product({ code: `${kind}_${d}d`, kind, duration_days: d }));
  for (const n of [1, 5, 10]) out.push(product({ code: `boost_refresh_pack_${n}`, kind: 'boost_refresh', pack_size: n }));
  for (const plan of ['basic', 'pro', 'agency']) for (const b of ['monthly', 'yearly'] as const) out.push(product({ code: `subscription_${plan}_${b}`, kind: 'subscription', plan_code: plan, plan_id: plan, billing_period: b }));
  return out;
}

describe('buildMatrix', () => {
  it('lays the seed out as the spec price sheet: five posting rows by 30/60/90, two boost rows by 7/14/30, refresh packs, three plans by period', () => {
    const sections = buildMatrix(seedShaped());
    expect(sections.map((s) => s.key)).toEqual(['posting_fee', 'boost', 'refresh', 'subscription']);
    const [fees, boosts, refresh, subs] = sections;
    expect(fees!.columns.map((c) => c.label)).toEqual(['30 days', '60 days', '90 days']);
    expect(fees!.rows.map((r) => r.label)).toEqual(['Rent · Residential', 'Rent · Commercial', 'Sale · Residential', 'Sale · Commercial', 'Sale · Land']);
    expect(boosts!.columns.map((c) => c.label)).toEqual(['7 days', '14 days', '30 days']);
    expect(boosts!.rows.map((r) => r.label)).toEqual(['Premium', 'Featured']);
    expect(refresh!.columns.map((c) => c.label)).toEqual(['1 refresh', '5 refreshes', '10 refreshes']);
    expect(subs!.columns.map((c) => c.label)).toEqual(['Monthly', 'Yearly']);
    expect(subs!.rows.map((r) => r.label)).toEqual(['Basic', 'Pro', 'Agency']);
  });

  it('places every product exactly once, in the cell its dimensions name', () => {
    const products = seedShaped();
    const placed = buildMatrix(products).flatMap((s) => s.rows.flatMap((r) => r.cells));
    expect(placed.every((c) => c !== null)).toBe(true);
    expect(placed.map((c) => c!.code).sort()).toEqual(products.map((p) => p.code).sort());
    const land90 = buildMatrix(products)[0]!.rows.find((r) => r.key === 'sale:land')!;
    expect(land90.cells[2]!.code).toBe('posting_fee_sale_land_90d');
  });

  it('takes its columns from the products: a 45-day fee is a fourth column, and a missing variant is an empty cell', () => {
    const products = seedShaped().filter((p) => p.code !== 'posting_fee_rent_commercial_60d');
    products.push(product({ code: 'posting_fee_rent_residential_45d', kind: 'posting_fee', purpose: 'rent', category: 'residential', duration_days: 45 }));
    const fees = buildMatrix(products)[0]!;
    expect(fees.columns.map((c) => c.label)).toEqual(['30 days', '45 days', '60 days', '90 days']);
    expect(fees.rows.find((r) => r.key === 'rent:commercial')!.cells.map((c) => c?.code ?? null)).toEqual([
      'posting_fee_rent_commercial_30d', null, null, 'posting_fee_rent_commercial_90d',
    ]);
  });

  it('shows nothing for an empty catalog', () => {
    expect(buildMatrix([])).toEqual([]);
  });
});

describe('catalogSummary and versionState', () => {
  const version = (id: string, from: string, amount = '100.00') => ({ price_id: id, amount, effective_from: from, created_by: null, created_at: from });

  it('counts the products with no price (TBD) and the ones on sale', () => {
    const products = seedShaped();
    expect(catalogSummary(products)).toEqual({ total: 30, unpriced: 30, onSale: 0 });
    products[0] = { ...products[0]!, current: version('a', '2026-01-01T00:00:00Z'), is_active: true };
    products[1] = { ...products[1]!, scheduled: version('b', '2999-01-01T00:00:00Z') };
    expect(catalogSummary(products)).toEqual({ total: 30, unpriced: 28, onSale: 1 });
  });

  it('names a version in force, scheduled or replaced', () => {
    const now = version('now', '2026-01-02T00:00:00Z');
    const old = version('old', '2026-01-01T00:00:00Z');
    const next = version('next', '2999-01-01T00:00:00Z');
    const p = product({ current: now, scheduled: next, versions: [next, now, old] });
    expect(versionState(p, 'now')).toBe('in force');
    expect(versionState(p, 'next')).toBe('scheduled');
    expect(versionState(p, 'old')).toBe('replaced');
  });
});

describe('amounts', () => {
  it('a price field accepts exactly what the service does', () => {
    const cases = ['0', '0.00', '5', '5.5', '1250.50', ' 1250 ', '99999999.99', '', ' ', '-1', '1.234', '1,250', '1e3', '.5', '5.', 'abc', '１２', '99999999999999.00'];
    for (const text of cases) {
      let service = true;
      try {
        toMinor(text);
      } catch {
        service = false;
      }
      expect(isAmountInput(text), JSON.stringify(text)).toBe(service);
    }
  });

  it('prints prices and the VAT rate for people', () => {
    expect(priceText(null)).toBe('TBD');
    expect(priceText('1150.00')).toBe('1,150');
    expect(priceText('1150.50')).toBe('1,150.50');
    expect(priceText('0.00')).toBe('0');
    expect(priceText('1234567.80')).toBe('1,234,567.80');
    expect(percentText('0.1500')).toBe('15%');
    expect(percentText('0.0725')).toBe('7.25%');
    expect(percentText('0.0000')).toBe('0%');
    expect(percentText('1.0000')).toBe('100%');
  });
});

describe('the words for a refusal', () => {
  /**
   * Raised by the module but never by one of these three screens: the buyer's quote (its words belong to the checkout, S4.4, and to
   * the mobile copy map), a malformed VAT rate in the settings, `_cfg`'s guard against a mistyped key, and the boost door's guard
   * against a kind that is not a boost.
   */
  const NOT_ADMIN_SCREENS = ['empty_quote', 'too_many_items', 'invalid_vat_rate', 'unknown_setting', 'invalid_input', 'not_found', 'listing_not_boostable',
    // the subscriber's own screens (S4.6): their sentences are in `pricing.errors` and `plan.errors`, pinned by `plan.test.ts`
    'subscription_order_open', 'subscription_not_found', 'subscription_not_upgradable',
    // a purchase refused while its release flag is off (dec-8 M6): staff cannot buy, so no admin screen meets it; the buyer screens have copy
    'feature_disabled'];

  it('has copy for every code an admin screen can meet, so an admin never reads a bare snake_case word', () => {
    const missing = [...raisedCodes()].filter((c) => !(c in BILLING_ERRORS) && !NOT_ADMIN_SCREENS.includes(c));
    expect(missing).toEqual([]);
  });

  it('has no copy for a code nothing raises, and the exemption list does not go stale either', () => {
    const raised = raisedCodes();
    // two codes come from the matrix, not from the module
    const stale = Object.keys(BILLING_ERRORS).filter((c) => !raised.has(c) && c !== 'forbidden' && c !== 'account_suspended');
    expect(stale).toEqual([]);
    expect(NOT_ADMIN_SCREENS.filter((c) => !raised.has(c))).toEqual([]);
  });

  it('turns an action error into a sentence, whatever shape it has', () => {
    expect(billingErrorText({ code: 'CONFLICT', message: 'price_not_set' })).toBe(BILLING_ERRORS.price_not_set);
    expect(billingErrorText('plan_incomplete')).toBe(BILLING_ERRORS.plan_incomplete);
    expect(billingErrorText({ code: 'VALIDATION_ERROR', message: 'Enter a valid number.' })).toBe('Enter a valid number.');
    expect(billingErrorText({ code: 'INTERNAL', message: 'some_unknown_code' })).toBe('Something went wrong. Try again.');
    expect(billingErrorText(undefined)).toBe('Something went wrong. Try again.');
  });
});

describe('the plan form', () => {
  const plan = (over: Partial<Plan> = {}): Plan => ({
    id: 'p1', code: 'pro', name_en: 'Pro', name_am: 'ፕሮ', listing_quota: null, monthly_boost_credits: null, max_listing_duration_days: null, analytics: false,
    priority_support: false, badge: 'pro_member', allowed_account_types: ['individual', 'agency'], is_active: false, sort_order: 20, updated_at: '2026-12-02T00:00:00Z', ...over,
  });
  const full = { listing_quota: 15, monthly_boost_credits: { premium: 2, featured: 1, refresh: 5 }, max_listing_duration_days: 90 };

  it('shows a TBD term as an empty field and a set one as its number', () => {
    expect(planDraft(plan())).toMatchObject({ listing_quota: '', max_listing_duration_days: '', premium: '', featured: '', refresh: '', sort_order: '20' });
    expect(planDraft(plan(full))).toMatchObject({ listing_quota: '15', max_listing_duration_days: '90', premium: '2', featured: '1', refresh: '5' });
  });

  it('is complete only when every term is filled in (the rule of the database CHECK)', () => {
    expect(planTermsComplete(planDraft(plan()))).toBe(false);
    expect(planTermsComplete(planDraft(plan(full)))).toBe(true);
    expect(planTermsComplete({ ...planDraft(plan(full)), refresh: '' })).toBe(false);
    expect(planTermsComplete({ ...planDraft(plan(full)), max_listing_duration_days: ' ' })).toBe(false);
  });

  it('sends what was typed; an empty field is null (TBD) and all three credits empty is null', () => {
    const empty = planPatchFromDraft(planDraft(plan()));
    expect(empty).toMatchObject({ patch: { listing_quota: null, max_listing_duration_days: null, monthly_boost_credits: null, is_active: false } });
    const filled = planPatchFromDraft(planDraft(plan(full)));
    expect(filled).toMatchObject({ patch: { listing_quota: 15, max_listing_duration_days: 90, monthly_boost_credits: { premium: 2, featured: 1, refresh: 5 } } });
  });

  it('refuses a malformed form with the code the service would use', () => {
    const base = planDraft(plan(full));
    const cases: Array<[Partial<typeof base>, string]> = [
      [{ listing_quota: '-1' }, 'invalid_listing_quota'],
      [{ listing_quota: '1.5' }, 'invalid_listing_quota'],
      [{ listing_quota: '100001' }, 'invalid_listing_quota'],
      [{ max_listing_duration_days: '0' }, 'invalid_listing_duration'],
      [{ max_listing_duration_days: '400' }, 'invalid_listing_duration'],
      [{ premium: 'x' }, 'invalid_boost_credits'],
      [{ featured: '' }, 'invalid_boost_credits'], // two of three is neither TBD nor set
      [{ sort_order: '' }, 'invalid_sort_order'],
      [{ name_en: ' ' }, 'invalid_plan_name'],
      [{ name_am: 'x'.repeat(61) }, 'invalid_plan_name'],
      [{ allowed_account_types: [] }, 'invalid_account_types'],
      [{ is_active: true, listing_quota: '' }, 'plan_incomplete'],
    ];
    for (const [over, code] of cases) {
      const built = planPatchFromDraft({ ...base, ...over });
      expect(built, JSON.stringify(over)).toEqual({ error: code });
      expect(code in BILLING_ERRORS, code).toBe(true);
    }
  });
});

describe('the bank-account form', () => {
  const ok = { ...EMPTY_ACCOUNT, bank_name: ' Commercial Bank of Ethiopia ', account_name: 'Gezalink PLC', account_number: '1000  1234 5678', kind: 'bank' as const };

  it('uses the service’s alphabet and length for an account number', () => {
    expect(ACCOUNT_NUMBER_PATTERN.source).toBe('^[0-9A-Za-z][0-9A-Za-z \\-/]{2,39}$');
    for (const n of ['100', '1000 1234 5678 9', '0911223344', 'AB-12/34', '1'.repeat(40)]) expect(accountFromDraft({ ...ok, account_number: n }, true, 10), n).toHaveProperty('values');
    for (const n of ['', '12', '-123', '12;34', '1'.repeat(41), 'ባንክ 123']) expect(accountFromDraft({ ...ok, account_number: n }, true, 10), n).toEqual({ error: 'invalid_account_number' });
  });

  it('trims, collapses spaces, and sends the next order when none is typed', () => {
    expect(accountFromDraft(ok, true, 40)).toEqual({
      values: { bank_name: 'Commercial Bank of Ethiopia', account_name: 'Gezalink PLC', account_number: '1000 1234 5678', kind: 'bank', is_active: true, sort_order: 40 },
    });
    expect(accountFromDraft({ ...ok, sort_order: '5' }, false, 40)).toMatchObject({ values: { sort_order: 5, is_active: false } });
  });

  it('refuses a malformed form with the code the service would use', () => {
    const cases: Array<[Partial<typeof ok>, string]> = [
      [{ bank_name: ' ' }, 'invalid_bank_name'],
      [{ bank_name: 'x'.repeat(81) }, 'invalid_bank_name'],
      [{ account_name: '' }, 'invalid_account_name'],
      [{ kind: 'cash' as never }, 'invalid_account_kind'],
      [{ sort_order: '-1' }, 'invalid_sort_order'],
      [{ sort_order: '1.5' }, 'invalid_sort_order'],
    ];
    for (const [over, code] of cases) {
      expect(accountFromDraft({ ...ok, ...over }, true, 10), JSON.stringify(over)).toEqual({ error: code });
      expect(code in BILLING_ERRORS, code).toBe(true);
    }
  });

  it('round-trips a stored row and puts a new account ten after the last', () => {
    const row = { id: 'a', bank_name: 'Awash Bank', account_name: 'Gezalink PLC', account_number: '0132 0044 5566', kind: 'bank' as const, is_active: true, sort_order: 30, created_at: '', updated_at: '' };
    expect(accountFromDraft(accountDraft(row), true, 0)).toMatchObject({ values: { bank_name: 'Awash Bank', account_number: '0132 0044 5566', sort_order: 30 } });
    expect(nextSortOrder([])).toBe(10);
    expect(nextSortOrder([row, { ...row, id: 'b', sort_order: 70 }])).toBe(80);
    expect(nextSortOrder([{ ...row, sort_order: 10000 }])).toBe(10000);
  });
});
