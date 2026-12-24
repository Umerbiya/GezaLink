/**
 * `billing` — boosts (S4.5, spec monetization §4, decisions D10, R1, R2).
 *
 * A lister buys stock (S4.2 orders, S4.3 entitlements) and spends it here on one of three products:
 *
 * | Product | What it does | Rules |
 * |---|---|---|
 * | Premium | the top of search: up to `premium_slots_per_page` live Premium listings that match every filter, rotated hourly, labelled "Premium" (R2) | one live per listing |
 * | Featured | the home page and city carousels, a "Featured" badge | one live per listing; a city runs at most `featured_slots_per_city x 3` at once, the rest are queued with a date |
 * | Refresh | the rank clock (`ranked_at`) moves to now: back to the top of the default sort | one per listing per 24 hours; `published_at` never moves |
 *
 * There is no "Urgent" (R1). A boost needs an `active` or `under_offer` listing; pausing a listing does not stop the clock (stated at
 * purchase). A listing that reaches a terminal state (rented, sold, removed, archived) cancels its boosts, and a Premium or
 * Featured boost with 3 or more whole days left comes back as a `credit` entitlement of the same kind and that many days.
 *
 * | Function | Who | What |
 * |---|---|---|
 * | `getBoostPlan` | the lister | the sheet: what the listing can take now (and why not), what is running, the stock, the products with price and, for Featured, the date it would start. Spends nothing |
 * | `applyBoost` | the lister | spends one unit of stock on the listing (`_apply_boost`) |
 * | `openBoostOrder` | the lister | buys a boost for a listing through the same `checkout`; Finance's confirmation applies it (`_apply_order_boosts`) |
 * | `cancelBoost` | the lister | ends their own Premium or Featured boost; the days left come back as credit |
 * | `scheduleFeatured` | the lister | the date a Featured boost of N days would start for a listing |
 * | `runBoostTick` | the `boost-expiry` cron (service role) | ends, reschedules, starts and warns (`_boost_tick`) |
 *
 * The writes are SQL doors (S4.5 migration), because the status guard needs the transaction-local `gezalink.transition = 'boost'` only a
 * door sets, and a user must not be able to write their own boosts. TypeScript does the matrix check and turns a refusal into a
 * `DomainError` with the same bare code.
 *
 * Refusals: `not_found`, `forbidden`, `account_suspended`, `listing_not_boostable`, `boost_already_applied`, `refresh_too_soon`,
 * `boost_unavailable`, `invalid_duration`, `invalid_status`, `product_not_available`.
 */

import { DomainError } from '../../core/errors';
import { assertCan, type Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';
import { getPriceSheet, quote, type CatalogKind } from './catalog';
import { door, type EntitlementSourceValue } from './entitlements';
import { assertBillingOpen, isBillingOpen } from './flag-gate';
import { checkout, lockAndFindOpenOrder, type OrderView } from './orders';

export type BoostKindValue = 'premium' | 'featured' | 'refresh';
export type BoostStatusValue = 'scheduled' | 'active' | 'ended' | 'cancelled';

/** Below this many whole days left, a cancelled boost gives nothing back (spec §4). Pinned to `_cancel_boost_row` by a test. */
export const MIN_CREDIT_DAYS = 3;
/** One Refresh per listing per this many hours. Pinned to `_boost_blocker` by a test. */
export const REFRESH_COOLDOWN_HOURS = 24;

const BOOST_PRODUCT_KIND: Record<BoostKindValue, CatalogKind> = {
  premium: 'boost_premium',
  featured: 'boost_featured',
  refresh: 'boost_refresh',
};

export interface BoostView {
  id: string;
  listing_id: string;
  kind: BoostKindValue;
  status: BoostStatusValue;
  starts_at: string;
  /** `null` for a Refresh. */
  ends_at: string | null;
  duration_days: number | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  /** Days handed back when it was cancelled (0 when none). */
  days_credited: number;
}

/** What `applyBoost` did. A Featured boost in a full city is `scheduled`, with the date it starts. */
export interface AppliedBoost {
  boost_id: string;
  kind: BoostKindValue;
  status: BoostStatusValue;
  starts_at: string;
  ends_at: string | null;
  duration_days: number | null;
  source: EntitlementSourceValue;
}

export interface BoostBlocker {
  kind: BoostKindValue;
  /** `listing_not_boostable`, `boost_already_applied`, `refresh_too_soon`, or `null` when the listing can take it now. */
  blocker: string | null;
  /** A Refresh only: when the next one is allowed. */
  next_at: string | null;
}

export interface BoostStock {
  kind: BoostKindValue;
  /** `null` for a Refresh. */
  duration_days: number | null;
  count: number;
}

export interface BoostOption {
  product_id: string;
  price_id: string;
  kind: BoostKindValue;
  duration_days: number | null;
  /** Refreshes in the pack (a single is 1). */
  pack_size: number | null;
  name_en: string;
  name_am: string;
  currency: 'ETB';
  total: string;
  vat_amount: string;
  subtotal: string;
  /** Featured only: when it would start for this listing. */
  starts_at: string | null;
  /** Featured only: the city is full, so it is queued to `starts_at`. */
  queued: boolean;
}

export interface BoostPlan {
  listing_id: string;
  status: string;
  /** The listing is `active` or `under_offer`: it can take a boost now. */
  boostable: boolean;
  blockers: BoostBlocker[];
  /** Scheduled and active Premium and Featured boosts, and the last few finished ones. */
  boosts: BoostView[];
  stock: BoostStock[];
  options: BoostOption[];
  billing_enforce: boolean;
}

interface BoostRow {
  id: string;
  listing_id: string;
  kind: BoostKindValue;
  status: BoostStatusValue;
  starts_at: Date | string;
  ends_at: Date | string | null;
  duration_days: number | null;
  cancelled_at: Date | string | null;
  cancel_reason: string | null;
  days_credited: number | null;
}

const iso = (d: Date | string | null): string | null => (d === null ? null : new Date(d).toISOString());

function toBoostView(r: BoostRow): BoostView {
  return {
    id: r.id,
    listing_id: r.listing_id,
    kind: r.kind,
    status: r.status,
    starts_at: iso(r.starts_at)!,
    ends_at: iso(r.ends_at),
    duration_days: r.duration_days,
    cancelled_at: iso(r.cancelled_at),
    cancel_reason: r.cancel_reason,
    days_credited: r.days_credited ?? 0,
  };
}

const BOOST_COLUMNS = `b.id, b.listing_id, b.kind::text AS kind, b.status::text AS status, b.starts_at, b.ends_at, b.duration_days,
       b.cancelled_at, b.cancel_reason, ce.duration_days AS days_credited`;

interface ListingFacts {
  id: string;
  owner_id: string;
  status: string;
}

/** The listing as the caller can see it (row security: their own). A listing they cannot see is `not_found`. */
async function readListing(tx: Tx, id: string): Promise<ListingFacts> {
  const rows = await tx.$queryRaw<ListingFacts[]>`
    SELECT l.id, l.owner_id, l.status::text AS status FROM public.listings l WHERE l.id = ${id}::uuid AND l.deleted_at IS NULL`;
  if (!rows[0]) throw new DomainError('not_found');
  return rows[0];
}

// ---------------------------------------------------------------------------------------------------------------------
// The sheet
// ---------------------------------------------------------------------------------------------------------------------

/**
 * The caller's listings with a Premium or Featured boost running or queued (dec-23 ACC-06). With boosts off sale, these are the only ones
 * whose dashboard row still offers the sheet: there is something to see and cancel. A Refresh ends as it happens.
 */
export async function listMyBoostedListingIds(tx: Tx, actor: Actor): Promise<string[]> {
  assertCan(actor, 'listing.boost', { listingOwnerId: actor.id });
  const rows = await tx.$queryRaw<{ id: string }[]>`
    SELECT DISTINCT b.listing_id AS id
      FROM public.listing_boosts b JOIN public.listings l ON l.id = b.listing_id
     WHERE l.owner_id = ${actor.id}::uuid AND l.deleted_at IS NULL AND b.status IN ('scheduled', 'active') AND b.kind <> 'refresh'`;
  return rows.map((r) => r.id);
}

/** The date a Featured boost of `durationDays` would start for this listing: now, or the first window with room in its city. */
export async function scheduleFeatured(
  tx: Tx,
  actor: Actor,
  input: { listing_id: string; duration_days: number },
): Promise<{ starts_at: string; queued: boolean }> {
  const listing = await readListing(tx, input.listing_id);
  assertCan(actor, 'listing.boost', { listingOwnerId: listing.owner_id });
  const rows = await door(tx, () =>
    tx.$queryRaw<{ s: Date }[]>`SELECT public._peek_boost_start(${input.listing_id}::uuid, ${input.duration_days}::integer) AS s`,
  );
  const startsAt = new Date(rows[0]!.s);
  const now = await tx.$queryRaw<{ n: Date }[]>`SELECT now() AS n`;
  return { starts_at: startsAt.toISOString(), queued: startsAt.getTime() > new Date(now[0]!.n).getTime() };
}

export async function getBoostPlan(tx: Tx, actor: Actor, input: { listing_id: string }): Promise<BoostPlan> {
  const listing = await readListing(tx, input.listing_id);
  assertCan(actor, 'listing.boost', { listingOwnerId: listing.owner_id });

  const blockerRows = await tx.$queryRaw<{ kind: BoostKindValue; blocker: string | null; next_at: Date | null }[]>`
    SELECT kind::text AS kind, blocker, next_at FROM public._boost_blockers(${input.listing_id}::uuid)`;
  const blockers: BoostBlocker[] = blockerRows.map((b) => ({ kind: b.kind, blocker: b.blocker, next_at: iso(b.next_at) }));

  const boosts = await tx.$queryRawUnsafe<BoostRow[]>(
    `SELECT ${BOOST_COLUMNS}
       FROM public.listing_boosts b LEFT JOIN public.entitlements ce ON ce.id = b.credit_entitlement_id
      WHERE b.listing_id = $1::uuid AND b.kind <> 'refresh'
        AND (b.status IN ('scheduled', 'active') OR b.created_at > now() - interval '30 days')
      ORDER BY (b.status IN ('scheduled', 'active')) DESC, b.created_at DESC LIMIT 20`,
    input.listing_id,
  );

  // With boosts not on sale there is nothing to buy or spend (`applyBoost` refuses too); what is already running stays, to be cancelled.
  const open = await isBillingOpen(tx, actor, 'v2_boosts');
  const stockRows = await tx.$queryRaw<{ kind: string; duration_days: number | null; n: number }[]>`
    SELECT kind::text AS kind, duration_days, count(*)::integer AS n
      FROM public.entitlements
     WHERE user_id = ${actor.id}::uuid AND status = 'available' AND kind <> 'listing_slot' AND (valid_until IS NULL OR valid_until > now())
     GROUP BY kind, duration_days ORDER BY kind, duration_days NULLS FIRST`;
  const stock: BoostStock[] = (open ? stockRows : []).map((r) => ({
    kind: r.kind === 'boost_premium' ? 'premium' : r.kind === 'boost_featured' ? 'featured' : 'refresh',
    duration_days: r.duration_days,
    count: r.n,
  }));

  const options = open ? await boostOptions(tx, actor, input.listing_id) : [];
  const cfg = await tx.$queryRaw<{ enforce: number }[]>`SELECT public._cfg('billing_enforce')::integer AS enforce`;

  return {
    listing_id: listing.id,
    status: listing.status,
    boostable: listing.status === 'active' || listing.status === 'under_offer',
    blockers,
    boosts: boosts.map(toBoostView),
    stock,
    options,
    billing_enforce: (cfg[0]?.enforce ?? 0) !== 0,
  };
}

/** The boost products on sale (active and priced), each with its price and, for Featured, the date it would start for this listing. */
async function boostOptions(tx: Tx, actor: Actor, listingId: string): Promise<BoostOption[]> {
  const sheet = await getPriceSheet(tx, null);
  const wanted = new Set<CatalogKind>(Object.values(BOOST_PRODUCT_KIND));
  const items = sheet.items
    .filter((i) => wanted.has(i.kind))
    .sort((a, b) => a.sort_order - b.sort_order);
  const out: BoostOption[] = [];
  for (const i of items) {
    const q = await quote(tx, null, { items: [{ product_id: i.product_id, quantity: 1 }] });
    const kind: BoostKindValue = i.kind === 'boost_premium' ? 'premium' : i.kind === 'boost_featured' ? 'featured' : 'refresh';
    let starts_at: string | null = null;
    let queued = false;
    if (kind === 'featured' && i.duration_days) {
      const s = await scheduleFeatured(tx, actor, { listing_id: listingId, duration_days: i.duration_days });
      starts_at = s.starts_at;
      queued = s.queued;
    }
    out.push({
      product_id: i.product_id,
      price_id: i.price_id,
      kind,
      duration_days: i.duration_days,
      pack_size: i.pack_size,
      name_en: i.name_en,
      name_am: i.name_am,
      currency: 'ETB',
      total: q.total,
      vat_amount: q.vat_amount,
      subtotal: q.subtotal,
      starts_at,
      queued,
    });
  }
  return out;
}

// ---------------------------------------------------------------------------------------------------------------------
// The writes
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Spends one unit of the caller's stock on one of their listings. `duration_days` picks which stock (a 7-day or a 30-day boost) and is
 * omitted for a Refresh; stock is spent first-in-first-out like everything else (credits first). A Featured boost in a city that is
 * full is `scheduled` with its start date rather than refused.
 */
export async function applyBoost(
  tx: Tx,
  actor: Actor,
  input: { listing_id: string; kind: BoostKindValue; duration_days?: number | null },
): Promise<AppliedBoost> {
  const listing = await readListing(tx, input.listing_id);
  assertCan(actor, 'listing.boost', { listingOwnerId: listing.owner_id });
  await assertBillingOpen(tx, actor, 'v2_boosts');
  const rows = await door(tx, () =>
    tx.$queryRaw<{ boost_id: string; status: BoostStatusValue; starts_at: Date; ends_at: Date | null; source: EntitlementSourceValue; duration_days: number | null }[]>`
      SELECT boost_id, status, starts_at, ends_at, source, duration_days
        FROM public._apply_boost(${input.listing_id}::uuid, ${input.kind}::"BoostKind", ${input.duration_days ?? null}::integer)`,
  );
  const r = rows[0];
  if (!r) throw new DomainError('boost_unavailable');
  return {
    boost_id: r.boost_id,
    kind: input.kind,
    status: r.status,
    starts_at: iso(r.starts_at)!,
    ends_at: iso(r.ends_at),
    duration_days: r.duration_days,
    source: r.source,
  };
}

/**
 * Ends the caller's own Premium or Featured boost. With 3 or more whole days left they come back as a credit of the same kind (to spend
 * on another listing); with fewer, nothing. A Refresh cannot be cancelled: it has already happened.
 */
export async function cancelBoost(
  tx: Tx,
  actor: Actor,
  input: { boost_id: string },
): Promise<{ credited: boolean; days_credited: number; credit_id: string | null }> {
  const rows = await tx.$queryRaw<{ owner_id: string }[]>`
    SELECT l.owner_id FROM public.listing_boosts b JOIN public.listings l ON l.id = b.listing_id WHERE b.id = ${input.boost_id}::uuid`;
  if (!rows[0]) throw new DomainError('not_found');
  assertCan(actor, 'listing.boost_cancel', { listingOwnerId: rows[0].owner_id });
  const out = await door(tx, () =>
    tx.$queryRaw<{ credit_id: string | null; days_credited: number }[]>`
      SELECT credit_id, days_credited FROM public._cancel_my_boost(${input.boost_id}::uuid)`,
  );
  const r = out[0];
  return { credited: !!r?.credit_id, days_credited: r?.days_credited ?? 0, credit_id: r?.credit_id ?? null };
}

/**
 * Buys a boost for a listing: an order for one product, targeting the listing, through the same `checkout` every purchase uses. When
 * Finance confirms it, the unit is applied to the listing in the same transaction (a listing that cannot take it then leaves it in stock).
 * Refused up front for a listing that cannot be boosted at all. Buying the same product for the same listing again while its order is
 * open returns that order.
 */
export async function openBoostOrder(
  tx: Tx,
  actor: Actor,
  input: { listing_id: string; product_id: string },
): Promise<OrderView> {
  const listing = await readListing(tx, input.listing_id);
  assertCan(actor, 'listing.boost', { listingOwnerId: listing.owner_id });
  await assertBillingOpen(tx, actor, 'v2_boosts');
  if (listing.status !== 'active' && listing.status !== 'under_offer') throw new DomainError('listing_not_boostable');
  const sheet = await getPriceSheet(tx, null);
  const product = sheet.items.find((i) => i.product_id === input.product_id);
  if (!product || !(Object.values(BOOST_PRODUCT_KIND) as CatalogKind[]).includes(product.kind)) throw new DomainError('product_not_available');
  const open = await lockAndFindOpenOrder(tx, { listingId: input.listing_id, productId: input.product_id });
  if (open) return open;
  return checkout(tx, actor, {
    items: [{ product_id: input.product_id, quantity: 1, target_listing_id: input.listing_id, meta: { trigger: 'boost' } }],
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// The cron
// ---------------------------------------------------------------------------------------------------------------------

export interface BoostTickResult {
  ended: number;
  started: number;
  rescheduled: number;
  ending_notices: number;
}

/**
 * One pass of the `boost-expiry` cron (service role): ends the boosts whose time is up, brings queued Featured boosts forward into
 * freed room, starts the ones whose date has come, and warns once a day before one ends. One statement, so one transaction.
 */
export async function runBoostTick(db: Pick<Tx, '$queryRaw'>): Promise<BoostTickResult> {
  // permissions: n/a — the cron connects as the service role; no request role can run `_boost_tick`.
  const rows = await db.$queryRaw<{ ended: number; started: number; rescheduled: number; ending_notices: number }[]>`
    SELECT ended, started, rescheduled, ending_notices FROM public._boost_tick()`;
  const r = rows[0];
  return { ended: r?.ended ?? 0, started: r?.started ?? 0, rescheduled: r?.rescheduled ?? 0, ending_notices: r?.ending_notices ?? 0 };
}

/** Recomputes the "Recommended" tie-breaker of every discoverable listing (service role). Returns how many scores changed. */
export async function refreshListingQuality(db: Pick<Tx, '$queryRaw'>): Promise<number> {
  // permissions: n/a — the cron connects as the service role; no request role can run `_refresh_listing_quality`.
  const rows = await db.$queryRaw<{ n: number }[]>`SELECT public._refresh_listing_quality() AS n`;
  return Number(rows[0]?.n ?? 0);
}
