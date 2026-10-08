/**
 * Agreement capture and deal-close reads (implementation plan Stage 3, Phase 3.5,
 * decision D10).
 *
 * The *writes* are not here: capture is `agreements.ts` (thin `callRpcAs` actions
 * over `save_agreement_draft`, `mark_agreement_*_signed`, `register_agreement_photo`)
 * and close is `transactions.ts#closeListingDeal`. Both authorize in SQL
 * (`_require_agreement_capturer`, the designated-closer check), so this module can
 * be wrong about a button without ever being wrong about a permission.
 *
 * What it adds is what the screens could not get before:
 *
 * - **`getAgreementWorkspace`** — one offer's agreement as the viewer may act on
 *   it. Each step's access comes from the matrix (`agreement.*`) judged against
 *   the same facts the SQL uses: `_agreement_capturers(offer)` for who may start
 *   one, `filled_by_id` for who may edit and take the tenant signature, and
 *   `_designated_closer(listing)` for who may add the owner signature and the
 *   photo. A step is offered only when the status makes it the *next* one, so the
 *   screen never shows a button the state machine would refuse.
 * - **`getMyAgreementForms`** — the codes allocated to the viewer, so a custodian
 *   can see what they hold, what is on a photographed form awaiting close, and
 *   what has been consumed (D10 rule 5: custody is visible to the custodian).
 * - **`getCloseCandidates`** — the accepted, non-backup offers on a listing with
 *   the evidence a closer needs to pick one (who captured, which code is bound,
 *   whether the form is photographed).
 * - **`findAgreementEntry`** — whether the field showing screen should offer
 *   "Customer ready to sign → Fill Agreement" (an accepted offer for the showing's
 *   requirement and listing).
 *
 * Photos live in the private bucket, so this module returns the storage *key* and
 * the action layer presigns it; a domain module does not import the storage
 * client.
 */

import { prisma, type AgreementCodeStatus, type AgreementStatus, type OfferStatus } from '@Gezalink/database';

import type { Db } from './customers';
import { DomainError } from './errors';
import { offerFacts, offerScopeOf } from './offers';
import { assertCan, can, couldAct, type Actor, type ResourceScope } from './permissions';

export { AGREEMENT_STAGES, fieldsLocked, stepFor, type AgreementStage } from './agreement-steps';

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export interface AgreementRecord {
  id: string;
  /**
   * The capturer's idempotency key. Editing a draft upserts by it
   * (`save_agreement_draft`), so the edit form needs the one the draft was created with.
   */
  clientDraftId: string | null;
  status: AgreementStatus;
  filledBy: { id: string; name: string } | null;
  ownerName: string | null;
  ownerPhone: string | null;
  tenantName: string | null;
  tenantPhone: string | null;
  agreedAmount: string | null;
  leasePeriodMonths: number | null;
  otherTerms: string | null;
  tenantSignedAt: string | null;
  ownerSignedAt: string | null;
  /** Private-bucket key; the action presigns it. */
  photoKey: string | null;
  code: { serial: string; status: AgreementCodeStatus } | null;
  transactionId: string | null;
  updatedAt: string;
}

export interface AgreementAccess {
  /** Start an agreement on this offer (no agreement exists yet). */
  create: boolean;
  /** Edit the details (`draft` / `filled`, the capturer who owns the record). */
  edit: boolean;
  /** Record the tenant's signature (`filled`, the capturer who owns the record). */
  tenantSign: boolean;
  /** Record the owner's signature (`tenant_signed`, capturer or designated closer). */
  ownerSign: boolean;
  /** Attach the photographed form and its serial (`owner_signed`, capturer or closer). */
  photo: boolean;
}

export interface AgreementWorkspace {
  offer: {
    id: string;
    state: OfferStatus | null;
    backup: boolean;
    amount: string;
    requirementId: string | null;
    customer: { id: string | null; name: string | null };
    advisor: { id: string; name: string } | null;
    listing: { id: string; title: string; subCity: string; city: string; purpose: string };
    ownerName: string | null;
    ownerPhone: string | null;
  };
  /** Accepted and not a Tier-2 backup: the only offer an agreement can capture. */
  capturable: boolean;
  agreement: AgreementRecord | null;
  access: AgreementAccess;
  /** The viewer may finalize the deal (the cascade's closer; never an advisor). */
  viewerIsCloser: boolean;
  /** Codes the viewer holds that are free to put on a form. */
  myFreeCodes: Array<{ id: string; serial: string }>;
}

export interface MyAgreementForms {
  counts: { allocated: number; bound: number; consumed: number };
  rows: Array<{
    id: string;
    serial: string;
    status: AgreementCodeStatus;
    allocatedAt: string | null;
    boundAt: string | null;
    consumedAt: string | null;
    agreement: { id: string; status: AgreementStatus; listingTitle: string; customerName: string | null } | null;
  }>;
}

export interface CloseCandidate {
  offerId: string;
  amount: string;
  customerName: string | null;
  advisorName: string | null;
  requirementId: string | null;
  /** A Tier-2 reserve suspended it. Listed, never closable. */
  backup: boolean;
  /** The deal that already closed this offer, if any. */
  dealId: string | null;
  agreement: {
    id: string;
    status: AgreementStatus;
    capturedBy: string | null;
    codeSerial: string | null;
    codeStatus: AgreementCodeStatus | null;
    photoKey: string | null;
  } | null;
  /** The form is photographed and its code bound: the closer can enter the serial. */
  ready: boolean;
  /** Completed showings of this requirement on this listing (for the close form's attach list). */
  showings: Array<{ id: string; completedAt: string | null }>;
}

export interface CloseCandidates {
  designatedCloser: { id: string; name: string } | null;
  viewerIsCloser: boolean;
  candidates: CloseCandidate[];
}

export interface AgreementEntry {
  offerId: string;
  agreementId: string | null;
  agreementStatus: AgreementStatus | null;
}

// ---------------------------------------------------------------------------
// Authority facts (the same ones the SQL reads)
// ---------------------------------------------------------------------------

/** `_designated_closer(listing)`: the cascade's closer, or null when nobody is eligible. */
export async function designatedCloserOf(db: Db, listingId: string): Promise<string | null> {
  const rows = await db.$queryRaw<Array<{ id: string | null }>>`
    SELECT public._designated_closer(${listingId}::uuid) AS id`;
  return rows[0]?.id ?? null;
}

/**
 * `_agreement_capturers(offer)`: who may start an agreement. The function raises
 * `offer_not_accepted` for an offer that is not accepted, or is a backup — that is
 * "no capturers" here, because the screen says so rather than failing.
 */
export async function capturerIdsOf(db: Db, offerId: string): Promise<string[]> {
  try {
    const rows = await db.$queryRaw<Array<{ profile_id: string }>>`
      SELECT profile_id FROM public._agreement_capturers(${offerId}::uuid)`;
    return rows.map((r) => r.profile_id);
  } catch (e) {
    const message = e instanceof Error ? e.message : String(e);
    if (message.includes('offer_not_accepted')) return [];
    throw e;
  }
}

const AGREEMENT_SELECT = {
  id: true,
  client_draft_id: true,
  status: true,
  filled_by_id: true,
  filled_by: { select: { id: true, full_name: true } },
  owner_name: true,
  owner_phone: true,
  tenant_name: true,
  tenant_phone: true,
  agreed_amount: true,
  lease_period_months: true,
  other_terms: true,
  tenant_signed_at: true,
  owner_signed_at: true,
  transaction_id: true,
  updated_at: true,
  photo_document: { select: { storage_url: true } },
  code: { select: { serial_number: true, status: true } },
} as const;

type AgreementRow = NonNullable<Awaited<ReturnType<typeof findLatestAgreement>>>;

function findLatestAgreement(db: Db, offerId: string) {
  return db.agreement.findFirst({
    where: { offer_id: offerId },
    orderBy: { updated_at: 'desc' },
    select: AGREEMENT_SELECT,
  });
}

function toRecord(a: AgreementRow): AgreementRecord {
  return {
    id: a.id,
    clientDraftId: a.client_draft_id,
    status: a.status,
    filledBy: a.filled_by ? { id: a.filled_by.id, name: a.filled_by.full_name } : null,
    ownerName: a.owner_name,
    ownerPhone: a.owner_phone,
    tenantName: a.tenant_name,
    tenantPhone: a.tenant_phone,
    agreedAmount: a.agreed_amount?.toString() ?? null,
    leasePeriodMonths: a.lease_period_months,
    otherTerms: a.other_terms,
    tenantSignedAt: a.tenant_signed_at?.toISOString() ?? null,
    ownerSignedAt: a.owner_signed_at?.toISOString() ?? null,
    photoKey: a.photo_document?.storage_url ?? null,
    code: a.code ? { serial: a.code.serial_number, status: a.code.status } : null,
    transactionId: a.transaction_id,
    updatedAt: a.updated_at.toISOString(),
  };
}

/** Which of the five capture steps the viewer is offered, given the state. Pure. */
export function agreementAccess(
  actor: Actor,
  args: {
    capturable: boolean;
    status: AgreementStatus | null;
    scope: ResourceScope;
  },
): AgreementAccess {
  const { capturable, status, scope } = args;
  if (!capturable) return { create: false, edit: false, tenantSign: false, ownerSign: false, photo: false };
  return {
    create: status === null && can(actor, 'agreement.create', scope),
    edit: (status === 'draft' || status === 'filled') && can(actor, 'agreement.edit', scope),
    tenantSign: status === 'filled' && can(actor, 'agreement.tenant_signed', scope),
    ownerSign: status === 'tenant_signed' && can(actor, 'agreement.owner_signed', scope),
    photo: status === 'owner_signed' && can(actor, 'agreement.photo', scope),
  };
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

/**
 * The agreement workspace for an offer, or — given only an agreement id — for the
 * offer it captures. An actor who is neither in oversight scope of the offer nor
 * one of its capturers / its closer sees `offer_not_found`, so an id cannot be
 * probed.
 */
export async function getAgreementWorkspace(
  ref: { offerId: string } | { agreementId: string },
  actor: Actor,
  db: Db = prisma,
): Promise<AgreementWorkspace> {
  let offerId: string;
  if ('offerId' in ref) {
    offerId = ref.offerId;
  } else {
    const a = await db.agreement.findUnique({ where: { id: ref.agreementId }, select: { offer_id: true } });
    if (!a?.offer_id) throw new DomainError('agreement_not_found');
    offerId = a.offer_id;
  }

  const facts = await offerFacts(db, offerId);
  const row = await db.offer.findUniqueOrThrow({
    where: { id: offerId },
    select: {
      current_amount: true,
      backup_queued_at: true,
      customer: { select: { id: true, full_name: true } },
      requirement: { select: { current_advisor: { select: { id: true, full_name: true } } } },
      listing: {
        select: {
          id: true,
          title: true,
          purpose: true,
          sub_city: { select: { name: true, city: { select: { name: true } } } },
          owner: { select: { full_name: true, phone_number: true } },
        },
      },
    },
  });

  const capturable = facts.statusV2 === 'accepted' && row.backup_queued_at === null;

  // `_agreement_capturers` raises for an offer that is not capturable, and a raise
  // aborts a surrounding transaction — so it is only asked when it can answer.
  const [capturerIds, designatedCloserId, latest] = await Promise.all([
    capturable ? capturerIdsOf(db, offerId) : Promise.resolve<string[]>([]),
    designatedCloserOf(db, facts.listingId),
    findLatestAgreement(db, offerId),
  ]);
  const scope: ResourceScope = {
    ...offerScopeOf(facts),
    capturerIds,
    designatedCloserId,
    filledById: latest?.filled_by_id ?? null,
  };

  const involved =
    can(actor, 'offer.read', offerScopeOf(facts)) ||
    capturerIds.includes(actor.id) ||
    designatedCloserId === actor.id ||
    latest?.filled_by_id === actor.id;
  if (!involved) throw new DomainError('offer_not_found');

  const status = latest?.status ?? null;
  const access = agreementAccess(actor, { capturable, status, scope });

  const myFreeCodes = couldAct(actor, 'agreement_code.hold')
    ? (
        await db.agreementCode.findMany({
          where: { allocated_to_id: actor.id, status: 'allocated_to_actor' },
          orderBy: { serial_number: 'asc' },
          take: 50,
          select: { id: true, serial_number: true },
        })
      ).map((c) => ({ id: c.id, serial: c.serial_number }))
    : [];

  return {
    offer: {
      id: offerId,
      state: facts.statusV2,
      backup: row.backup_queued_at !== null,
      amount: row.current_amount.toString(),
      requirementId: facts.requirementId,
      customer: { id: row.customer?.id ?? null, name: row.customer?.full_name ?? null },
      advisor: row.requirement?.current_advisor
        ? { id: row.requirement.current_advisor.id, name: row.requirement.current_advisor.full_name }
        : null,
      listing: {
        id: row.listing.id,
        title: row.listing.title,
        subCity: row.listing.sub_city.name,
        city: row.listing.sub_city.city.name,
        purpose: row.listing.purpose,
      },
      ownerName: row.listing.owner?.full_name ?? null,
      ownerPhone: row.listing.owner?.phone_number ?? null,
    },
    capturable,
    agreement: latest ? toRecord(latest) : null,
    access,
    viewerIsCloser: designatedCloserId === actor.id && can(actor, 'deal.close', { designatedCloserId }),
    myFreeCodes,
  };
}

/** The viewer's own Agreement Codes, grouped by where they are in the lifecycle. */
export async function getMyAgreementForms(actor: Actor, db: Db = prisma): Promise<MyAgreementForms> {
  assertCan(actor, 'agreement_code.hold', {});
  const codes = await db.agreementCode.findMany({
    where: {
      allocated_to_id: actor.id,
      status: { in: ['allocated_to_actor', 'bound_to_agreement', 'consumed_on_deal'] },
    },
    orderBy: [{ allocated_at: 'desc' }, { serial_number: 'asc' }],
    take: 200,
    select: {
      id: true,
      serial_number: true,
      status: true,
      allocated_at: true,
      bound_at: true,
      consumed_at: true,
      agreement: {
        select: {
          id: true,
          status: true,
          listing: { select: { title: true } },
          offer: { select: { customer: { select: { full_name: true } } } },
        },
      },
    },
  });

  return {
    counts: {
      allocated: codes.filter((c) => c.status === 'allocated_to_actor').length,
      bound: codes.filter((c) => c.status === 'bound_to_agreement').length,
      consumed: codes.filter((c) => c.status === 'consumed_on_deal').length,
    },
    rows: codes.map((c) => ({
      id: c.id,
      serial: c.serial_number,
      status: c.status,
      allocatedAt: c.allocated_at?.toISOString() ?? null,
      boundAt: c.bound_at?.toISOString() ?? null,
      consumedAt: c.consumed_at?.toISOString() ?? null,
      agreement: c.agreement
        ? {
            id: c.agreement.id,
            status: c.agreement.status,
            listingTitle: c.agreement.listing.title,
            customerName: c.agreement.offer?.customer?.full_name ?? null,
          }
        : null,
    })),
  };
}

/**
 * The accepted offers a deal on this listing could close, for the close page's
 * picker. Only the designated closer (and `super_admin`, for support) may read it:
 * the page is the closer's, and the evidence it shows — who captured, which serial
 * is bound — is what the closer is about to attest to.
 */
export async function getCloseCandidates(listingId: string, actor: Actor, db: Db = prisma): Promise<CloseCandidates> {
  const designatedCloserId = await designatedCloserOf(db, listingId);
  assertCan(actor, 'deal.close', { designatedCloserId });

  const closer = designatedCloserId
    ? await db.profile.findUnique({ where: { id: designatedCloserId }, select: { id: true, full_name: true } })
    : null;

  const offers = await db.offer.findMany({
    where: { listing_id: listingId, status: 'accepted' },
    orderBy: { updated_at: 'desc' },
    select: {
      id: true,
      current_amount: true,
      backup_queued_at: true,
      requirement_id: true,
      customer: { select: { full_name: true } },
      requirement: { select: { current_advisor: { select: { full_name: true } } } },
      transaction: { select: { id: true } },
      agreements: {
        orderBy: { updated_at: 'desc' },
        take: 1,
        select: {
          id: true,
          status: true,
          transaction_id: true,
          filled_by: { select: { full_name: true } },
          photo_document: { select: { storage_url: true } },
          code: { select: { serial_number: true, status: true } },
        },
      },
    },
  });

  const requirementIds = offers.map((o) => o.requirement_id).filter((id): id is string => Boolean(id));
  const showings = requirementIds.length
    ? await db.showingRequest.findMany({
        where: { listing_id: listingId, requirement_id: { in: requirementIds }, status: 'completed' },
        orderBy: { scheduled_at: 'desc' },
        select: { id: true, requirement_id: true, scheduled_at: true },
      })
    : [];

  return {
    designatedCloser: closer ? { id: closer.id, name: closer.full_name } : null,
    viewerIsCloser: designatedCloserId === actor.id,
    candidates: offers.map((o) => {
      const a = o.agreements[0] ?? null;
      const backup = o.backup_queued_at !== null;
      const dealId = o.transaction?.id ?? null;
      return {
        offerId: o.id,
        amount: o.current_amount.toString(),
        customerName: o.customer?.full_name ?? null,
        advisorName: o.requirement?.current_advisor?.full_name ?? null,
        requirementId: o.requirement_id,
        backup,
        dealId,
        agreement: a
          ? {
              id: a.id,
              status: a.status,
              capturedBy: a.filled_by?.full_name ?? null,
              codeSerial: a.code?.serial_number ?? null,
              codeStatus: a.code?.status ?? null,
              photoKey: a.photo_document?.storage_url ?? null,
            }
          : null,
        ready: !backup && !dealId && a?.status === 'photo_uploaded' && a.transaction_id === null,
        showings: showings
          .filter((s) => s.requirement_id === o.requirement_id)
          .map((s) => ({ id: s.id, completedAt: s.scheduled_at?.toISOString() ?? null })),
      };
    }),
  };
}

/**
 * Whether a showing's field screen offers "Customer ready to sign → Fill
 * Agreement": an accepted, non-backup offer for the showing's requirement on its
 * listing. `null` when there is none (the customer has not accepted anything yet),
 * so the field screen shows nothing rather than a dead end.
 */
export async function findAgreementEntry(
  db: Db,
  requirementId: string | null,
  listingId: string,
): Promise<AgreementEntry | null> {
  if (!requirementId) return null;
  const offer = await db.offer.findFirst({
    where: { requirement_id: requirementId, listing_id: listingId, status: 'accepted', backup_queued_at: null },
    orderBy: { updated_at: 'desc' },
    select: { id: true, agreements: { orderBy: { updated_at: 'desc' }, take: 1, select: { id: true, status: true } } },
  });
  if (!offer) return null;
  const a = offer.agreements[0] ?? null;
  return { offerId: offer.id, agreementId: a?.id ?? null, agreementStatus: a?.status ?? null };
}
