/**
 * The grant card on the admin user page (S4.3): the words, the stock summary and the form's validation.
 *
 * Pure, so it can be tested without a browser. The rules restate what the SQL door `_grant_entitlement` enforces (a test pins the
 * two together), so a typo is told to the admin before the round trip and the door stays the one that decides.
 */
import type { EntitlementKindValue, EntitlementRow, EntitlementSourceValue, EntitlementStatusValue, LedgerRow } from '@Gezalink/api/modules/billing';

export const KIND_LABELS: Readonly<Record<EntitlementKindValue, string>> = {
  listing_slot: 'Listing slot',
  boost_premium: 'Premium boost',
  boost_featured: 'Featured boost',
  refresh: 'Refresh',
};

export const KINDS: readonly EntitlementKindValue[] = ['listing_slot', 'boost_premium', 'boost_featured', 'refresh'];

export const SOURCE_LABELS: Readonly<Record<EntitlementSourceValue, string>> = {
  order: 'Bought',
  subscription: 'Plan',
  grant: 'Granted',
  migration: 'Migration',
  credit: 'Credit',
};

export const STATUS_LABELS: Readonly<Record<EntitlementStatusValue, string>> = {
  available: 'Available',
  consumed: 'Used',
  expired: 'Expired',
  revoked: 'Withdrawn',
};

export const CATEGORY_LABELS = { residential: 'Residential', commercial: 'Commercial', land: 'Land' } as const;
export const PURPOSE_LABELS = { rent: 'Rent', sale: 'Sale' } as const;

export const EVENT_LABELS: Readonly<Record<LedgerRow['event'], string>> = {
  granted: 'Added',
  consumed: 'Used',
  released: 'Handed back as credit',
  expired: 'Expired',
  revoked: 'Withdrawn',
};

/** Typical durations offered as quick picks; any whole number of days from 1 to 365 is accepted. */
export const DURATION_PRESETS: Readonly<Record<EntitlementKindValue, readonly number[]>> = {
  listing_slot: [30, 60, 90],
  boost_premium: [7, 14, 30],
  boost_featured: [7, 14, 30],
  refresh: [],
};

/** What a stock row is for, in a phrase: `Residential · Rent · 30 days`. */
export function forText(row: Pick<EntitlementRow, 'kind' | 'category' | 'purpose' | 'duration_days'>): string {
  const parts: string[] = [];
  if (row.kind === 'listing_slot') {
    parts.push(row.category ? CATEGORY_LABELS[row.category] : 'Any category');
    parts.push(row.purpose ? PURPOSE_LABELS[row.purpose] : 'rent or sale');
  }
  if (row.duration_days) parts.push(`${row.duration_days} days`);
  return parts.join(' · ');
}

export interface StockSummary {
  kind: EntitlementKindValue;
  available: number;
  /** The soonest `valid_until` among the available rows, or `null` when none of them runs out. */
  nextExpiry: string | null;
}

/** Available, unexpired stock per kind: what the user could spend today. */
export function stockSummary(rows: readonly Pick<EntitlementRow, 'kind' | 'status' | 'valid_until'>[], now: Date): StockSummary[] {
  return KINDS.map((kind) => {
    const live = rows.filter((r) => r.kind === kind && r.status === 'available' && (!r.valid_until || new Date(r.valid_until) > now));
    const expiries = live.filter((r) => r.valid_until).map((r) => r.valid_until as string).sort();
    return { kind, available: live.length, nextExpiry: expiries[0] ?? null };
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// The form
// ---------------------------------------------------------------------------------------------------------------------

export interface GrantDraft {
  kind: EntitlementKindValue;
  category: '' | keyof typeof CATEGORY_LABELS;
  purpose: '' | keyof typeof PURPOSE_LABELS;
  durationDays: string;
  quantity: string;
  /** `YYYY-MM-DD`, or empty for stock that does not run out. */
  validUntil: string;
  note: string;
}

export const EMPTY_GRANT: GrantDraft = { kind: 'listing_slot', category: '', purpose: '', durationDays: '30', quantity: '1', validUntil: '', note: '' };

/** Changing the kind resets what only some kinds have, so a refresh never carries a leftover duration. */
export function withKind(draft: GrantDraft, kind: EntitlementKindValue): GrantDraft {
  const presets = DURATION_PRESETS[kind];
  return {
    ...draft,
    kind,
    category: kind === 'listing_slot' ? draft.category : '',
    purpose: kind === 'listing_slot' ? draft.purpose : '',
    durationDays: kind === 'refresh' ? '' : presets.includes(Number(draft.durationDays)) ? draft.durationDays : String(presets[0]),
  };
}

export const NOTE_MAX = 500;

export interface GrantRequest {
  userId: string;
  kind: EntitlementKindValue;
  category: 'residential' | 'commercial' | 'land' | null;
  purpose: 'rent' | 'sale' | null;
  durationDays: number | null;
  quantity: number;
  validUntil: string | null;
  note: string;
}

/**
 * The request a draft makes, or the bare code of the first thing wrong with it (the same codes the door raises, so
 * `billingErrorText` has one copy for both). A date is read as the END of that day in the admin's own clock, so "valid until 31 Dec"
 * includes the 31st.
 */
export function grantFromDraft(userId: string, draft: GrantDraft, now: Date): { request: GrantRequest } | { error: string } {
  const note = draft.note.trim();
  if (!note || note.length > NOTE_MAX) return { error: 'reason_required' };

  if (!/^\d{1,2}$/.test(draft.quantity.trim())) return { error: 'invalid_quantity' };
  const quantity = Number(draft.quantity);
  if (quantity < 1 || quantity > 50) return { error: 'invalid_quantity' };

  let durationDays: number | null = null;
  if (draft.kind === 'refresh') {
    if (draft.durationDays.trim() !== '') return { error: 'invalid_duration' };
  } else {
    if (!/^\d{1,3}$/.test(draft.durationDays.trim())) return { error: 'invalid_duration' };
    durationDays = Number(draft.durationDays);
    if (durationDays < 1 || durationDays > 365) return { error: 'invalid_duration' };
  }

  if (draft.kind !== 'listing_slot' && (draft.category || draft.purpose)) return { error: 'invalid_category' };

  let validUntil: string | null = null;
  if (draft.validUntil) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(draft.validUntil)) return { error: 'invalid_valid_until' };
    const [y, m, d] = draft.validUntil.split('-').map(Number) as [number, number, number];
    const end = new Date(y, m - 1, d, 23, 59, 59, 999);
    if (Number.isNaN(end.getTime()) || end.getMonth() !== m - 1 || end <= now) return { error: 'invalid_valid_until' };
    validUntil = end.toISOString();
  }

  return {
    request: {
      userId,
      kind: draft.kind,
      category: draft.kind === 'listing_slot' && draft.category ? draft.category : null,
      purpose: draft.kind === 'listing_slot' && draft.purpose ? draft.purpose : null,
      durationDays,
      quantity,
      validUntil,
      note,
    },
  };
}

/** A ledger line in a sentence: `Added · Premium boost · Granted: goodwill after the outage`. */
export function ledgerText(row: Pick<LedgerRow, 'event' | 'kind' | 'note'>): string {
  return [EVENT_LABELS[row.event], KIND_LABELS[row.kind], row.note].filter(Boolean).join(' · ');
}
