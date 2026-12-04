/**
 * The vocabulary of the catalog, plans and bank-account screens (S4.1), as pure data and functions so `billing.test.ts` can pin it
 * and the components stay layout only.
 *
 * Client components cannot import a module's index (it is server code), so this restates the few rules the screens need (the
 * amount a price field accepts, the words for a refusal) and the test holds each to the service. The layout of the price matrix is
 * derived from the products themselves, never listed here, so a product the migration adds appears without a change in this file.
 */
import type { CatalogAdminProduct, CatalogKind } from '@Gezalink/api/modules/billing';

// ---------------------------------------------------------------------------------------------------------------------
// Words for a refusal
// ---------------------------------------------------------------------------------------------------------------------

/**
 * What an admin reads for each bare code the billing module raises (the module's `DomainError` codes, and the ones its database
 * raises). The portal has no copy map of its own for these, so the screens say it in full here.
 */
export const BILLING_ERRORS: Readonly<Record<string, string>> = {
  // prices and products
  invalid_amount: 'Enter an amount in birr with at most two decimals, for example 1250 or 1250.50 (up to 99,999,999.99).',
  invalid_effective_from: 'The date a price starts cannot be in the past.',
  product_not_found: 'That product no longer exists. Reload the page.',
  price_unchanged: 'That is already the current price. Nothing was saved.',
  price_not_set: 'Set a price before putting this product on sale.',
  price_version_out_of_order: 'A price is already scheduled to start later than this one. A new price must start after every earlier one.',
  price_immutable: 'A saved price cannot be changed. Set a new price instead.',
  product_not_available: 'That product is not on sale.',
  // plans
  plan_not_found: 'That plan no longer exists. Reload the page.',
  plan_incomplete: 'Fill in the listing quota, the monthly boost credits and the longest listing before putting this plan on sale.',
  invalid_plan_name: 'Give the plan a name in both languages, up to 60 characters each.',
  invalid_listing_quota: 'The listing quota is a whole number from 0 to 100,000.',
  invalid_boost_credits: 'Boost credits are whole numbers from 0 to 9,999 for Premium, Featured and Refresh.',
  invalid_listing_duration: 'The longest listing is a whole number of days from 1 to 366.',
  invalid_account_types: 'Choose who can buy the plan: individuals, agencies or both.',
  invalid_sort_order: 'The order is a whole number from 0 to 10,000.',
  // bank accounts
  account_not_found: 'That account no longer exists. Reload the page.',
  account_number_taken: 'Another account already uses that number.',
  invalid_bank_name: 'Enter the bank or wallet name, up to 80 characters.',
  invalid_account_name: 'Enter the name the account is held in, up to 120 characters.',
  invalid_account_number: 'Enter the account number: 3 to 40 letters, digits, spaces, dashes or slashes.',
  invalid_account_kind: 'Choose bank or wallet.',
  // orders, payments and receipts (S4.2)
  order_not_found: 'That order no longer exists, or is not yours. Reload the page.',
  invalid_status: 'That order is not in a state this action can be taken from. Reload the page.',
  empty_quote: 'Choose at least one item to buy.',
  too_many_items: 'That is too many items for one order.',
  invalid_quantity: 'Enter a whole number of units, up to 50.',
  reference_exhausted: 'Could not generate a unique order reference. Try again.',
  receipt_key_mismatch: 'That file was not uploaded for this order. Upload the receipt again.',
  invalid_sha256: 'That file could not be verified. Upload the receipt again.',
  invalid_payer_name: 'Enter the name on the bank transfer, up to 160 characters.',
  invalid_paid_at: 'Enter the date and time the transfer was made; it cannot be in the future.',
  receipt_not_uploaded: 'The receipt file was not found. Upload it again before submitting.',
  reason_required: 'Write a reason first, in a few words (up to 500 characters).',
  // the buyer's side of a posting fee (S4.4): these are shown to a lister by the `posting` and `payment` message files; the staff
  // screens only ever see them when they read an order.
  duration_required: 'The lister has not chosen how long the listing stays live.',
  posting_fee_unavailable: 'No posting fee is on sale for this listing\'s category and purpose.',
  unsupported_format: 'That file type is not accepted. Use a JPEG, PNG, WebP or PDF.',
  file_too_large: 'That file is too large. Use one up to 8 MB.',
  // entitlements (S4.3)
  profile_not_found: 'That user no longer exists.',
  invalid_target: 'Stock can only be granted to a member who lists, not to a staff account.',
  invalid_duration: 'Enter a whole number of days from 1 to 365. A refresh has no duration.',
  invalid_category: 'Only a listing slot has a category or a purpose.',
  invalid_valid_until: 'The date the stock runs out must be in the future.',
  listing_slot_unavailable: 'There is no listing slot left to use.',
  boost_unavailable: 'There is no boost of that kind left to use.',
  // invoices and the finance console (S4.7)
  invoice_not_found: 'That invoice does not exist, or is not yours.',
  invoice_pdf_pending: 'The PDF is still being prepared. Try again in a minute.',
  invoice_pdf_unavailable: 'The PDF could not be opened right now (the private store did not sign it). Try again in a minute.',
  invalid_locale: 'Choose English or Amharic.',
  invalid_billing_name: 'Use at most 160 characters for the name.',
  invalid_tin: 'A TIN is 5 to 20 letters, digits or dashes.',
  invalid_address: 'Use at most 300 characters for the address.',
  invalid_company_name: 'Enter the company name, up to 160 characters.',
  invalid_company_email: 'Enter a valid billing email, up to 120 characters.',
  invalid_company_phone: 'Use at most 40 characters for the phone number.',
  company_profile_missing: 'The company profile row is missing. Ask an engineer to restore it.',
  invalid_date: 'That is not a date the report can use.',
  invalid_bucket: 'Group the report by day, month or the whole period.',
  invalid_range: 'The end of the range must be after its start, and the range at most 800 days.',
  // every caller
  unauthenticated: 'Sign in again to continue.',
  forbidden: 'You do not have permission to change this.',
  account_suspended: 'Your account is suspended, so you cannot change anything right now.',
};

/** The sentence for a failed action: the copy for its bare code, or what the server said, or a generic line. */
export function billingErrorText(error: unknown): string {
  const raw = typeof error === 'string' ? error : error && typeof error === 'object' && 'message' in error ? String((error as { message: unknown }).message) : '';
  return BILLING_ERRORS[raw] ?? (raw && raw.length < 140 && !/^[a-z0-9_]+$/.test(raw) ? raw : 'Something went wrong. Try again.');
}

// ---------------------------------------------------------------------------------------------------------------------
// Amounts
// ---------------------------------------------------------------------------------------------------------------------

/** What a price field accepts: a plain non-negative decimal with at most two places (the same rule as `toMinor`). */
const AMOUNT = /^\d{1,13}(?:\.\d{1,2})?$/;

export function isAmountInput(text: string): boolean {
  return AMOUNT.test(text.trim());
}

/** `'1150.00'` → `1,150`; `'1150.50'` → `1,150.50`; `null` → `TBD`. The unit is in the column heading, so no "ETB". */
export function priceText(amount: string | null | undefined): string {
  if (amount === null || amount === undefined) return 'TBD';
  const [whole = '0', frac = '00'] = amount.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return frac === '00' ? grouped : `${grouped}.${frac}`;
}

/** `'0.1500'` → `15%`, `'0.0725'` → `7.25%`. */
export function percentText(rate: string): string {
  const pct = (Number(rate) * 100).toFixed(2).replace(/\.?0+$/, '');
  return `${pct}%`;
}

// ---------------------------------------------------------------------------------------------------------------------
// The price matrix
// ---------------------------------------------------------------------------------------------------------------------

export interface MatrixColumn {
  key: string;
  label: string;
}

export interface MatrixRow {
  key: string;
  label: string;
  /** One entry per column, `null` where the catalog has no such variant. */
  cells: (CatalogAdminProduct | null)[];
}

export interface MatrixSection {
  key: 'posting_fee' | 'boost' | 'refresh' | 'subscription';
  title: string;
  hint: string;
  columns: MatrixColumn[];
  rows: MatrixRow[];
}

const PURPOSE: Record<string, string> = { rent: 'Rent', sale: 'Sale' };
const CATEGORY: Record<string, string> = { residential: 'Residential', commercial: 'Commercial', land: 'Land' };
const KIND_LABEL: Partial<Record<CatalogKind, string>> = { boost_premium: 'Premium', boost_featured: 'Featured' };
const PERIOD: Record<string, string> = { monthly: 'Monthly', yearly: 'Yearly' };

const byNumber = (a: number, b: number) => a - b;
const unique = (values: number[]) => [...new Set(values)].sort(byNumber);

/**
 * Arranges every product into the sheets of spec monetization §1: posting fees by purpose and category against duration,
 * boosts by kind against duration, refresh packs by size, and plans against billing period. Built from the products, so the
 * columns are whatever durations the catalog really has.
 */
export function buildMatrix(products: CatalogAdminProduct[]): MatrixSection[] {
  const sections: MatrixSection[] = [];

  const fees = products.filter((p) => p.kind === 'posting_fee');
  if (fees.length > 0) {
    const days = unique(fees.map((p) => p.duration_days ?? 0));
    const rowKeys = [...new Set(fees.map((p) => `${p.purpose}:${p.category}`))];
    sections.push({
      key: 'posting_fee',
      title: 'Posting fees',
      hint: 'One fee per listing, by what it is for, what kind of property, and how long it stays live. Subscribers post from their plan instead.',
      columns: days.map((d) => ({ key: String(d), label: `${d} days` })),
      rows: rowKeys.map((rk) => {
        const [purpose = '', category = ''] = rk.split(':');
        return {
          key: rk,
          label: `${PURPOSE[purpose] ?? purpose} · ${CATEGORY[category] ?? category}`,
          cells: days.map((d) => fees.find((p) => p.purpose === purpose && p.category === category && p.duration_days === d) ?? null),
        };
      }),
    });
  }

  const boosts = products.filter((p) => p.kind === 'boost_premium' || p.kind === 'boost_featured');
  if (boosts.length > 0) {
    const days = unique(boosts.map((p) => p.duration_days ?? 0));
    const kinds = (['boost_premium', 'boost_featured'] as const).filter((k) => boosts.some((p) => p.kind === k));
    sections.push({
      key: 'boost',
      title: 'Boosts',
      hint: 'Premium puts a listing at the top of search, marked as Premium. Featured shows it on the home page and city pages with a Featured badge.',
      columns: days.map((d) => ({ key: String(d), label: `${d} days` })),
      rows: kinds.map((k) => ({
        key: k,
        label: KIND_LABEL[k] ?? k,
        cells: days.map((d) => boosts.find((p) => p.kind === k && p.duration_days === d) ?? null),
      })),
    });
  }

  const refresh = products.filter((p) => p.kind === 'boost_refresh');
  if (refresh.length > 0) {
    const sizes = unique(refresh.map((p) => p.pack_size ?? 0));
    sections.push({
      key: 'refresh',
      title: 'Refresh packs',
      hint: 'Each refresh moves a listing back to the top of the default sort once. A listing can be refreshed once a day.',
      columns: sizes.map((n) => ({ key: String(n), label: n === 1 ? '1 refresh' : `${n} refreshes` })),
      rows: [{ key: 'refresh', label: 'Pack price', cells: sizes.map((n) => refresh.find((p) => p.pack_size === n) ?? null) }],
    });
  }

  const subs = products.filter((p) => p.kind === 'subscription');
  if (subs.length > 0) {
    const periods = (['monthly', 'yearly'] as const).filter((b) => subs.some((p) => p.billing_period === b));
    const plans = [...new Set(subs.map((p) => p.plan_code ?? ''))];
    sections.push({
      key: 'subscription',
      title: 'Subscriptions',
      hint: 'What a plan costs per billing period. The plan itself (quota, credits, badge) is edited under Plans.',
      columns: periods.map((b) => ({ key: b, label: PERIOD[b] ?? b })),
      rows: plans.map((code) => ({
        key: code,
        label: code.charAt(0).toUpperCase() + code.slice(1),
        cells: periods.map((b) => subs.find((p) => p.plan_code === code && p.billing_period === b) ?? null),
      })),
    });
  }

  return sections;
}

/** How many products still have no price (decision Q1), and how many are on sale. */
export function catalogSummary(products: CatalogAdminProduct[]): { total: number; unpriced: number; onSale: number } {
  return { total: products.length, unpriced: products.filter((p) => p.current === null && p.scheduled === null).length, onSale: products.filter((p) => p.is_active).length };
}

/** The version a price row shows in the history table: in force now, scheduled, or replaced. */
export function versionState(product: CatalogAdminProduct, priceId: string): 'in force' | 'scheduled' | 'replaced' {
  if (product.current?.price_id === priceId) return 'in force';
  if (product.scheduled?.price_id === priceId) return 'scheduled';
  return product.versions.some((v) => v.price_id === priceId && Date.parse(v.effective_from) > Date.now()) ? 'scheduled' : 'replaced';
}
