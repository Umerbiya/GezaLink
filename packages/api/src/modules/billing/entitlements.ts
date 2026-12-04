/**
 * `billing` — entitlements, the one gate for anything paid (S4.3, spec monetization §3, decisions D8 and D19).
 *
 * Everything that costs money ends up here as a row: a confirmed order mints the stock it bought (`_move_order` calls
 * `_mint_order_entitlements` in its own transaction), Admin and Finance can grant stock (`grant`), a subscription period mints
 * its quota and credits (S4.6), and the S2.3 migration recorded a slot for every listing that was live at the cut-over. The listing
 * and boost code never look at orders or prices: they ask for a slot or a boost and are handed one, or refused.
 *
 * **This file replaces the S3.1 stubs.** `modules/listings` keeps calling the same four seams (`consumeListingSlot`,
 * `attachedListingSlot`, now `release` in place of `returnListingSlot`, and `hasActiveSubscription`), and nothing there changed
 * beyond that rename.
 *
 * | Function | Who | What |
 * |---|---|---|
 * | `consumeListingSlot` | the lister (called by `submitListing` / `renewListing` after their own `assertCan`) | FIFO by `valid_until`, then credit > migration > grant > subscription > order; with `billing_enforce` off and nothing in stock, a `grant` slot is minted on the spot |
 * | `attachedListingSlot` | the lister or a moderator | the slot a listing holds: its duration dates the listing at approval |
 * | `release` | the lister, or the moderator who rejects | the slot a listing held comes back as a `credit` row (decision Q3) |
 * | `consumeBoost` | the lister (S4.5's `applyBoost`) | one boost or refresh entitlement, same ordering, no free-window mint |
 * | `grant` | Admin, Finance (`entitlement.grant`) | goodwill stock for another user, with a logged reason |
 * | `expireDue` | the `boost-expiry` cron (service role) | unspent stock past its `valid_until` |
 * | `listUserEntitlements` / `getUserEntitlementLedger` | Admin, Finance | the grant UI's reads |
 *
 * The writes are SQL doors (`SECURITY DEFINER`, in the S4.3 migration), because the status guard (`entity = 'entitlement'`) needs the
 * `gezalink.transition` flag only a door sets, and because a user must not be able to write their own stock. TypeScript does the
 * matrix check (`assertCan`) and turns a door's refusal into a `DomainError` with the same bare code. A refusal is wrapped in a
 * SAVEPOINT, so the caller's transaction is still usable afterwards (S4.4 catches `listing_slot_unavailable` and opens an order).
 *
 * Refusals: `listing_slot_unavailable`, `boost_unavailable`, `slot_already_consumed`, `entitlement_busy`, `invalid_status`,
 * `not_found`, `forbidden`, `account_suspended`, `profile_not_found`, `invalid_target`, `invalid_quantity`, `invalid_duration`,
 * `invalid_category`, `invalid_valid_until`, `reason_required`.
 */

import { DomainError } from '../../core/errors';
import { assertCan, type Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';
import { extractPgMessage } from '../../rpc-error';

/** The free-window length when `system_configuration` has no row: the column default. */
export const DEFAULT_SLOT_DAYS = 30;

export type EntitlementKindValue = 'listing_slot' | 'boost_premium' | 'boost_featured' | 'refresh';
export type EntitlementSourceValue = 'order' | 'subscription' | 'grant' | 'migration' | 'credit';
export type EntitlementStatusValue = 'available' | 'consumed' | 'expired' | 'revoked';
export type ListingSlotSource = EntitlementSourceValue;
export type EntitlementCategory = 'residential' | 'commercial' | 'land';
export type EntitlementPurpose = 'rent' | 'sale';

/** What a listing carries once a slot is attached: where it came from and how long it keeps the listing live. */
export interface ListingSlot {
  source: ListingSlotSource;
  durationDays: number;
  /** The entitlement row; `null` only for the approval fallback of a listing that holds none (see `attachedListingSlot`). */
  entitlementId: string | null;
  /**
   * The moment the slot runs out when that is the plan's, not a count of days from now: a `subscription` slot lasts to the end of the
   * period (S4.6), so a listing it backs is dated to it. `null` for every other source, which is dated `now + durationDays`.
   */
  endsAt: Date | null;
}

/** The listing facts a slot needs. The door re-reads category and purpose from the listing row itself. */
export interface SlotListing {
  id: string;
  owner_id: string;
  purpose: 'sale' | 'rent';
}

export interface BoostEntitlement {
  entitlementId: string;
  source: EntitlementSourceValue;
  /** `null` for a refresh. */
  durationDays: number | null;
}

export interface EntitlementRow {
  id: string;
  kind: EntitlementKindValue;
  category: EntitlementCategory | null;
  purpose: EntitlementPurpose | null;
  duration_days: number | null;
  source: EntitlementSourceValue;
  status: EntitlementStatusValue;
  consumed_by_listing_id: string | null;
  listing_title: string | null;
  consumed_at: string | null;
  valid_until: string | null;
  created_at: string;
  order_reference: string | null;
}

export interface LedgerRow {
  id: string;
  entitlement_id: string;
  event: 'granted' | 'consumed' | 'released' | 'expired' | 'revoked';
  actor_id: string | null;
  actor_name: string | null;
  listing_id: string | null;
  at: string;
  note: string | null;
  kind: EntitlementKindValue;
  source: EntitlementSourceValue;
}

export interface GrantInput {
  userId: string;
  kind: EntitlementKindValue;
  /** A listing slot only; omitted means any. */
  category?: EntitlementCategory | null;
  purpose?: EntitlementPurpose | null;
  /** Required for every kind except `refresh`. */
  durationDays?: number | null;
  /** Units to mint, 1 to 50. */
  quantity?: number;
  /** The last moment the stock can be spent; omitted means it does not run out. */
  validUntil?: Date | null;
  /** Why. Written to the ledger and the audit log. */
  note: string;
}

// ---------------------------------------------------------------------------------------------------------------------
// Plumbing
// ---------------------------------------------------------------------------------------------------------------------

const BARE_CODE = /^[a-z][a-z0-9_]{2,63}$/;
let savepoints = 0;

/**
 * Runs a door in a SAVEPOINT. A Postgres error aborts the whole transaction at the server, so without one a refusal the caller
 * means to handle (`listing_slot_unavailable`) would leave every later statement failing with `25P02`. The error that comes back is
 * a `DomainError` with the door's bare code; anything that is not a bare code (a driver failure) is rethrown as it was.
 */
export async function door<T>(tx: Tx, fn: () => Promise<T>): Promise<T> {
  const sp = `sp_entitlement_${savepoints++}`;
  await tx.$executeRawUnsafe(`SAVEPOINT ${sp}`);
  try {
    const out = await fn();
    await tx.$executeRawUnsafe(`RELEASE SAVEPOINT ${sp}`);
    return out;
  } catch (e) {
    await tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT ${sp}`);
    await tx.$executeRawUnsafe(`RELEASE SAVEPOINT ${sp}`);
    if (e instanceof DomainError) throw e;
    const code = extractPgMessage(e);
    if (BARE_CODE.test(code)) throw new DomainError(code);
    throw e;
  }
}

interface SlotRow {
  entitlement_id: string;
  source: EntitlementSourceValue;
  duration_days: number;
}

/** A subscription slot's end (its `valid_until`, kept equal to the subscription's `current_period_end`); `null` for any other source. */
async function slotEnd(tx: Tx, source: EntitlementSourceValue, entitlementId: string | null): Promise<Date | null> {
  if (source !== 'subscription' || !entitlementId) return null;
  // through a function: a moderator dates the listing at approval and cannot read another user's stock
  const rows = await tx.$queryRaw<{ valid_until: Date | null }[]>`SELECT public._entitlement_valid_until(${entitlementId}::uuid) AS valid_until`;
  return rows[0]?.valid_until ?? null;
}

async function freeWindowDays(tx: Tx): Promise<number> {
  const rows = await tx.$queryRaw<{ d: number }[]>`SELECT public._cfg('free_window_duration_days')::integer AS d`;
  return rows[0]?.d ?? DEFAULT_SLOT_DAYS;
}

// ---------------------------------------------------------------------------------------------------------------------
// Listing slots
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Takes one listing slot for `listing`, for the lister of that listing.
 *
 * Stock is spent first-in-first-out: the row that runs out soonest, then by source (credit, migration, grant, subscription, order),
 * then the oldest. It must match the listing's category and purpose (a slot with none set matches any). With nothing usable:
 * `billing_enforce` off mints a `grant` slot of `free_window_duration_days` and spends it (the rest of the code is identical, which
 * is the point of the gate); `billing_enforce` on throws `listing_slot_unavailable`, and the caller opens an order (S4.4).
 *
 * The listing must be one the caller owns and may still submit (`draft`, `rejected`, `expired`, `pending_payment`); the door locks its
 * row, so two submits of one listing cannot both pass (the second is `invalid_status`), and two listings competing for one slot
 * cannot both get it. A slot the listing held before (a renewal) is closed out.
 */
export async function consumeListingSlot(tx: Tx, listing: SlotListing): Promise<ListingSlot> {
  // permissions: n/a — internal seam, called by modules/listings after its own assertCan; the SQL door checks the caller owns the listing.
  return door(tx, async () => {
    const rows = await tx.$queryRaw<SlotRow[]>`
      SELECT entitlement_id, source, duration_days FROM public._consume_listing_slot(${listing.id}::uuid)`;
    const row = rows[0];
    if (!row) throw new DomainError('listing_slot_unavailable');
    return {
      source: row.source,
      durationDays: row.duration_days,
      entitlementId: row.entitlement_id,
      endsAt: await slotEnd(tx, row.source, row.entitlement_id),
    };
  });
}

/**
 * The slot already attached to `listingId` (read at approval, to set `expires_at`).
 *
 * A listing that holds none (it entered review before it could be given one: a listing the S2.3 move left in `pending_review`) is
 * dated by the free-window length rather than refused, so a moderator is never blocked by bookkeeping. `entitlementId` is `null` for
 * it. S4.4 gives a listing that waited in `pending_payment` its slot when the payment is confirmed, so it never takes this path.
 */
export async function attachedListingSlot(tx: Tx, listingId: string): Promise<ListingSlot> {
  // permissions: n/a — internal seam, called by modules/listings after its own assertCan; the SQL door admits the lister and staff.
  const rows = await tx.$queryRaw<SlotRow[]>`
    SELECT entitlement_id, source, duration_days FROM public._attached_listing_slot(${listingId}::uuid)`;
  const row = rows[0];
  if (row) {
    return { source: row.source, durationDays: row.duration_days, entitlementId: row.entitlement_id, endsAt: await slotEnd(tx, row.source, row.entitlement_id) };
  }
  return { source: 'grant', durationDays: await freeWindowDays(tx), entitlementId: null, endsAt: null };
}

/**
 * Hands the slot a listing holds back as a credit (decision Q3: credit, not cash). The slot is withdrawn and a `credit` entitlement of
 * the same category, purpose and duration is minted for the lister, which a resubmission spends before any other stock. A listing that
 * holds no slot has nothing to give back.
 *
 * Called when a moderator rejects a listing. A removal is not a rejection: the slot is not refunded (spec listing-lifecycle §1).
 */
export async function release(
  tx: Tx,
  input: { listingId: string; reason?: string },
): Promise<{ credited: boolean; creditId: string | null }> {
  // permissions: n/a — internal seam, called by modules/listings after its own assertCan; the SQL door admits the lister and staff.
  return door(tx, async () => {
    const reason = input.reason ?? 'listing_rejected';
    const rows = await tx.$queryRaw<{ credit_id: string }[]>`
      SELECT credit_id FROM public._release_listing_slot(${input.listingId}::uuid, ${reason}::text)`;
    const id = rows[0]?.credit_id ?? null;
    return { credited: id !== null, creditId: id };
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Boosts
// ---------------------------------------------------------------------------------------------------------------------

const BOOST_KIND = {
  premium: 'boost_premium',
  featured: 'boost_featured',
  refresh: 'refresh',
} as const satisfies Record<string, EntitlementKindValue>;

/**
 * Spends one boost or refresh entitlement on a listing the caller owns. Whether the listing may be boosted at all (its status, the
 * one-refresh-per-24-hours limit) is S4.5's rule and is asked before this. There is no free-window mint: a boost is only ever bought
 * or granted, so with none in stock this is `boost_unavailable`.
 */
export async function consumeBoost(
  tx: Tx,
  input: { kind: keyof typeof BOOST_KIND; listingId: string },
): Promise<BoostEntitlement> {
  // permissions: n/a — internal seam, called by S4.5's applyBoost after its own assertCan; the SQL door checks the caller owns the listing.
  const kind = BOOST_KIND[input.kind];
  if (!kind) throw new DomainError('invalid_input');
  return door(tx, async () => {
    const rows = await tx.$queryRaw<(Omit<SlotRow, 'duration_days'> & { duration_days: number | null })[]>`
      SELECT entitlement_id, source, duration_days FROM public._consume_boost(${kind}::"EntitlementKind", ${input.listingId}::uuid)`;
    const row = rows[0];
    if (!row) throw new DomainError('boost_unavailable');
    return { entitlementId: row.entitlement_id, source: row.source, durationDays: row.duration_days };
  });
}

// ---------------------------------------------------------------------------------------------------------------------
// Staff
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Admin and Finance mint stock for another user: goodwill, support, a make-good (matrix key `entitlement.grant`). The reason is
 * required and is written to the ledger of every row and to the audit log. Staff cannot grant to themselves (separation of duties:
 * the matrix refuses it, and so does the door) and cannot grant to another staff member, who could never spend it.
 */
export async function grant(tx: Tx, actor: Actor, input: GrantInput): Promise<{ ids: string[] }> {
  assertCan(actor, 'entitlement.grant', { ownerId: input.userId });
  return door(tx, async () => {
    const rows = await tx.$queryRaw<{ id: string }[]>`
      SELECT * FROM public._grant_entitlement(
        ${input.userId}::uuid, ${input.kind}::"EntitlementKind", ${input.category ?? null}::"ListingCategory",
        ${input.purpose ?? null}::"ListingPurpose", ${input.durationDays ?? null}::integer, ${input.quantity ?? 1}::integer,
        ${input.validUntil ?? null}::timestamptz, ${input.note}::text) AS g(id)`;
    return { ids: rows.map((r) => r.id) };
  });
}

/** The user's stock, newest first. Admin and Finance. */
export async function listUserEntitlements(tx: Tx, actor: Actor, input: { userId: string }): Promise<EntitlementRow[]> {
  assertCan(actor, 'entitlement.grant', { ownerId: input.userId });
  const rows = await tx.$queryRaw<EntitlementRow[]>`SELECT * FROM public._staff_user_entitlements(${input.userId}::uuid, 200)`;
  return rows.map((r) => ({
    ...r,
    consumed_at: r.consumed_at ? new Date(r.consumed_at).toISOString() : null,
    valid_until: r.valid_until ? new Date(r.valid_until).toISOString() : null,
    created_at: new Date(r.created_at).toISOString(),
  }));
}

/** What happened to the user's stock, newest first. Admin and Finance. */
export async function getUserEntitlementLedger(tx: Tx, actor: Actor, input: { userId: string; limit?: number }): Promise<LedgerRow[]> {
  assertCan(actor, 'entitlement.grant', { ownerId: input.userId });
  const rows = await tx.$queryRaw<LedgerRow[]>`
    SELECT * FROM public._staff_entitlement_ledger(${input.userId}::uuid, ${input.limit ?? 50}::integer)`;
  return rows.map((r) => ({ ...r, at: new Date(r.at).toISOString() }));
}

/**
 * The caller's own stock (row security narrows it to their rows). `available` stock that has not run out, grouped by what it is
 * for, is what the posting flow (S4.4) and the boost screens (S4.5) show.
 */
export async function listMyEntitlements(tx: Tx, actor: Actor): Promise<{ available: number; rows: Omit<EntitlementRow, 'listing_title' | 'order_reference'>[] }> {
  // permissions: n/a — row security returns only the caller's own rows.
  void actor;
  const raw = await tx.$queryRaw<Omit<EntitlementRow, 'listing_title' | 'order_reference'>[]>`
    SELECT id, kind::text AS kind, category::text AS category, purpose::text AS purpose, duration_days, source::text AS source,
           status::text AS status, consumed_by_listing_id, consumed_at, valid_until, created_at
      FROM public.entitlements ORDER BY created_at DESC, id LIMIT 200`;
  const rows = raw.map((r) => ({
    ...r,
    consumed_at: r.consumed_at ? new Date(r.consumed_at).toISOString() : null,
    valid_until: r.valid_until ? new Date(r.valid_until).toISOString() : null,
    created_at: new Date(r.created_at).toISOString(),
  }));
  const now = Date.now();
  const available = rows.filter((r) => r.status === 'available' && (!r.valid_until || new Date(r.valid_until).getTime() > now)).length;
  return { available, rows };
}

// ---------------------------------------------------------------------------------------------------------------------
// Expiry
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Unspent stock past its `valid_until` becomes `expired` (run by the `boost-expiry` cron since S4.5, which folded in the S4.3 job of its own). A consumed
 * row is left alone: the listing or boost it backs has its own clock. Returns how many rows moved.
 */
export async function expireDue(db: Pick<Tx, '$queryRaw'>): Promise<{ expired: number }> {
  // permissions: n/a — the cron connects as the service role; no request role can run `_expire_entitlements`.
  const rows = await db.$queryRaw<{ n: number }[]>`SELECT public._expire_entitlements() AS n`;
  return { expired: Number(rows[0]?.n ?? 0) };
}

// ---------------------------------------------------------------------------------------------------------------------
// Subscriptions (S4.6)
// ---------------------------------------------------------------------------------------------------------------------

/**
 * Does `profileId` hold an active subscription (Pro or Agency, decision D9)? Read by the auto-publish rule (spec
 * `listing-lifecycle.md` §2). An ACTIVE subscription only: a past_due one (a late payment, in grace) does not count, the same
 * rule as the member badge. Answered by SQL `_has_active_subscription`, which a lister and a moderator may both ask.
 */
export async function hasActiveSubscription(tx: Tx, profileId: string): Promise<boolean> {
  // permissions: n/a — internal seam, called by modules/listings after its own assertCan.
  const rows = await tx.$queryRaw<{ active: boolean }[]>`SELECT public._has_active_subscription(${profileId}::uuid) AS active`;
  return rows[0]?.active === true;
}
