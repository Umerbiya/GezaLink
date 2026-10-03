/**
 * Customer operations (implementation plan Stage 2, Phase 2.2).
 *
 * The canonical person record, and every write and read of it. Replaces
 * `customer-identity.ts` (resolution), `customer-identity-keys.ts`
 * (normalization) and `customer-cases.ts` (the 360 read model) — see "Removals
 * deferred" at the foot of this header for why those three files still exist.
 *
 * ---------------------------------------------------------------------------
 * The three properties that make this different from what it replaces
 * ---------------------------------------------------------------------------
 * 1. **It never fails soft.** `resolveCustomerIdentity` returned `null` on any
 *    error and every caller treated that as "no identity — carry on", so a
 *    broken resolver was indistinguishable from a genuinely unidentified guest
 *    (`workflow_diagnosis.md` §6.5). Every function here raises: a `DomainError`
 *    with a bare wire code, or the SQL core's own `RAISE EXCEPTION`.
 * 2. **One number belongs to one customer** (D7). The key space is in the
 *    database: `uq_customer_contact_kind_value` is unique on `(kind, value)`
 *    ACROSS customers, and WhatsApp is `is_whatsapp` on a phone row rather than
 *    a kind of its own. Nothing here can create the old `phone +2519…` /
 *    `whatsapp +2519…` fork.
 * 3. **Linking a guest's history to a profile needs a VERIFIED contact.**
 *    `adopt_guest_activity` matched on the last nine digits of an unverified
 *    phone (§6.6). `linkCustomerToProfile` wraps `_link_customer_profile`, which
 *    reads `ba_user.phoneNumberVerified` / `emailVerified` and nothing else.
 *
 * ---------------------------------------------------------------------------
 * Where the work happens: SQL core, or here
 * ---------------------------------------------------------------------------
 * | Operation | Implementation | Why |
 * |---|---|---|
 * | find-or-create, profile link | SQL `_find_or_create_customer` / `_link_customer_profile` | Serialized per key by `pg_advisory_xact_lock`, and the consumer RPCs (Phase 2.3/2.7) call the same functions. Two implementations of the dedup rule is the defect, not the cost |
 * | status | SQL `_transition_customer` | `trg_customer_transition_guard` (Phase 1.6) rejects any other writer of `customers.status` |
 * | name / preferences / contacts / merge | here, in one Prisma transaction | No consumer RPC performs them; they are staff operations with an `audit_logs` row and a permission cell each |
 *
 * Every write runs as `service_role` (the portal's Prisma posture) with the
 * actor passed **explicitly** as `p_actor` — Stage 2 architecture rule 2. These
 * functions are not reachable from mobile: `EXECUTE` on every `_*` function is
 * `service_role` only.
 *
 * ---------------------------------------------------------------------------
 * Normalization is byte-identical to the SQL, deliberately
 * ---------------------------------------------------------------------------
 * `normalizeContactValue` reproduces `_find_or_create_customer`'s normalization
 * exactly, including the parts that look like mistakes:
 *
 * - **`btrim(x)` strips ASCII spaces only**, not tabs or newlines — so this
 *   module's `btrimSpaces` does too. Using JS `.trim()` here would accept
 *   `"a@b.c\t"`, normalize it to a value with a tab in it, and store a key the
 *   SQL path can never match.
 * - **Phone goes through `core-sdk`'s `normalizeEthiopianPhone`**, the declared
 *   reference implementation of SQL `_normalize_phone`
 *   (`packages/core-sdk/src/__fixtures__/msisdn.json` asserts the two agree from
 *   both sides). Not `public/auth-core.ts#normalizePhone`, which accepts
 *   non-Ethiopian numbers the `ck_phone_normalized` CHECK rejects.
 * - **A key that was supplied but does not normalize raises**
 *   (`invalid_phone` / `invalid_email` / `invalid_telegram`) rather than being
 *   dropped. A silently dropped key forks one person into several customers,
 *   which is the whole failure this module exists to prevent.
 *
 * ---------------------------------------------------------------------------
 * Scope: a customer has no city of its own
 * ---------------------------------------------------------------------------
 * `can('customer.read', …)` wants a `cityId`, and a customer does not have one —
 * their *requirements* and *inquiries* do, and those can span cities. So
 * `customerPlaces()` loads every (city, sub-city) the customer is visible in and
 * the decision is "does any one of them grant", with `scope_limited` reported on
 * the read model when some rows fell outside. That is the same answer
 * `getCustomerCaseSummary` gave, now derived from the one matrix.
 *
 * A customer with **no place at all** — captured on a phone call before any
 * requirement exists — is reachable by a city-scoped role only when they created
 * it (`created_by_id`). A placeless customer is nobody's filed work yet, and
 * granting every in-city agent access to it would be a wider read than the
 * document's `scope`. Creating the requirement (Phase 2.4) is what opens it to
 * the rest of the city. Recorded in `runbook.md` §Phase 2.2.
 *
 * ---------------------------------------------------------------------------
 * Removals deferred out of this phase (and why)
 * ---------------------------------------------------------------------------
 * stage-2.md §2.2 deletes four files here. Three of them still have live call
 * sites in modules this phase does not touch, so deleting them now breaks the
 * build with no replacement caller — the same reasoning Phase 2.1 recorded for
 * its own removal list:
 *
 * | File | Live callers | Removed by |
 * |---|---|---|
 * | `customer-identity.ts`, `customer-identity-keys.ts` | `property-requests.ts`, `contact-attempts.ts`, `customer-cases.ts`, `callbacks.ts`, `offers.ts` (Phase 2.3 removed the two `public/*` callers) | 2.4 / 2.5 / 2.7 / Stage 3.4 |
 * | `customer-cases.ts` | six portal pages + four components, through the `index.ts` barrel | Stage 3.4, which replaces those pages |
 * | `contact-attempts.ts#captureCustomerContact / updateCustomerPreferences / matchContactAttempt` | `ContactAttemptDetail.tsx`, `ContactAttemptQueue.tsx`, `LeadQualification.tsx` | Stage 3.2 (Phase 2.3 left these: the components are Stage 3.2's) |
 *
 * `public/adoption-sync.ts` **is** deleted in this phase: its one caller
 * (`apps/portal/lib/sync/orchestrator.ts`) is replaced by the sign-in hook in
 * `auth-server.ts`, which calls `linkCustomerToProfile`.
 *
 * Likewise `customer-identity.test.ts` / `customer-identity-keys.test.ts` stay
 * until the modules they cover go; `customers.test.ts` and `customers.db.test.ts`
 * are additions, not replacements, until then.
 */

import { prisma, Prisma, type ContactKind, type CustomerStatus, type CustomerContactChannel, type PreferredLanguage } from '@Gezalink/database';
import { normalizeEthiopianPhone } from '@Gezalink/core-sdk';

import { DomainError } from './errors';
import { assertCan, assertCouldAct, can, type Action, type Actor, type ResourceScope } from './permissions';

/** Either the client or an open transaction — every function here accepts both. */
export type Db = Prisma.TransactionClient | typeof prisma;

// ---------------------------------------------------------------------------
// Normalization
// ---------------------------------------------------------------------------

/** `btrim(x)` — ASCII space only. See the header; this divergence from `.trim()` is the point. */
function btrimSpaces(raw: string): string {
  return raw.replace(/^ +/, '').replace(/ +$/, '');
}

/** Postgres `[^@[:space:]]`, spelled out: `[:space:]` is these six characters. */
const EMAIL_SHAPE = /^[^@ \t\n\v\f\r]+@[^@ \t\n\v\f\r]+\.[^@ \t\n\v\f\r]+$/;
/** `_find_or_create_customer`'s telegram rule, verbatim. */
const TELEGRAM_SHAPE = /^[a-z0-9_]{2,64}$/;

export const CONTACT_KINDS = ['phone', 'email', 'telegram'] as const;

/**
 * The stored form of a contact value, or `null` when the input is not one of
 * that kind. Same output as `_find_or_create_customer` for every input.
 */
export function normalizeContactValue(kind: ContactKind, raw: string | null | undefined): string | null {
  if (raw == null) return null;
  switch (kind) {
    case 'phone':
      return normalizeEthiopianPhone(raw);
    case 'email': {
      const v = btrimSpaces(raw).toLowerCase();
      return v !== '' && EMAIL_SHAPE.test(v) ? v : null;
    }
    case 'telegram': {
      const v = btrimSpaces(raw).replace(/^@+/, '').toLowerCase();
      return v !== '' && TELEGRAM_SHAPE.test(v) ? v : null;
    }
    default:
      return null;
  }
}

/** True when the caller supplied *something* for this field. */
function supplied(raw: string | null | undefined): boolean {
  return raw != null && btrimSpaces(raw) !== '';
}

const INVALID_CODE: Record<ContactKind, string> = {
  phone: 'invalid_phone',
  email: 'invalid_email',
  telegram: 'invalid_telegram',
};

/**
 * Normalize, or raise the same code the SQL raises. A value that was given but
 * does not normalize is an error, never a dropped key.
 */
export function requireContactValue(kind: ContactKind, raw: string | null | undefined): string {
  const value = normalizeContactValue(kind, raw);
  if (value === null) throw new DomainError(INVALID_CODE[kind]);
  return value;
}

/** Normalize an optional key: absent stays absent, present-but-bad raises. */
function optionalContactValue(kind: ContactKind, raw: string | null | undefined): string | null {
  if (!supplied(raw)) return null;
  return requireContactValue(kind, raw);
}

// ---------------------------------------------------------------------------
// Scope
// ---------------------------------------------------------------------------

/** One (city, sub-city) the customer is visible in, from a requirement or an inquiry's listing. */
export interface CustomerPlace {
  cityId: string | null;
  subCityId: string | null;
}

/** The facts `can()` needs about a customer, loaded once per operation. */
export interface CustomerFacts {
  id: string;
  profileId: string | null;
  status: CustomerStatus;
  mergedIntoId: string | null;
  createdById: string | null;
  places: CustomerPlace[];
  /** `current_advisor_id` of each of the customer's requirements. */
  advisorIds: string[];
}

/**
 * Load the authorization facts for a customer, or raise `customer_not_found`.
 *
 * The inquiry leg matters as much as the requirement leg: between "the phone
 * rang" and "a requirement was filed" the requirement does not exist yet, and
 * the inquiry's listing is the only thing that says which city this is.
 */
export async function customerFacts(db: Db, customerId: string): Promise<CustomerFacts> {
  const row = await db.customer.findUnique({
    where: { id: customerId },
    select: {
      id: true,
      profile_id: true,
      status: true,
      merged_into_id: true,
      created_by_id: true,
      requirements: {
        select: { city_id: true, primary_sub_city_id: true, current_advisor_id: true },
      },
      inquiries: {
        where: { listing_id: { not: null } },
        select: { listing: { select: { sub_city_id: true, sub_city: { select: { city_id: true } } } } },
      },
    },
  });
  if (!row) throw new DomainError('customer_not_found');

  const places: CustomerPlace[] = [];
  const seen = new Set<string>();
  const add = (cityId: string | null, subCityId: string | null) => {
    const key = `${cityId ?? ''}:${subCityId ?? ''}`;
    if (seen.has(key)) return;
    seen.add(key);
    places.push({ cityId, subCityId });
  };
  for (const r of row.requirements) add(r.city_id, r.primary_sub_city_id);
  for (const i of row.inquiries) add(i.listing?.sub_city.city_id ?? null, i.listing?.sub_city_id ?? null);

  return {
    id: row.id,
    profileId: row.profile_id,
    status: row.status,
    mergedIntoId: row.merged_into_id,
    createdById: row.created_by_id,
    places,
    advisorIds: row.requirements.map((r) => r.current_advisor_id).filter((a): a is string => Boolean(a)),
  };
}

/**
 * Every `ResourceScope` this customer can be judged by.
 *
 * `currentAdvisorIds` and `customerProfileId` are on each one, because the
 * advisor and customer cells are about the person rather than the place. A
 * placeless customer yields one scope with no city, which denies every
 * city-scoped role — see the header.
 */
function customerScopes(f: CustomerFacts): ResourceScope[] {
  const common: ResourceScope = {
    currentAdvisorIds: f.advisorIds,
    customerProfileId: f.profileId,
  };
  if (f.places.length === 0) return [common];
  return f.places.map((p) => ({ ...common, cityId: p.cityId, subCityId: p.subCityId }));
}

/**
 * The (city, sub-city) pairs the actor's **own** role scope covers — used only by
 * the placeless-customer fallback below, never as a resource.
 */
function ownScopePlaces(actor: Actor): CustomerPlace[] {
  const cities = actor.cityIds ?? [];
  const subCities = actor.subCityIds ?? [];
  const out: CustomerPlace[] = [];
  for (const cityId of cities) out.push({ cityId, subCityId: subCities[0] ?? null });
  for (const subCityId of subCities) out.push({ cityId: cities[0] ?? null, subCityId });
  return out;
}

/** True when any of the customer's places grants `action`. */
export function canReachCustomer(actor: Actor, action: Action, f: CustomerFacts): boolean {
  if (customerScopes(f).some((scope) => can(actor, action, scope))) return true;

  // A customer nobody has filed work for yet stays reachable by whoever captured
  // them, so a phone call does not become unworkable before its requirement
  // exists. Narrow on three counts, each of them load-bearing:
  //   - only while the customer has NO place at all (once one exists, the matrix
  //     decides, or "whoever typed the name" would keep access forever, outside
  //     the city scope the document grants);
  //   - only for the one actor who created them, not their whole city;
  //   - only when the action would have been granted had the customer been filed
  //     in the actor's OWN scope — so `can()` still applies the role cell and the
  //     `revoked`/`blocked` rules, and this is never a way around either.
  if (f.places.length !== 0 || f.createdById === null || f.createdById !== actor.id) return false;
  const common: ResourceScope = { currentAdvisorIds: f.advisorIds, customerProfileId: f.profileId };
  return ownScopePlaces(actor).some((p) => can(actor, action, { ...common, cityId: p.cityId, subCityId: p.subCityId }));
}

/**
 * Would `action` be granted if the resource sat in the actor's OWN role scope?
 *
 * The question behind the placeless-customer fallback above, exported for the
 * queue readers that need the same answer as a *query filter* rather than a
 * per-row decision (`domain/intake-queues.ts`). A queue that widened its SQL to
 * include placeless customers for a role the matrix never grants would hand out
 * rows `canReachCustomer` then refuses one by one — the shape of defect §6.12.
 *
 * It is NOT an authorization: it says the role could act somewhere, not that it
 * may act here. `can()` on the real row is still the decision.
 */
export function grantsInOwnScope(actor: Actor, action: Action): boolean {
  return ownScopePlaces(actor).some((p) => can(actor, action, { cityId: p.cityId, subCityId: p.subCityId }));
}

/** `canReachCustomer` or `FORBIDDEN`. */
export function assertCanReachCustomer(actor: Actor, action: Action, f: CustomerFacts): void {
  if (!canReachCustomer(actor, action, f)) assertCan(actor, action, {});
}

/** A merged customer is read-only (`trg_customer_merged_readonly`, Phase 1.6). */
function assertNotMerged(f: CustomerFacts): void {
  if (f.mergedIntoId) {
    throw new DomainError('customer_merged', { detail: `customer ${f.id} was merged into ${f.mergedIntoId}` });
  }
}

// ---------------------------------------------------------------------------
// find / create / link
// ---------------------------------------------------------------------------

export interface FindOrCreateCustomerInput {
  /** `profiles.id`. Its VERIFIED contacts are keys; a typed one is not. */
  profileId?: string | null;
  phone?: string | null;
  /** A WhatsApp number is a phone number: same key space, `is_whatsapp` set. */
  whatsapp?: string | null;
  telegram?: string | null;
  email?: string | null;
  fullName?: string | null;
}

/**
 * `_find_or_create_customer`. Returns the customer id; never `null`.
 *
 * Takes an explicit `tx` because every caller (intake capture, Phase 2.3's
 * inquiry ingestion, Phase 2.4's requirement creation) has to create the
 * customer and its work in **one** transaction — the advisory lock the function
 * takes is transaction-scoped, so a separate transaction per step would let two
 * concurrent calls for the same phone each create a customer.
 */
export async function findOrCreateCustomer(
  tx: Db,
  input: FindOrCreateCustomerInput,
  actor: Pick<Actor, 'id'> | null,
): Promise<string> {
  const rows = await tx.$queryRaw<Array<{ id: string | null }>>`
    SELECT public._find_or_create_customer(
      ${input.profileId ?? null}::uuid,
      ${optionalContactValue('phone', input.phone)}::text,
      ${optionalContactValue('phone', input.whatsapp)}::text,
      ${optionalContactValue('telegram', input.telegram)}::text,
      ${optionalContactValue('email', input.email)}::text,
      ${input.fullName?.trim() || null}::text,
      ${actor?.id ?? null}::uuid
    ) AS id`;
  const id = rows[0]?.id ?? null;
  // The function raises rather than returning NULL; a NULL here would mean the
  // contract changed, and silently returning it is how the old resolver failed.
  if (!id) throw new DomainError('customer_key_required');
  return id;
}

/**
 * `_link_customer_profile` — the replacement for `adopt_guest_activity`.
 *
 * Returns the customer now linked to `profileId`, or `null` when the profile has
 * no verified contact that matches one (which is the normal case for a brand-new
 * account with nothing to adopt). Called from the Better Auth hooks in
 * `auth-server.ts` on sign-in, sign-up and phone verification.
 */
export async function linkCustomerToProfile(profileId: string, db: Db = prisma): Promise<string | null> {
  const rows = await db.$queryRaw<Array<{ id: string | null }>>`
    SELECT public._link_customer_profile(${profileId}::uuid) AS id`;
  return rows[0]?.id ?? null;
}

// ---------------------------------------------------------------------------
// update
// ---------------------------------------------------------------------------

export interface UpdateCustomerPatch {
  fullName?: string | null;
  preferredLanguage?: PreferredLanguage | null;
  preferredChannel?: CustomerContactChannel | null;
}

export interface CustomerUpdateResult {
  id: string;
  changed: string[];
}

/**
 * Name and preferences. `audit_logs` `customer_updated`, with the before/after of
 * exactly the fields that changed — a no-op write records nothing rather than an
 * audit row saying nothing happened.
 */
export async function updateCustomer(
  customerId: string,
  patch: UpdateCustomerPatch,
  actor: Actor,
  db?: Db,
): Promise<CustomerUpdateResult> {
  return inTx(db, async (tx) => {
    const facts = await customerFacts(tx, customerId);
    assertCanReachCustomer(actor, 'customer.update', facts);
    assertNotMerged(facts);

    const before = await tx.customer.findUniqueOrThrow({
      where: { id: customerId },
      select: { full_name: true, preferred_language: true, preferred_channel: true },
    });

    const next: Prisma.CustomerUpdateInput = {};
    const old: Record<string, unknown> = {};
    const now: Record<string, unknown> = {};

    if ('fullName' in patch) {
      const value = patch.fullName?.trim() || null;
      if (value !== before.full_name) {
        next.full_name = value;
        old.full_name = before.full_name;
        now.full_name = value;
      }
    }
    if ('preferredLanguage' in patch && patch.preferredLanguage !== before.preferred_language) {
      next.preferred_language = patch.preferredLanguage ?? null;
      old.preferred_language = before.preferred_language;
      now.preferred_language = patch.preferredLanguage ?? null;
    }
    if ('preferredChannel' in patch && patch.preferredChannel !== before.preferred_channel) {
      next.preferred_channel = patch.preferredChannel ?? null;
      old.preferred_channel = before.preferred_channel;
      now.preferred_channel = patch.preferredChannel ?? null;
    }

    const changed = Object.keys(now);
    if (changed.length === 0) return { id: customerId, changed };

    await tx.customer.update({ where: { id: customerId }, data: next });
    await writeCustomerAudit(tx, { customerId, actorId: actor.id, oldValue: old, newValue: now });
    return { id: customerId, changed };
  });
}

// ---------------------------------------------------------------------------
// contacts
// ---------------------------------------------------------------------------

export interface AddCustomerContactInput {
  kind: ContactKind;
  value: string;
  /** Only meaningful on a phone (`ck_whatsapp_is_phone`). */
  isWhatsapp?: boolean;
  /** Make this the customer's primary contact of its kind. */
  isPrimary?: boolean;
}

export interface CustomerContactRow {
  id: string;
  kind: ContactKind;
  value: string;
  is_whatsapp: boolean;
  is_primary: boolean;
  verified_at: Date | null;
}

/**
 * Add a contact, normalized.
 *
 * `uq_customer_contact_kind_value` is unique across customers (D7), so a value
 * another customer already holds is a refusal, never a move: moving it would
 * silently rewrite who that number belongs to, and duplicating it is what the
 * constraint exists to forbid. The refusal carries the other customer's id
 * **only** for an actor who may act on it — `can('customer.merge')` — because to
 * anyone else it is a disclosure that a given number is on file, which is the
 * one thing the masked directory in `searchCustomers` is careful not to leak.
 */
export async function addCustomerContact(
  customerId: string,
  input: AddCustomerContactInput,
  actor: Actor,
  db?: Db,
): Promise<CustomerContactRow> {
  const value = requireContactValue(input.kind, input.value);
  const isWhatsapp = input.kind === 'phone' && input.isWhatsapp === true;

  return inTx(db, async (tx) => {
    const facts = await customerFacts(tx, customerId);
    assertCanReachCustomer(actor, 'customer.update', facts);
    assertNotMerged(facts);

    const owner = await tx.customerContact.findUnique({
      where: { kind_value: { kind: input.kind, value } },
      select: { id: true, customer_id: true, is_whatsapp: true, is_primary: true, verified_at: true },
    });

    if (owner && owner.customer_id !== customerId) {
      const mayMerge = canReachCustomer(actor, 'customer.merge', facts);
      throw new DomainError('contact_belongs_to_other_customer', {
        detail: `${input.kind} ${value}`,
        ...(mayMerge ? { data: { customer_id: owner.customer_id } } : {}),
      });
    }

    // Already this customer's: the only thing left to say is "it is also
    // WhatsApp" / "it is primary now". Never un-sets either — that is a removal.
    if (owner) {
      const promote = input.isPrimary === true && !owner.is_primary;
      if (promote) await clearPrimary(tx, customerId, input.kind);
      const row =
        isWhatsapp && !owner.is_whatsapp || promote
          ? await tx.customerContact.update({
              where: { id: owner.id },
              data: {
                ...(isWhatsapp && !owner.is_whatsapp ? { is_whatsapp: true } : {}),
                ...(promote ? { is_primary: true } : {}),
              },
              select: contactSelect,
            })
          : await tx.customerContact.findUniqueOrThrow({ where: { id: owner.id }, select: contactSelect });
      await writeCustomerAudit(tx, {
        customerId,
        actorId: actor.id,
        newValue: { contact_updated: { kind: input.kind, value, is_whatsapp: row.is_whatsapp, is_primary: row.is_primary } },
      });
      return row;
    }

    const hasPrimary = await tx.customerContact.count({
      where: { customer_id: customerId, kind: input.kind, is_primary: true },
    });
    // First contact of its kind is primary by default, the same rule
    // `_find_or_create_customer` applies.
    const makePrimary = input.isPrimary === true || hasPrimary === 0;
    if (makePrimary && hasPrimary > 0) await clearPrimary(tx, customerId, input.kind);

    const row = await tx.customerContact.create({
      data: {
        customer_id: customerId,
        kind: input.kind,
        value,
        is_whatsapp: isWhatsapp,
        is_primary: makePrimary,
      },
      select: contactSelect,
    });
    await writeCustomerAudit(tx, {
      customerId,
      actorId: actor.id,
      newValue: { contact_added: { kind: input.kind, value, is_whatsapp: isWhatsapp, is_primary: makePrimary } },
    });
    return row;
  });
}

const contactSelect = {
  id: true,
  kind: true,
  value: true,
  is_whatsapp: true,
  is_primary: true,
  verified_at: true,
} as const;

async function clearPrimary(tx: Db, customerId: string, kind: ContactKind): Promise<void> {
  await tx.customerContact.updateMany({
    where: { customer_id: customerId, kind, is_primary: true },
    data: { is_primary: false },
  });
}

/**
 * Remove a contact.
 *
 * Two refusals, both of them about not destroying the only way back to a person:
 *  - `last_customer_contact` — a customer with no contact and no profile cannot
 *    be found again by anyone, and `_find_or_create_customer` would create a
 *    second record for them on the next call.
 *  - `contact_verified` — a verified value is a fact established by an OTP, not
 *    an operator's typing. `_link_customer_profile` re-derives it from
 *    `ba_user`, so deleting it here would be undone on the next sign-in anyway.
 */
export async function removeCustomerContact(
  contactId: string,
  actor: Actor,
  db?: Db,
): Promise<{ id: string }> {
  return inTx(db, async (tx) => {
    const contact = await tx.customerContact.findUnique({
      where: { id: contactId },
      select: { id: true, customer_id: true, kind: true, value: true, verified_at: true },
    });
    if (!contact) throw new DomainError('contact_not_found');

    const facts = await customerFacts(tx, contact.customer_id);
    assertCanReachCustomer(actor, 'customer.update', facts);
    assertNotMerged(facts);

    if (contact.verified_at) throw new DomainError('contact_verified');

    const remaining = await tx.customerContact.count({ where: { customer_id: contact.customer_id } });
    // A linked profile is itself a way back to the person, so the last contact
    // may go when one exists.
    if (remaining <= 1 && !facts.profileId) throw new DomainError('last_customer_contact');

    await tx.customerContact.delete({ where: { id: contactId } });
    await writeCustomerAudit(tx, {
      customerId: contact.customer_id,
      actorId: actor.id,
      oldValue: { contact_removed: { kind: contact.kind, value: contact.value } },
    });
    return { id: contactId };
  });
}

// ---------------------------------------------------------------------------
// status
// ---------------------------------------------------------------------------

/**
 * `_transition_customer`. The guard trigger rejects any other writer of
 * `customers.status`, and the function owns the legal-edge table, the
 * `block_reason_required` rule and the `customer_status_changed` audit row — so
 * this is a permission check and a call, with nothing duplicated.
 */
export async function setCustomerStatus(
  customerId: string,
  status: CustomerStatus,
  reason: string | null,
  actor: Actor,
  db?: Db,
): Promise<{ id: string; status: CustomerStatus }> {
  return inTx(db, async (tx) => {
    const facts = await customerFacts(tx, customerId);
    assertCanReachCustomer(actor, 'customer.set_status', facts);

    await tx.$executeRaw`
      SELECT public._transition_customer(
        ${customerId}::uuid,
        ${status}::public."CustomerStatus",
        ${actor.id}::uuid,
        ${reason?.trim() || null}::text)`;
    return { id: customerId, status };
  });
}

// ---------------------------------------------------------------------------
// merge
// ---------------------------------------------------------------------------

export interface MergeCustomersResult {
  sourceId: string;
  targetId: string;
  moved: {
    contacts: number;
    duplicateContacts: number;
    requirements: number;
    inquiries: number;
    offers: number;
    showings: number;
    activities: number;
    followUps: number;
    profile: boolean;
  };
}

/**
 * Merge `sourceId` into `targetId`, in one transaction.
 *
 * The escape hatch D7 asks for: duplicates created before a link was possible,
 * for example an email-only guest and a phone-only caller. Irreversible, so it
 * has its own matrix row (`city_admin` scope / `super_admin`) and its own audit
 * action.
 *
 * **Order is load-bearing.** Children move while the source is still a normal
 * customer, and only then is the source marked merged:
 *
 *  1. Contacts. A value the target already holds is **deleted**, not moved —
 *     `uq_customer_contact_kind_value` forbids two rows with the same value, and
 *     the target's row is the one that survives. `is_primary` is cleared on a
 *     moved row whose kind the target already has a primary for
 *     (`uq_customer_primary_contact`).
 *  2. Requirements. This one UPDATE carries the inquiries, activities,
 *     follow-ups, offers and showings attached to each requirement with it: all
 *     five composite `(requirement_id, customer_id)` FKs are
 *     `ON UPDATE CASCADE`, so Postgres rewrites their `customer_id` in the same
 *     statement. Counting them before the update is the only way to report what
 *     moved.
 *  3. The requirement-less leftovers — an unlinked inquiry, an activity logged
 *     against the customer rather than a requirement — swept by `customer_id`.
 *  4. `profile_id`, if the target has none. Cleared on the source first:
 *     `uq_customer_profile` is unique, so the two writes cannot be one.
 *  5. `_transition_customer(source → inactive)`, skipped when it already is
 *     (the function raises on a no-op edge, by design).
 *  6. `merged_into_id`. Last, because `ck_customer_merged_inactive` requires the
 *     `inactive` status to be in place, and because every write above would be
 *     refused by `trg_customer_merged_readonly` once it is set.
 */
export async function mergeCustomers(
  sourceId: string,
  targetId: string,
  actor: Actor,
  note?: string | null,
  db?: Db,
): Promise<MergeCustomersResult> {
  if (sourceId === targetId) throw new DomainError('customer_merge_self');

  return inTx(db, async (tx) => {
    const [source, target] = await Promise.all([customerFacts(tx, sourceId), customerFacts(tx, targetId)]);

    // Authorized on BOTH sides: a merge reads one customer's whole history into
    // another, so holding the grant on only one of them is not enough.
    assertCanReachCustomer(actor, 'customer.merge', source);
    assertCanReachCustomer(actor, 'customer.merge', target);
    assertNotMerged(source);
    assertNotMerged(target);

    // Two accounts are two people as far as anything here can tell, and picking
    // one to orphan is a decision no automatic rule should make.
    if (source.profileId && target.profileId) throw new DomainError('customer_merge_profile_conflict');

    // (1) contacts
    const sourceContacts = await tx.customerContact.findMany({
      where: { customer_id: sourceId },
      select: { id: true, kind: true, value: true },
    });
    const targetContacts = await tx.customerContact.findMany({
      where: { customer_id: targetId },
      select: { kind: true, value: true, is_primary: true },
    });
    const held = new Set(targetContacts.map((c) => `${c.kind}:${c.value}`));
    const primaryKinds = new Set(targetContacts.filter((c) => c.is_primary).map((c) => c.kind));

    const duplicates = sourceContacts.filter((c) => held.has(`${c.kind}:${c.value}`));
    if (duplicates.length) {
      await tx.customerContact.deleteMany({ where: { id: { in: duplicates.map((c) => c.id) } } });
    }
    const movable = sourceContacts.filter((c) => !held.has(`${c.kind}:${c.value}`));
    for (const c of movable) {
      await tx.customerContact.update({
        where: { id: c.id },
        data: {
          customer_id: targetId,
          ...(primaryKinds.has(c.kind) ? { is_primary: false } : {}),
        },
      });
      primaryKinds.add(c.kind);
    }

    // (2) requirements — and, by ON UPDATE CASCADE, everything hanging off them.
    const requirementIds = (
      await tx.propertyRequirement.findMany({ where: { customer_id: sourceId }, select: { id: true } })
    ).map((r) => r.id);
    const cascaded = requirementIds.length
      ? await countByRequirement(tx, requirementIds)
      : { inquiries: 0, offers: 0, showings: 0, activities: 0, followUps: 0 };
    if (requirementIds.length) {
      await tx.propertyRequirement.updateMany({
        where: { customer_id: sourceId },
        data: { customer_id: targetId },
      });
    }

    // (3) the requirement-less leftovers
    const [inquiries, offers, showings, activities, followUps] = await Promise.all([
      tx.inquiry.updateMany({ where: { customer_id: sourceId }, data: { customer_id: targetId } }),
      tx.offer.updateMany({ where: { customer_id: sourceId }, data: { customer_id: targetId } }),
      tx.showingRequest.updateMany({ where: { customer_id: sourceId }, data: { customer_id: targetId } }),
      tx.activity.updateMany({ where: { customer_id: sourceId }, data: { customer_id: targetId } }),
      tx.followUp.updateMany({ where: { customer_id: sourceId }, data: { customer_id: targetId } }),
    ]);

    // (4) profile
    const moveProfile = Boolean(source.profileId) && !target.profileId;
    if (moveProfile) {
      await tx.customer.update({ where: { id: sourceId }, data: { profile_id: null } });
      await tx.customer.update({ where: { id: targetId }, data: { profile_id: source.profileId } });
    }

    // Name: fill a blank target from the source rather than lose it.
    const targetName = await tx.customer.findUniqueOrThrow({
      where: { id: targetId },
      select: { full_name: true },
    });
    if (!targetName.full_name) {
      const sourceName = await tx.customer.findUniqueOrThrow({
        where: { id: sourceId },
        select: { full_name: true },
      });
      if (sourceName.full_name) {
        await tx.customer.update({ where: { id: targetId }, data: { full_name: sourceName.full_name } });
      }
    }

    // (5) status, then (6) the merge pointer.
    if (source.status !== 'inactive') {
      await tx.$executeRaw`
        SELECT public._transition_customer(
          ${sourceId}::uuid,
          'inactive'::public."CustomerStatus",
          ${actor.id}::uuid,
          ${`merged into ${targetId}`}::text)`;
    }
    await tx.customer.update({ where: { id: sourceId }, data: { merged_into_id: targetId } });

    const moved = {
      contacts: movable.length,
      duplicateContacts: duplicates.length,
      requirements: requirementIds.length,
      inquiries: cascaded.inquiries + inquiries.count,
      offers: cascaded.offers + offers.count,
      showings: cascaded.showings + showings.count,
      activities: cascaded.activities + activities.count,
      followUps: cascaded.followUps + followUps.count,
      profile: moveProfile,
    };

    await tx.auditLog.create({
      data: {
        action: 'customer_merged',
        entity_type: 'customer',
        entity_id: targetId,
        actor_id: actor.id,
        old_value: { customer_id: sourceId },
        new_value: { customer_id: targetId, moved },
        note: note?.trim() || null,
      },
    });

    return { sourceId, targetId, moved };
  });
}

/** What the cascade in step 2 is about to carry, counted before it happens. */
async function countByRequirement(db: Db, requirementIds: string[]) {
  const where = { requirement_id: { in: requirementIds } };
  const [inquiries, offers, showings, activities, followUps] = await Promise.all([
    db.inquiry.count({ where }),
    db.offer.count({ where }),
    db.showingRequest.count({ where }),
    db.activity.count({ where }),
    db.followUp.count({ where }),
  ]);
  return { inquiries, offers, showings, activities, followUps };
}

// ---------------------------------------------------------------------------
// Audit
// ---------------------------------------------------------------------------

async function writeCustomerAudit(
  db: Db,
  input: {
    customerId: string;
    actorId: string;
    oldValue?: Record<string, unknown>;
    newValue?: Record<string, unknown>;
    note?: string | null;
  },
): Promise<void> {
  await db.auditLog.create({
    data: {
      action: 'customer_updated',
      entity_type: 'customer',
      entity_id: input.customerId,
      actor_id: input.actorId,
      ...(input.oldValue ? { old_value: input.oldValue as Prisma.InputJsonValue } : {}),
      ...(input.newValue ? { new_value: input.newValue as Prisma.InputJsonValue } : {}),
      note: input.note ?? null,
    },
  });
}

/**
 * Run `fn` in one transaction — the caller's, when they have one.
 *
 * Every write here is several statements that must not be half-applied: a moved
 * contact without its audit row, a status change without its merge pointer. The
 * `_*` core functions also take **transaction-scoped** advisory locks, so the
 * transaction is what makes their serialization mean anything in the first place.
 *
 * `db` is how a caller composes. Phase 2.3's inquiry ingestion and Phase 2.4's
 * `qualifyRequirement` have to create the customer, the inquiry and the
 * requirement atomically; passing their own `tx` keeps that one transaction
 * instead of opening a nested one (which Prisma does not have) or a second one
 * (which would release the advisory lock between the two halves). It is also what
 * lets `customers.db.test.ts` run a whole scenario inside a transaction it then
 * rolls back, leaving no row behind.
 */
function inTx<T>(db: Db | undefined, fn: (tx: Db) => Promise<T>): Promise<T> {
  return db ? fn(db) : prisma.$transaction((tx) => fn(tx));
}

// ---------------------------------------------------------------------------
// Read model: the 360
// ---------------------------------------------------------------------------

export interface Customer360Contact {
  id: string;
  kind: ContactKind;
  value: string;
  is_whatsapp: boolean;
  is_primary: boolean;
  verified: boolean;
}

export interface Customer360Shortlist {
  id: string;
  listing: { id: string; title: string; sub_city: string | null };
  status: string;
  source: string;
  note: string | null;
  created_at: Date;
}

export interface Customer360Showing {
  id: string;
  listing: { id: string; title: string };
  /** `status_v2` while the legacy column still exists; see the note below. */
  status: string | null;
  outcome: string | null;
  scheduled_at: Date | null;
  executor_name: string | null;
  executed_by_name: string | null;
}

export interface Customer360Offer {
  id: string;
  listing: { id: string; title: string };
  status: string | null;
  close_reason: string | null;
  initial_amount: string;
  current_amount: string;
  ghost: boolean;
  created_at: Date;
}

export interface Customer360Requirement {
  id: string;
  status: string;
  purpose: string | null;
  property_types: string[];
  city: string | null;
  primary_sub_city: string | null;
  budget_min: string | null;
  budget_max: string | null;
  bedrooms_min: number | null;
  move_in_from: Date | null;
  occupant_count: number | null;
  notes: string | null;
  current_advisor: { id: string; full_name: string | null } | null;
  qualified_at: Date | null;
  last_activity_at: Date;
  closed_at: Date | null;
  close_reason: string | null;
  close_note: string | null;
  created_at: Date;
  /** `live` while somebody owns it; `history` once it is terminal. */
  live: boolean;
  shortlist: Customer360Shortlist[];
  showings: Customer360Showing[];
  offers: Customer360Offer[];
}

export interface Customer360Activity {
  id: string;
  type: string;
  direction: string | null;
  disposition: string | null;
  body: string | null;
  actor_name: string | null;
  requirement_id: string | null;
  listing_id: string | null;
  created_at: Date;
}

export interface Customer360FollowUp {
  id: string;
  reason: string;
  status: string;
  due_at: Date;
  notes: string | null;
  assigned_to: { id: string; full_name: string | null } | null;
  requirement_id: string | null;
  inquiry_id: string | null;
}

export interface Customer360Inquiry {
  id: string;
  channel: string;
  listing: { id: string; title: string } | null;
  outcome: string | null;
  outcome_note: string | null;
  message: string | null;
  requirement_id: string | null;
  handled_at: Date | null;
  expires_at: Date | null;
  created_at: Date;
}

export interface Customer360 {
  id: string;
  full_name: string | null;
  status: CustomerStatus;
  blocked_reason: string | null;
  preferred_language: PreferredLanguage | null;
  preferred_channel: CustomerContactChannel | null;
  profile: { id: string; full_name: string | null } | null;
  merged_into_id: string | null;
  created_at: Date;
  contacts: Customer360Contact[];
  requirements: Customer360Requirement[];
  inquiries: Customer360Inquiry[];
  activities: Customer360Activity[];
  follow_ups: Customer360FollowUp[];
  /**
   * True when the actor's scope covers only part of this customer's history.
   *
   * Surfaced rather than hidden, for the same reason
   * `getCustomerCaseSummary` surfaced it: an agent who is shown a partial
   * picture with no marker concludes the customer has no other history and
   * re-interviews someone we already know.
   */
  scope_limited: boolean;
}

/** How much timeline a single read returns. The rest is Stage 3.4's paging. */
const TIMELINE_LIMIT = 100;

/**
 * Everything one person has done with us, across listings.
 *
 * A QUERY, never a table — the same posture `customer-cases.ts` took and for the
 * same reason: every field already lives on a row that owns it, so a stored
 * mirror would be something every write site has to keep in step.
 *
 * Scoped by `can('customer.read')` over each of the customer's places (see the
 * header). A `super_admin` or the owning advisor sees all of it; a city-scoped
 * role sees the requirements in their own cities and `scope_limited: true` when
 * that was not all of them.
 *
 * **Status fields read `status_v2` and fall back to the legacy column.** During
 * expand both exist and only the backfill has populated `status_v2` for historic
 * rows; Stage 5.3 drops the legacy one and this coalesce goes with it.
 */
export async function getCustomer360(customerId: string, actor: Actor, db: Db = prisma): Promise<Customer360> {
  const facts = await customerFacts(db, customerId);
  assertCanReachCustomer(actor, 'customer.read', facts);

  // Which of this customer's places the actor may actually read. An unscoped
  // actor (super_admin) and a relational one (the owning advisor, the customer
  // themselves) match every place, so nothing is clipped for them.
  const visiblePlaces = facts.places.filter((p) =>
    can(actor, 'customer.read', {
      cityId: p.cityId,
      subCityId: p.subCityId,
      currentAdvisorIds: facts.advisorIds,
      customerProfileId: facts.profileId,
    }),
  );
  const clipping = visiblePlaces.length < facts.places.length;
  const visibleCityIds = new Set(visiblePlaces.map((p) => p.cityId).filter((c): c is string => Boolean(c)));

  const row = await db.customer.findUniqueOrThrow({
    where: { id: customerId },
    select: {
      id: true,
      full_name: true,
      status: true,
      blocked_reason: true,
      preferred_language: true,
      preferred_channel: true,
      merged_into_id: true,
      created_at: true,
      profile: { select: { id: true, full_name: true } },
      contacts: {
        orderBy: [{ kind: 'asc' }, { is_primary: 'desc' }, { created_at: 'asc' }],
        select: contactSelect,
      },
      requirements: {
        orderBy: { created_at: 'desc' },
        select: {
          id: true,
          status: true,
          purpose: true,
          property_types: true,
          city_id: true,
          city: { select: { name: true } },
          primary_sub_city: { select: { name: true } },
          budget_min: true,
          budget_max: true,
          bedrooms_min: true,
          move_in_from: true,
          occupant_count: true,
          notes: true,
          current_advisor: { select: { id: true, full_name: true } },
          qualified_at: true,
          last_activity_at: true,
          closed_at: true,
          close_reason: true,
          close_note: true,
          created_at: true,
          listings: {
            orderBy: { created_at: 'desc' },
            select: {
              id: true,
              status: true,
              source: true,
              note: true,
              created_at: true,
              listing: { select: { id: true, title: true, sub_city: { select: { name: true } } } },
            },
          },
          showings: {
            orderBy: { created_at: 'desc' },
            select: {
              id: true,
              status: true,
              status_v2: true,
              outcome: true,
              outcome_v2: true,
              scheduled_at: true,
              assigned_rep: { select: { full_name: true } },
              executed_by: { select: { full_name: true } },
              listing: { select: { id: true, title: true } },
            },
          },
          offers: {
            orderBy: { created_at: 'desc' },
            select: {
              id: true,
              status: true,
              status_v2: true,
              close_reason: true,
              initial_amount: true,
              current_amount: true,
              ghost_at: true,
              created_at: true,
              listing: { select: { id: true, title: true } },
            },
          },
        },
      },
      inquiries: {
        orderBy: { created_at: 'desc' },
        take: TIMELINE_LIMIT,
        select: {
          id: true,
          channel: true,
          outcome: true,
          outcome_note: true,
          message: true,
          requirement_id: true,
          handled_at: true,
          expires_at: true,
          created_at: true,
          listing: { select: { id: true, title: true } },
        },
      },
      activities: {
        orderBy: { created_at: 'desc' },
        take: TIMELINE_LIMIT,
        select: {
          id: true,
          type: true,
          direction: true,
          disposition: true,
          body: true,
          requirement_id: true,
          listing_id: true,
          created_at: true,
          actor: { select: { full_name: true } },
        },
      },
      follow_ups: {
        orderBy: [{ status: 'asc' }, { due_at: 'asc' }],
        select: {
          id: true,
          reason: true,
          status: true,
          due_at: true,
          notes: true,
          requirement_id: true,
          inquiry_id: true,
          assigned_to: { select: { id: true, full_name: true } },
        },
      },
    },
  });

  // Requirement rows outside the actor's scope are dropped rather than redacted:
  // a half-populated requirement card reads as a data bug, while an absent one
  // plus `scope_limited` reads as what it is.
  const requirementVisible = (cityId: string) =>
    !clipping || visibleCityIds.size === 0 ? true : visibleCityIds.has(cityId);
  const kept = row.requirements.filter((r) => requirementVisible(r.city_id));

  const LIVE: readonly string[] = ['new', 'qualifying', 'active', 'paused'];

  return {
    id: row.id,
    full_name: row.full_name,
    status: row.status,
    blocked_reason: row.blocked_reason,
    preferred_language: row.preferred_language,
    preferred_channel: row.preferred_channel,
    profile: row.profile,
    merged_into_id: row.merged_into_id,
    created_at: row.created_at,
    contacts: row.contacts.map((c) => ({
      id: c.id,
      kind: c.kind,
      value: c.value,
      is_whatsapp: c.is_whatsapp,
      is_primary: c.is_primary,
      verified: c.verified_at !== null,
    })),
    requirements: kept.map((r) => ({
      id: r.id,
      status: r.status,
      purpose: r.purpose,
      property_types: r.property_types as unknown as string[],
      city: r.city?.name ?? null,
      primary_sub_city: r.primary_sub_city?.name ?? null,
      budget_min: r.budget_min?.toString() ?? null,
      budget_max: r.budget_max?.toString() ?? null,
      bedrooms_min: r.bedrooms_min,
      move_in_from: r.move_in_from,
      occupant_count: r.occupant_count,
      notes: r.notes,
      current_advisor: r.current_advisor,
      qualified_at: r.qualified_at,
      last_activity_at: r.last_activity_at,
      closed_at: r.closed_at,
      close_reason: r.close_reason,
      close_note: r.close_note,
      created_at: r.created_at,
      live: LIVE.includes(r.status),
      shortlist: r.listings.map((l) => ({
        id: l.id,
        listing: { id: l.listing.id, title: l.listing.title, sub_city: l.listing.sub_city?.name ?? null },
        status: l.status,
        source: l.source,
        note: l.note,
        created_at: l.created_at,
      })),
      showings: r.showings.map((s) => ({
        id: s.id,
        listing: s.listing,
        status: s.status_v2 ?? s.status,
        outcome: s.outcome_v2 ?? s.outcome,
        scheduled_at: s.scheduled_at,
        executor_name: s.assigned_rep?.full_name ?? null,
        executed_by_name: s.executed_by?.full_name ?? null,
      })),
      offers: r.offers.map((o) => ({
        id: o.id,
        listing: o.listing,
        status: o.status_v2 ?? o.status,
        close_reason: o.close_reason,
        initial_amount: o.initial_amount.toString(),
        current_amount: o.current_amount.toString(),
        ghost: o.ghost_at !== null,
        created_at: o.created_at,
      })),
    })),
    inquiries: row.inquiries.map((i) => ({
      id: i.id,
      channel: i.channel,
      listing: i.listing,
      outcome: i.outcome,
      outcome_note: i.outcome_note,
      message: i.message,
      requirement_id: i.requirement_id,
      handled_at: i.handled_at,
      expires_at: i.expires_at,
      created_at: i.created_at,
    })),
    activities: row.activities.map((a) => ({
      id: a.id,
      type: a.type,
      direction: a.direction,
      disposition: a.disposition,
      body: a.body,
      actor_name: a.actor?.full_name ?? null,
      requirement_id: a.requirement_id,
      listing_id: a.listing_id,
      created_at: a.created_at,
    })),
    follow_ups: row.follow_ups.map((f) => ({
      id: f.id,
      reason: f.reason,
      status: f.status,
      due_at: f.due_at,
      notes: f.notes,
      assigned_to: f.assigned_to,
      requirement_id: f.requirement_id,
      inquiry_id: f.inquiry_id,
    })),
    scope_limited: clipping,
  };
}

// ---------------------------------------------------------------------------
// Read model: lookup
// ---------------------------------------------------------------------------

/** A contact as the directory shows it: enough to confirm, not enough to harvest. */
export interface CustomerSearchContact {
  kind: ContactKind;
  masked: string;
  is_whatsapp: boolean;
}

export interface CustomerSearchHit {
  id: string;
  full_name: string | null;
  has_profile: boolean;
  status: CustomerStatus;
  contacts: CustomerSearchContact[];
  requirement_count: number;
  live_requirement_count: number;
  last_activity_at: Date | null;
}

/**
 * How the query was READ.
 *
 * Surfaced because the commonest failure of a lookup like this is silent: the
 * agent types something that is not a resolvable phone number, gets nothing, and
 * concludes the customer is new. "We searched for +251911234567" — or "that was
 * not recognised as a phone number" — turns a wrong conclusion into a
 * correctable one.
 */
export interface CustomerSearchInterpretation {
  phone: string | null;
  email: string | null;
  telegram: string | null;
  /** Digits used for a trailing-fragment match when nothing normalized. */
  digit_fragment: string | null;
  name_term: string | null;
}

export interface CustomerSearchResult {
  hits: CustomerSearchHit[];
  truncated: boolean;
  interpreted: CustomerSearchInterpretation;
}

const SEARCH_LIMIT_DEFAULT = 25;
const SEARCH_LIMIT_MAX = 50;
/** Short enough to be a typo, long enough to be a number's tail. */
const MIN_FRAGMENT_DIGITS = 5;
/** Latin + Ethiopic — a name search has to work in both scripts the portal serves. */
const HAS_LETTER = /[A-Za-zሀ-፿]/;

/**
 * A contact as a directory or a queue shows it: enough to confirm, not enough to
 * harvest. Exported since Phase 2.4 — the intake inbox masks the same values by
 * the same rule, and two masking functions would eventually disagree about which
 * digits are safe.
 */
export function maskContactValue(kind: ContactKind, value: string): string {
  // A Telegram handle is a public identifier by construction, and an email's
  // domain is what an agent reads to recognise it; masking either would make it
  // unrecognisable while protecting nothing.
  if (kind === 'telegram') return `@${value}`;
  if (kind === 'email') {
    const [local, domain] = value.split('@');
    return `${local.slice(0, 2)}${'•'.repeat(Math.max(local.length - 2, 1))}@${domain}`;
  }
  return value.length <= 7 ? value : `${value.slice(0, 4)}${'•'.repeat(value.length - 7)}${value.slice(-3)}`;
}

/**
 * Find customers by normalized phone / email / Telegram, or by name.
 *
 * **Who may call it.** `customer.find` in §2.1 grants `intake_agent` (scope),
 * `advisor` (`✓`) and `super_admin` (`✓`) — and denies `subcity_admin` and
 * `city_admin`, which `customer.read` does grant. Transcribed as written: the
 * lookup is intake's and the advisor's working tool, and an admin reaches a
 * customer through the requirement lists their own oversight rows already give
 * them. Flagged in `runbook.md` §Phase 2.2 rather than silently widened.
 *
 * **Scoping.** An intake agent sees customers with a requirement or a listing
 * inquiry in one of their cities, plus the ones they created themselves (a
 * customer captured mid-call has no city yet — see the header). An advisor and a
 * `super_admin` search unscoped: an advisor's remit is the customer rather than a
 * geography, which is the same reason the 360 does not clip their view.
 *
 * **Normalization is shared, never re-implemented.** The operator's typing goes
 * through the same `normalizeContactValue` that writes `customer_contacts.value`.
 * A lookup that normalized differently from the writer would miss the customer
 * it was pointed at, which is strictly worse than having no lookup at all.
 */
export async function searchCustomers(
  query: string,
  actor: Actor,
  opts: { limit?: number } = {},
  db: Db = prisma,
): Promise<CustomerSearchResult> {
  // The capability, not a row: a search has no single resource, and the scope is
  // applied below as a query filter so an out-of-scope customer is never
  // returned in the first place.
  assertCouldAct(actor, 'customer.find');

  const q = btrimSpaces(query ?? '').trim();
  if (q.length < 2) {
    throw new DomainError('invalid_input', {
      detail: 'Type at least two characters — a phone number, an email, a Telegram handle or a name.',
    });
  }
  const limit = Math.min(Math.max(opts.limit ?? SEARCH_LIMIT_DEFAULT, 1), SEARCH_LIMIT_MAX);

  // One string, tried as every kind. Nothing is rejected here: a term that is not
  // a phone number is simply not used as one.
  const phone = normalizeContactValue('phone', q);
  const email = normalizeContactValue('email', q);
  const telegram = normalizeContactValue('telegram', q);
  const digits = q.replace(/\D/g, '');
  // Only as a FALLBACK: when the query normalized to a real key, the exact match
  // is definitive (stored values are always normalized), so widening it into a
  // substring scan would add noise and nothing else.
  const digitFragment = !phone && digits.length >= MIN_FRAGMENT_DIGITS ? digits : null;
  const nameTerm = HAS_LETTER.test(q) ? q.replace(/^@+/, '') : null;

  const interpreted: CustomerSearchInterpretation = {
    phone,
    email,
    telegram,
    digit_fragment: digitFragment,
    name_term: nameTerm,
  };

  const contactMatch: Prisma.CustomerContactWhereInput[] = [];
  if (phone) contactMatch.push({ kind: 'phone', value: phone });
  if (email) contactMatch.push({ kind: 'email', value: email });
  if (telegram) contactMatch.push({ kind: 'telegram', value: telegram });
  if (digitFragment) contactMatch.push({ kind: 'phone', value: { endsWith: digitFragment } });

  const match: Prisma.CustomerWhereInput[] = [];
  if (contactMatch.length) match.push({ contacts: { some: { OR: contactMatch } } });
  if (nameTerm) {
    match.push({ full_name: { contains: nameTerm, mode: 'insensitive' } });
    // A customer linked to a profile may carry the name on the profile only.
    match.push({ profile: { full_name: { contains: nameTerm, mode: 'insensitive' } } });
  }
  if (!match.length) return { hits: [], truncated: false, interpreted };

  const scope = searchScopeClause(actor);
  const rows = await db.customer.findMany({
    where: { OR: match, ...(scope ? { AND: [scope] } : {}) },
    // One more than asked for, so `truncated` is a fact rather than a guess.
    take: limit + 1,
    orderBy: { updated_at: 'desc' },
    select: {
      id: true,
      full_name: true,
      status: true,
      profile_id: true,
      profile: { select: { full_name: true } },
      contacts: {
        orderBy: [{ is_primary: 'desc' }, { created_at: 'asc' }],
        select: { kind: true, value: true, is_whatsapp: true },
      },
      requirements: { select: { status: true, last_activity_at: true } },
    },
  });

  const LIVE: readonly string[] = ['new', 'qualifying', 'active', 'paused'];
  const hits = rows.slice(0, limit).map((c) => {
    const activity = c.requirements.map((r) => r.last_activity_at.getTime());
    return {
      id: c.id,
      full_name: c.full_name ?? c.profile?.full_name ?? null,
      has_profile: c.profile_id !== null,
      status: c.status,
      contacts: c.contacts.map((ct) => ({
        kind: ct.kind,
        masked: maskContactValue(ct.kind, ct.value),
        is_whatsapp: ct.is_whatsapp,
      })),
      requirement_count: c.requirements.length,
      live_requirement_count: c.requirements.filter((r) => LIVE.includes(r.status)).length,
      last_activity_at: activity.length ? new Date(Math.max(...activity)) : null,
    };
  });

  return { hits, truncated: rows.length > limit, interpreted };
}

/**
 * The scope half of the lookup, as a Prisma clause. `null` = unscoped.
 *
 * Only `intake_agent` is scoped here, because it is the only scoped role
 * `customer.find` grants at all. An agent with no city assignment gets a clause
 * that matches only what they created — fail-closed, like the matrix.
 */
function searchScopeClause(actor: Actor): Prisma.CustomerWhereInput | null {
  if (actor.role !== 'intake_agent' && actor.role !== 'call_center_agent') return null;
  const cityIds = [...(actor.cityIds ?? [])];
  return {
    OR: [
      ...(cityIds.length
        ? [
            { requirements: { some: { city_id: { in: cityIds } } } },
            { inquiries: { some: { listing: { sub_city: { city_id: { in: cityIds } } } } } },
          ]
        : []),
      { created_by_id: actor.id },
    ],
  };
}
