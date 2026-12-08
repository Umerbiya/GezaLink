/**
 * The Boost sheet's pure rules (S4.5): which words explain a boost, which stock a button spends, and how a refusal reads. No React,
 * no I/O, so the dashboard sheet and its tests agree, and a test can walk every code against both message files.
 */

export type BoostKind = 'premium' | 'featured' | 'refresh';
export const BOOST_KINDS: readonly BoostKind[] = ['premium', 'featured', 'refresh'];

export interface StockLine {
  kind: BoostKind;
  duration_days: number | null;
  count: number;
}

export interface OptionLine {
  product_id: string;
  kind: BoostKind;
  duration_days: number | null;
  pack_size: number | null;
  total: string;
  starts_at: string | null;
  queued: boolean;
}

export interface BlockerLine {
  kind: BoostKind;
  blocker: string | null;
  next_at: string | null;
}

/** Stock of one kind, shortest duration first (a Refresh has none). */
export function stockOf(stock: readonly StockLine[], kind: BoostKind): StockLine[] {
  return stock.filter((s) => s.kind === kind && s.count > 0).sort((a, b) => (a.duration_days ?? 0) - (b.duration_days ?? 0));
}

export function optionsOf(options: readonly OptionLine[], kind: BoostKind): OptionLine[] {
  return options.filter((o) => o.kind === kind).sort((a, b) => (a.duration_days ?? a.pack_size ?? 0) - (b.duration_days ?? b.pack_size ?? 0));
}

export function blockerOf(blockers: readonly BlockerLine[], kind: BoostKind): BlockerLine | null {
  const b = blockers.find((x) => x.kind === kind);
  return b && b.blocker ? b : null;
}

/** `'1150.00'` -> `1,150`: a whole-birr price without the `.00`. */
export function birr(amount: string): string {
  const [whole = '0', frac = '00'] = amount.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return frac === '00' ? grouped : `${grouped}.${frac}`;
}

/** Codes the sheet can see, each with copy under `boost.errors` in both message files. */
export const BOOST_ERROR_CODES = [
  'listing_not_boostable', 'boost_already_applied', 'refresh_too_soon', 'boost_unavailable', 'invalid_duration', 'invalid_status',
  'forbidden', 'account_suspended', 'feature_disabled', 'not_found', 'product_not_available', 'product_not_found', 'price_not_set', 'reference_exhausted',
] as const;

/** Codes that explain why a kind cannot be applied now, under `boost.blocked`. */
export const BOOST_BLOCKER_CODES = ['listing_not_boostable', 'boost_already_applied', 'refresh_too_soon'] as const;

export function errorCopyKey(error: { code?: string; message?: string } | null | undefined): string {
  const code = error?.code === 'UNAUTHENTICATED' ? 'UNAUTHENTICATED' : error?.message ?? '';
  const known: readonly string[] = [...BOOST_ERROR_CODES, 'UNAUTHENTICATED'];
  return `errors.${known.includes(code) ? code : 'generic'}`;
}

export function blockerCopyKey(blocker: string): string {
  return `blocked.${(BOOST_BLOCKER_CODES as readonly string[]).includes(blocker) ? blocker : 'listing_not_boostable'}`;
}
