/**
 * Inquiry ingestion and handling (implementation plan Stage 2, Phase 2.3).
 *
 * An Inquiry is the lightweight record of **what caused contact**. Every entry
 * point converges on one: a managed-listing dial tap, a Send Offer (Phase 2.7), a
 * find-me brief, and — here — an inbound phone call, WhatsApp, Telegram or
 * walk-in that an intake agent takes.
 *
 * This module is the **staff** half. The customer-facing half is
 * `public/inquiries.ts`, which calls the two `SECURITY DEFINER` RPCs
 * (`create_inquiry`, `create_find_me_request`) that mobile also calls; nothing
 * about identity or requirement creation is implemented twice.
 *
 *
 * ---------------------------------------------------------------------------
 * Four constraints shape every write below
 * ---------------------------------------------------------------------------
 * 1. **`ck_inquiry_handled` is biconditional**: `(handled_at IS NULL) = (outcome
 *    IS NULL)`. The two are always written in the same statement, never one and
 *    then the other.
 * 2. **`ck_inquiry_linked`** needs `requirement_id` whenever the outcome is
 *    `linked`, and **`ck_inquiry_requirement_has_customer`** needs a customer
 *    whenever there is a requirement. So resolving to `linked` means customer and
 *    requirement both, or nothing.
 * 3. **`fn_guard_backfill_only`** is attached to `inquiries`
 *    (`trg_backfill_only_inquiries`, migrations `20261002200000` /
 *    `20261002220000`). It raises `backfill_only_write` on a `created_at` more
 *    than a minute old, so nothing here ever sets `created_at` — which is also
 *    why `expireInquiries` stamps `handled_at = expires_at` rather than
 *    back-dating the row.
 * 4. **`trg_customer_merged_readonly_inquiry`** raises `customer_merged` on an
 *    insert or a `customer_id` update naming a merged customer. The checks here
 *    are for the error message, not for safety — the trigger is the safety.
 *
 * ---------------------------------------------------------------------------
 * Scope: an inquiry borrows its place, it does not own one
 * ---------------------------------------------------------------------------
 * `can('inquiry.handle', …)` wants a `cityId`, and an inquiry has one only when
 * it has a **listing** (through `listing.sub_city.city_id`). A phone call or a
 * walk-in has no listing at all, and `can()` is fail-closed, so a naive
 * `{ cityId: null }` would deny every scoped intake agent — the whole role the
 * action exists for.
 *
 * It does not need a new rule, because `logInboundInquiry` always creates or
 * finds the **customer** first, and Phase 2.2 already decided this exact
 * question for customers: `canReachCustomer` judges every (city, sub-city) the
 * customer is visible in, and falls back to `created_by_id` for a customer with
 * no place yet. So `canReachInquiry` is: judge the listing's place when there is
 * a listing, otherwise delegate to the customer's. The placeless fallback stays
 * one implementation, with one set of narrowing conditions, in
 * `domain/customers.ts`.
 *
 * ---------------------------------------------------------------------------
 * Removals deferred out of this phase (and why)
 * ---------------------------------------------------------------------------
 * stage-2.md §2.3 also removes most of `contact-attempts.ts` and all of
 * `property-requests.ts`. Both still have live call sites in modules this phase
 * does not touch, so deleting them now breaks the build with no replacement
 * caller — the same reasoning Phases 2.1 and 2.2 recorded for their own lists,
 * and the reason Stage 2 ships as one coordinated deploy with Stage 3.
 *
 *
 */

import { prisma, type ActivityType, type CallDisposition, type InquiryChannel } from '@Gezalink/database';

import { DomainError } from './errors';
import { assertCan, can, type Action, type Actor, type ResourceScope } from './permissions';
import {
  assertCanReachCustomer,
  canReachCustomer,
  customerFacts,
  findOrCreateCustomer,
  requireContactValue,
  type Db,
} from './customers';
import { DEFAULT_INTAKE_SLA_MINUTES, getIntakeSlaState, type IntakeSlaState } from './intake-queues';
import {
  createRequirementRow,
  requirementScope,
  type RequirementCriteriaInput,
} from './requirements';
import { validateCallLog } from '../call-disposition';

/**
 * Re-exported for the callers that reach criteria through this module. The
 * declaration is `domain/requirements.ts`'s — Phase 2.4 moved it there, with
 * the two `_*` wrappers, so the create path and the patch path share one type
 * and one SQL rulebook.
 */
export type { RequirementCriteriaInput };

/**
 * `inTx` as `customers.ts` has it: use the caller's transaction when given, open
 * one otherwise. Phase 2.4's `qualifyRequirement` composes with these, and the
 * `_*` core functions take **transaction-scoped** advisory locks — a second
 * transaction would release the lock between the halves.
 */
function inTx<T>(db: Db | undefined, fn: (tx: Db) => Promise<T>): Promise<T> {
  return db ? fn(db) : prisma.$transaction((tx) => fn(tx));
}

// ---------------------------------------------------------------------------
// Channels
// ---------------------------------------------------------------------------

/**
 * The channels an intake agent can log by hand. `contact_property`, `send_offer`
 * and `find_me` are excluded on purpose: those are produced by the entry-point
 * RPCs and `ck_inquiry_listing_channels` requires a listing for the first two, so
 * letting an agent assert one would be a way to file an inquiry nobody tapped.
 */
export const INBOUND_CHANNELS = ['phone_call', 'whatsapp', 'telegram', 'walk_in'] as const;
export type InboundChannel = (typeof INBOUND_CHANNELS)[number];

export function isInboundChannel(value: unknown): value is InboundChannel {
  return typeof value === 'string' && (INBOUND_CHANNELS as readonly string[]).includes(value);
}

// ---------------------------------------------------------------------------
// Facts and scope
// ---------------------------------------------------------------------------

export interface InquiryFacts {
  id: string;
  channel: InquiryChannel;
  listingId: string | null;
  customerId: string | null;
  requirementId: string | null;
  handledAt: Date | null;
  outcome: string | null;
  expiresAt: Date | null;
  /** From the listing's sub-city, when there is a listing. */
  cityId: string | null;
  subCityId: string | null;
}

/** Load an inquiry's authorization facts, or raise `inquiry_not_found`. */
export async function inquiryFacts(db: Db, inquiryId: string): Promise<InquiryFacts> {
  const row = await db.inquiry.findUnique({
    where: { id: inquiryId },
    select: {
      id: true,
      channel: true,
      listing_id: true,
      customer_id: true,
      requirement_id: true,
      handled_at: true,
      outcome: true,
      expires_at: true,
      listing: { select: { sub_city_id: true, sub_city: { select: { city_id: true } } } },
    },
  });
  if (!row) throw new DomainError('inquiry_not_found');

  return {
    id: row.id,
    channel: row.channel,
    listingId: row.listing_id,
    customerId: row.customer_id,
    requirementId: row.requirement_id,
    handledAt: row.handled_at,
    outcome: row.outcome,
    expiresAt: row.expires_at,
    cityId: row.listing?.sub_city.city_id ?? null,
    subCityId: row.listing?.sub_city_id ?? null,
  };
}

/**
 * True when the actor may perform `action` on this inquiry.
 *
 * A listing gives the inquiry its own place. Without one, the customer's places
 * decide, through Phase 2.2's `canReachCustomer` — including its
 * `created_by_id` fallback for a customer nobody has filed work for yet. An
 * inquiry with neither a listing nor a customer is unreachable, which is correct:
 * `ck_inquiry_listing_channels` guarantees the only such rows would be
 * hand-logged ones, and `logInboundInquiry` always resolves a customer.
 */
export async function canReachInquiry(
  db: Db,
  actor: Actor,
  action: Action,
  f: InquiryFacts,
): Promise<boolean> {
  if (f.listingId) {
    const scope: ResourceScope = { cityId: f.cityId, subCityId: f.subCityId };
    if (can(actor, action, scope)) return true;
  }
  if (f.customerId) {
    return canReachCustomer(actor, action, await customerFacts(db, f.customerId));
  }
  return false;
}

/** `canReachInquiry` or `FORBIDDEN`. */
export async function assertCanReachInquiry(
  db: Db,
  actor: Actor,
  action: Action,
  f: InquiryFacts,
): Promise<void> {
  if (!(await canReachInquiry(db, actor, action, f))) assertCan(actor, action, {});
}

/**
 * A listing's place. An inquiry ABOUT a listing is an inquiry in that listing's
 * city, whoever is on the phone — so this, not the customer's places, is what
 * `inquiry.handle` and `requirement.create` are judged on when a listing is
 * named. Without it an intake agent scoped to one city could file work about a
 * listing in another, because a brand-new customer has no place of their own yet
 * and `canReachCustomer`'s `created_by_id` fallback would grant it.
 */
async function listingScope(db: Db, listingId: string): Promise<ResourceScope> {
  const row = await db.listing.findUnique({
    where: { id: listingId },
    select: { sub_city_id: true, sub_city: { select: { city_id: true } } },
  });
  if (!row) throw new DomainError('listing_not_found');
  return { cityId: row.sub_city.city_id, subCityId: row.sub_city_id };
}

/** An inquiry already resolved is never re-resolved: the first answer is the record. */
function assertOpen(f: InquiryFacts): void {
  if (f.handledAt !== null || f.outcome !== null) {
    throw new DomainError('inquiry_already_handled', {
      detail: `inquiry ${f.id} was handled at ${f.handledAt?.toISOString()} as ${f.outcome}`,
    });
  }
}

// ---------------------------------------------------------------------------
// Requirements an inquiry produces
// ---------------------------------------------------------------------------
// The criteria-seeded half (`_create_requirement`, the `RequirementCriteriaInput`
// shape) moved to `domain/requirements.ts` in Phase 2.4, so the create path and
// `updateRequirementCriteria` share one rulebook. Only the listing-seeded
// sibling is inquiry-specific — it takes an `InquiryChannel`.

/** `_find_or_create_requirement` — the listing-seeded sibling (D5's attach rule). */
async function findOrCreateRequirementForListing(
  tx: Db,
  customerId: string,
  listingId: string,
  channel: InquiryChannel,
  actor: Pick<Actor, 'id'>,
): Promise<string> {
  const rows = await tx.$queryRaw<Array<{ id: string | null }>>`
    SELECT public._find_or_create_requirement(
      ${customerId}::uuid,
      ${listingId}::uuid,
      ${channel}::public."InquiryChannel",
      ${actor.id}::uuid
    ) AS id`;
  const id = rows[0]?.id ?? null;
  if (!id) throw new DomainError('requirement_not_created');
  return id;
}

// ---------------------------------------------------------------------------
// Inbound capture
// ---------------------------------------------------------------------------

export interface LogInboundInquiryInput {
  channel: InboundChannel;
  /** At least one of these. Normalized to the stored form before anything is written. */
  phone?: string | null;
  whatsapp?: string | null;
  telegram?: string | null;
  email?: string | null;
  name?: string | null;
  /** When the caller is ringing about a specific listing. */
  listingId?: string | null;
  /** When the agent already knows what the caller wants. */
  criteria?: RequirementCriteriaInput | null;
  /** Logged as an `activities` `call` row when a disposition is given. */
  disposition?: CallDisposition | null;
  note?: string | null;
}

export interface LogInboundInquiryResult {
  inquiryId: string;
  customerId: string;
  requirementId: string | null;
  activityId: string | null;
}

/**
 * An intake agent takes a call, a WhatsApp message, a Telegram message or a
 * walk-in.
 *
 * One transaction, because the three writes are one fact: the customer, the
 * requirement and the inquiry have to land together or not at all, and
 * `_find_or_create_customer`'s advisory locks are transaction-scoped — a second
 * transaction would release the lock between the halves and let two agents
 * taking calls from the same number create two customers.
 *
 * It creates the requirement whenever it can (a listing, or criteria), rather
 * than leaving that to a second step. A customer with no requirement yet has no
 * place, and is therefore reachable only by whoever captured them
 * (`canReachCustomer`'s fallback, `runbook.md` §Phase 2.2) — so an agent who
 * logged a call and then went home would have made that customer unworkable by
 * their colleagues. Filing the requirement is what opens them to the city.
 */
export async function logInboundInquiry(
  input: LogInboundInquiryInput,
  actor: Actor,
  db?: Db,
): Promise<LogInboundInquiryResult> {
  if (!isInboundChannel(input.channel)) {
    throw new DomainError('invalid_input', { detail: `channel ${String(input.channel)} is not an inbound channel` });
  }

  // Normalized here as well as in SQL so a bad value is a field error on the
  // form rather than a refusal from three frames down. `requireContactValue`
  // raises `invalid_phone` / `invalid_email` / `invalid_telegram`; a value that
  // was supplied and does not normalize is never silently dropped, because a
  // dropped key forks one person into several customers.
  const phone = input.phone ? requireContactValue('phone', input.phone) : null;
  const whatsapp = input.whatsapp ? requireContactValue('phone', input.whatsapp) : null;
  const telegram = input.telegram ? requireContactValue('telegram', input.telegram) : null;
  const email = input.email ? requireContactValue('email', input.email) : null;
  if (!phone && !whatsapp && !telegram && !email) throw new DomainError('contact_required');

  const name = input.name?.trim() || null;

  // A call log has its own rules, kept in `call-disposition.ts` (§2.5 keeps that
  // module): `connected` demands a note saying what was agreed.
  let disposition: CallDisposition | null = null;
  let callNote: string | null = null;
  if (input.disposition != null) {
    const check = validateCallLog({ disposition: input.disposition, note: input.note });
    if (!check.ok) throw new DomainError('invalid_input', { detail: check.message });
    disposition = check.disposition;
    callNote = check.note;
  }

  return inTx(db, async (tx) => {
    const customerId = await findOrCreateCustomer(tx, { phone, whatsapp, telegram, email, fullName: name }, actor);

    // The per-row grant, inside the write transaction, on facts loaded there.
    const facts = await customerFacts(tx, customerId);
    assertCanReachCustomer(actor, 'inquiry.handle', facts);
    assertCanReachCustomer(actor, 'customer.create', facts);

    let requirementId: string | null = null;
    if (input.listingId) {
      // The listing's own city, not the customer's places: see `listingScope`.
      assertCan(actor, 'inquiry.handle', await listingScope(tx, input.listingId));
      requirementId = await findOrCreateRequirementForListing(tx, customerId, input.listingId, input.channel, actor);
    } else if (input.criteria) {
      requirementId = await createRequirementRow(tx, customerId, input.criteria, actor);
    }

    // Authorized on the requirement that was actually created, after the write
    // rather than before it. The city a criteria-only brief lands in follows
    // `_create_requirement`'s single-active-city rule, and resolving that here
    // too would be a second implementation of it — the thing deviation 4 exists
    // to avoid. A refusal raises, and the enclosing transaction rolls the
    // requirement back, so nothing is left behind.
    if (requirementId) {
      assertCan(actor, 'requirement.create', await requirementScope(tx, requirementId));
    }

    // `linked` needs the requirement (ck_inquiry_linked); without one the inquiry
    // stays open for whoever picks it up next.
    const resolved = requirementId !== null;
    const inquiry = await tx.inquiry.create({
      data: {
        channel: input.channel,
        listing_id: input.listingId ?? null,
        customer_id: customerId,
        requirement_id: requirementId,
        contact_value: phone ?? whatsapp ?? telegram ?? email,
        contact_name: name,
        message: input.note?.trim() || null,
        handled_at: resolved ? new Date() : null,
        handled_by_id: resolved ? actor.id : null,
        outcome: resolved ? 'linked' : null,
      },
      select: { id: true },
    });

    let activityId: string | null = null;
    if (disposition) {
      const activity = await tx.activity.create({
        data: {
          customer_id: customerId,
          requirement_id: requirementId,
          inquiry_id: inquiry.id,
          listing_id: input.listingId ?? null,
          type: 'call' satisfies ActivityType,
          direction: 'inbound',
          disposition,
          body: callNote,
          actor_id: actor.id,
        },
        select: { id: true },
      });
      activityId = activity.id;
    }

    return { inquiryId: inquiry.id, customerId, requirementId, activityId };
  });
}

// ---------------------------------------------------------------------------
// Resolution
// ---------------------------------------------------------------------------

export interface LinkInquiryCustomer {
  customerId?: string | null;
  phone?: string | null;
  whatsapp?: string | null;
  telegram?: string | null;
  email?: string | null;
  name?: string | null;
}

export interface LinkInquiryTarget {
  /** An existing requirement of that customer. */
  requirementId?: string | null;
  /** Or a new one, from criteria. Ignored when `requirementId` is given. */
  criteria?: RequirementCriteriaInput | null;
}

export interface LinkInquiryResult {
  inquiryId: string;
  customerId: string;
  requirementId: string;
  shortlisted: boolean;
}

/**
 *
 */
export async function linkInquiry(
  inquiryId: string,
  who: LinkInquiryCustomer,
  target: LinkInquiryTarget,
  actor: Actor,
  db?: Db,
): Promise<LinkInquiryResult> {
  const phone = who.phone ? requireContactValue('phone', who.phone) : null;
  const whatsapp = who.whatsapp ? requireContactValue('phone', who.whatsapp) : null;
  const telegram = who.telegram ? requireContactValue('telegram', who.telegram) : null;
  const email = who.email ? requireContactValue('email', who.email) : null;

  return inTx(db, async (tx) => {
    const facts = await inquiryFacts(tx, inquiryId);
    await assertCanReachInquiry(tx, actor, 'inquiry.handle', facts);
    assertOpen(facts);

    // Who. An id if the agent picked an existing customer, otherwise the contact
    // they took on the call — through the same find-or-create the entry-point
    // RPCs use, so the dedup rule has one implementation (D7).
    let customerId = who.customerId ?? facts.customerId ?? null;
    if (!customerId) {
      if (!phone && !whatsapp && !telegram && !email) throw new DomainError('contact_required');
      customerId = await findOrCreateCustomer(
        tx,
        { phone, whatsapp, telegram, email, fullName: who.name?.trim() || null },
        actor,
      );
    }

    const customer = await customerFacts(tx, customerId);
    assertCanReachCustomer(actor, 'inquiry.handle', customer);
    if (customer.mergedIntoId) {
      throw new DomainError('customer_merged', {
        detail: `customer ${customerId} was merged into ${customer.mergedIntoId}`,
      });
    }

    // What. An existing requirement must belong to this customer: the composite
    // `fk_inquiry_requirement` would refuse it anyway, but as an opaque FK error
    // rather than something the UI can act on.
    let requirementId = target.requirementId ?? null;
    if (requirementId) {
      const owned = await tx.propertyRequirement.findFirst({
        where: { id: requirementId, customer_id: customerId },
        select: { id: true },
      });
      if (!owned) throw new DomainError('requirement_customer_mismatch');
    } else if (facts.listingId) {
      requirementId = await findOrCreateRequirementForListing(
        tx,
        customerId,
        facts.listingId,
        facts.channel,
        actor,
      );
    } else if (target.criteria) {
      requirementId = await createRequirementRow(tx, customerId, target.criteria, actor);
      assertCan(actor, 'requirement.create', await requirementScope(tx, requirementId));
    } else {
      throw new DomainError('requirement_required');
    }

    // The shortlist row. `_find_or_create_requirement` already upserted it for the
    // listing branch; this covers the "existing requirement + listing" case,
    // which it never saw.
    let shortlisted = false;
    if (facts.listingId) {
      // `shortlist.write` is status-qualified for intake ("scope while
      // new/qualifying"), so it needs the REQUIREMENT's scope; a customer-shaped
      // one carries no status and is denied outright.
      assertCan(actor, 'shortlist.write', await requirementScope(tx, requirementId));
      await tx.requirementListing.upsert({
        where: { requirement_id_listing_id: { requirement_id: requirementId, listing_id: facts.listingId } },
        create: {
          requirement_id: requirementId,
          listing_id: facts.listingId,
          status: 'interested',
          source: 'inquiry',
          added_by_id: actor.id,
        },
        // Only ever a promotion: a listing the customer already rejected or that
        // went unavailable is not re-opened by a second inquiry about it.
        update: { status: 'interested' },
      });
      shortlisted = true;
    }

    await tx.inquiry.update({
      where: { id: inquiryId },
      data: {
        customer_id: customerId,
        requirement_id: requirementId,
        handled_at: new Date(),
        handled_by_id: actor.id,
        outcome: 'linked',
      },
    });

    return { inquiryId, customerId, requirementId, shortlisted };
  });
}

/**
 *
 */
export async function markInquiryUnreachable(
  inquiryId: string,
  note: string,
  actor: Actor,
  db?: Db,
): Promise<{ id: string }> {
  return resolveInquiry(inquiryId, 'unreachable', note, actor, db);
}

/** Not a real customer. Same shape; the note explains what it was. */
export async function markInquirySpam(
  inquiryId: string,
  note: string,
  actor: Actor,
  db?: Db,
): Promise<{ id: string }> {
  return resolveInquiry(inquiryId, 'spam', note, actor, db);
}

async function resolveInquiry(
  inquiryId: string,
  outcome: 'unreachable' | 'spam',
  note: string,
  actor: Actor,
  db?: Db,
): Promise<{ id: string }> {
  const trimmed = note?.trim() || null;
  if (!trimmed) throw new DomainError('reason_required');

  return inTx(db, async (tx) => {
    const facts = await inquiryFacts(tx, inquiryId);
    await assertCanReachInquiry(tx, actor, 'inquiry.handle', facts);
    assertOpen(facts);

    await tx.inquiry.update({
      where: { id: inquiryId },
      // One statement: ck_inquiry_handled is biconditional.
      data: { handled_at: new Date(), handled_by_id: actor.id, outcome, outcome_note: trimmed },
    });
    return { id: inquiryId };
  });
}

// ---------------------------------------------------------------------------
// Cron body
// ---------------------------------------------------------------------------

export interface ExpireInquiriesResult {
  expired: number;
}

/**
 * Sweep guest dial taps nobody answered within the TTL, so the intake inbox only
 * ever shows live ones. The rows are kept, not deleted — the leakage-analytics
 * reports read them, and "we never got to it" is itself a fact worth having.
 *
 * `handled_at` is the moment the window closed rather than the moment the sweep
 * ran, so a late cron does not make an inquiry look like it was worked on time.
 * `handled_by_id` stays NULL, which is what marks a system resolution.
 *
 * Phase 2.9 renames the job (`contact-attempt-expiry` -> `inquiry-expiry`, lock
 * id 2009 kept) and points it here; this function is the body so that rename is a
 * rename rather than a rewrite.
 */
export async function expireInquiries(db: Db = prisma): Promise<ExpireInquiriesResult> {
  const rows = await db.$queryRaw<Array<{ count: bigint }>>`
    WITH upd AS (
      UPDATE public.inquiries
         SET handled_at = expires_at, outcome = 'expired'
       WHERE handled_at IS NULL
         AND outcome IS NULL
         AND expires_at IS NOT NULL
         AND expires_at < now()
      RETURNING 1
    )
    SELECT count(*)::bigint AS count FROM upd`;
  return { expired: Number(rows[0]?.count ?? 0) };
}

// ---------------------------------------------------------------------------
// Read model: one inquiry
// ---------------------------------------------------------------------------

/** What the inquiry handler shows about the listing, and seeds a new requirement from. */
export interface InquiryListingCard {
  id: string;
  title: string;
  price: string;
  purpose: string;
  propertyType: string;
  subCityId: string;
  subCity: string;
  city: string;
  /** `listing_source` / managed tier, so the agent knows what GezaLink is a party to. */
  isHighValue: boolean;
  brokerName: string | null;
  media: Array<{ storage_url: string; watermarked_url: string | null }>;
}

export interface InquiryDetail {
  id: string;
  channel: InquiryChannel;
  createdAt: Date;
  expiresAt: Date | null;
  ageMinutes: number;
  sla: IntakeSlaState;
  /** The customer's own words, from the form. */
  message: string | null;
  /**
   * The contact the inquiry carries (a guest dial tap usually has none — that is
   * the anti-leakage rule working). Unmasked, because `inquiry.handle` gates the
   * whole read: whoever may see this screen is the person who has to dial it.
   */
  contact: string | null;
  contactName: string | null;
  /** Who raised it, as far as the system knows. Never an IP or a raw device id. */
  submitter: { signedIn: boolean; name: string | null; deviceTag: string | null };
  listing: InquiryListingCard | null;
  customer: { id: string; fullName: string | null } | null;
  requirementId: string | null;
  /** Null while open. */
  handled: { at: Date; outcome: string; note: string | null; byName: string | null } | null;
}

/**
 * One inquiry, for `/admin/intake/inquiries/[id]`.
 *
 * Authorized as `inquiry.handle` through `canReachInquiry` — the same question
 * `linkInquiry` asks before it writes, so a screen that renders is a screen whose
 * buttons will work. An out-of-scope inquiry is `inquiry_not_found`'s sibling
 * `forbidden`, not a partial render.
 *
 * A handled inquiry is still readable: an agent following a link from an old
 * notification should see "linked to <requirement>", not a 404.
 */
export async function getInquiryDetail(inquiryId: string, actor: Actor, db: Db = prisma): Promise<InquiryDetail> {
  const facts = await inquiryFacts(db, inquiryId);
  await assertCanReachInquiry(db, actor, 'inquiry.handle', facts);

  const row = await db.inquiry.findUnique({
    where: { id: inquiryId },
    select: {
      id: true,
      channel: true,
      created_at: true,
      expires_at: true,
      message: true,
      contact_value: true,
      contact_name: true,
      device_id: true,
      requirement_id: true,
      handled_at: true,
      outcome: true,
      outcome_note: true,
      handled_by: { select: { full_name: true } },
      profile: { select: { id: true, full_name: true } },
      customer: { select: { id: true, full_name: true } },
      listing: {
        select: {
          id: true,
          title: true,
          price: true,
          purpose: true,
          property_type: true,
          is_high_value: true,
          sub_city_id: true,
          sub_city: { select: { name: true, city: { select: { name: true } } } },
          local_broker: { select: { profile: { select: { full_name: true } } } },
          media: {
            where: { media_type: 'image' },
            orderBy: { sort_order: 'asc' },
            take: 4,
            select: { storage_url: true, watermarked_url: true },
          },
        },
      },
    },
  });
  if (!row) throw new DomainError('inquiry_not_found');

  const config = await db.systemConfiguration.findFirst({
    orderBy: { created_at: 'desc' },
    select: { intake_sla_minutes: true },
  });
  const now = new Date();

  return {
    id: row.id,
    channel: row.channel,
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    ageMinutes: Math.max(0, Math.round((now.getTime() - row.created_at.getTime()) / 60_000)),
    sla: getIntakeSlaState(
      { kind: 'inquiry', createdAt: row.created_at, expiresAt: row.expires_at },
      { slaMinutes: config?.intake_sla_minutes ?? DEFAULT_INTAKE_SLA_MINUTES, now },
    ),
    message: row.message,
    // `assertCanReachInquiry` has passed, so this actor handles this inquiry and
    // the number is theirs to dial.
    contact: row.contact_value,
    contactName: row.contact_name,
    submitter: {
      signedIn: row.profile !== null,
      name: row.profile?.full_name ?? null,
      deviceTag: row.device_id ? row.device_id.slice(-4).toUpperCase() : null,
    },
    listing: row.listing
      ? {
          id: row.listing.id,
          title: row.listing.title,
          price: row.listing.price.toString(),
          purpose: row.listing.purpose,
          propertyType: row.listing.property_type,
          subCityId: row.listing.sub_city_id,
          subCity: row.listing.sub_city.name,
          city: row.listing.sub_city.city.name,
          isHighValue: row.listing.is_high_value,
          brokerName: row.listing.local_broker?.profile.full_name ?? null,
          media: row.listing.media,
        }
      : null,
    customer: row.customer ? { id: row.customer.id, fullName: row.customer.full_name } : null,
    requirementId: row.requirement_id,
    handled:
      row.handled_at && row.outcome
        ? { at: row.handled_at, outcome: row.outcome, note: row.outcome_note, byName: row.handled_by?.full_name ?? null }
        : null,
  };
}
