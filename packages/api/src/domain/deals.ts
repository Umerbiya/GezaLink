/**
 * Deals and the agreement-code boundary (implementation plan Stage 2, Phase 2.8,
 * decision D10).
 *
 * ---------------------------------------------------------------------------
 * What this replaces
 * ---------------------------------------------------------------------------
 * `agreements.ts#validateAndConsumeAgreementCode`, which resolved "the actor's own
 * photographed agreement on this listing" and required the closer to be both the
 * agreement's `filled_by_id` and the code's allocatee. That coupling is why an
 * advisor-captured agreement on a Premium Broker's listing deadlocked (AG2) and why
 * a City Admin fallback closer failed `wrong_owner` (AG3).
 *
 * ---------------------------------------------------------------------------
 * The rule (stage-2.md §2.8, mirrored in SQL by `close_broker_deal_v2`)
 * ---------------------------------------------------------------------------
 * 1. The deal closes ONE OFFER. The agreement is the one with `offer_id = offer` at
 *    `photo_uploaded` (`agreement_not_ready`); whoever filled it.
 * 2. The serial the closer enters must be a live code (`unknown_code`,
 *    `code_voided`, `code_already_consumed`) and must be the agreement's BOUND code
 *    (`code_mismatch`). The code moves `bound_to_agreement -> consumed_on_deal`.
 * 3. Compatibility window: an agreement photographed through the 3-arg photo call
 *    has no bound code. The close binds it and consumes it in one step, but only if
 *    the code is allocated to the agreement's `filled_by_id` (`wrong_owner`).
 *    `code_not_bound` stays reserved until 5.3 removes that overload (stage-2.md
 *    §2.8 deviation 1).
 *
 * This runs inside the caller's `$transaction`, so consuming the code and creating
 * the `ListingTransaction` commit or roll back together.
 *
 * `fulfillRequirementForDeal` is the other half of the finance boundary: when
 * finance verifies a deal, the requirement it served is fulfilled in the same
 * transaction, which runs the terminal cascade (`_requirement_terminal_cascade`) —
 * the requirement's other open offers withdrawn, its open showings cancelled.
 */

import { Prisma } from '@Gezalink/database';

import type { Db } from './customers';

/** The wire codes a rejected close can carry. */
export type AgreementCodeRejectReason =
  | 'unknown_code'
  | 'code_voided'
  | 'code_already_consumed'
  | 'wrong_owner'
  | 'agreement_not_ready'
  | 'code_mismatch';

export type ConsumeAgreementCodeResult =
  | { ok: true; agreementId: string; codeId: string; boundAtClose: boolean }
  | { ok: false; reason: AgreementCodeRejectReason };

interface CodeRow {
  id: string;
  status: string;
  allocated_to_id: string | null;
}

/**
 * Validate the entered serial against the offer's agreement and consume it.
 * Does NOT create the `ListingTransaction`; the caller does, in the same
 * transaction, and then sets `agreements.transaction_id`.
 */
export async function validateAndConsumeAgreementCode(
  tx: Prisma.TransactionClient,
  closerId: string,
  offerId: string,
  serialNumber: string,
): Promise<ConsumeAgreementCodeResult> {
  const serial = serialNumber.trim();

  const agreement = await tx.agreement.findFirst({
    where: { offer_id: offerId, status: 'photo_uploaded', transaction_id: null },
    orderBy: { created_at: 'desc' },
    select: { id: true, filled_by_id: true },
  });
  if (!agreement) return { ok: false, reason: 'agreement_not_ready' };

  // Lock the code row: two closers entering the same serial at once serialize here.
  const entered = (
    await tx.$queryRaw<CodeRow[]>(
      Prisma.sql`SELECT id, status::text AS status, allocated_to_id
                   FROM agreement_codes WHERE serial_number = ${serial} FOR UPDATE`,
    )
  )[0];
  if (!entered) return { ok: false, reason: 'unknown_code' };
  if (entered.status === 'voided') return { ok: false, reason: 'code_voided' };
  if (entered.status === 'consumed_on_deal') return { ok: false, reason: 'code_already_consumed' };

  const bound = await tx.agreementCode.findUnique({
    where: { agreement_id: agreement.id },
    select: { id: true },
  });
  const closer = await tx.profile.findUnique({ where: { id: closerId }, select: { role: true } });
  if (!closer) return { ok: false, reason: 'agreement_not_ready' };
  const now = new Date();

  let boundAtClose = false;
  if (bound) {
    if (bound.id !== entered.id) return { ok: false, reason: 'code_mismatch' };
  } else {
    // Compatibility window: bind at close, only to the form's own custodian.
    if (!agreement.filled_by_id || entered.allocated_to_id !== agreement.filled_by_id) {
      return { ok: false, reason: 'wrong_owner' };
    }
    if (entered.status === 'bound_to_agreement') {
      // Bound to some OTHER agreement (this one has no code of its own).
      return { ok: false, reason: 'code_already_consumed' };
    }
    boundAtClose = true;
    await tx.agreementEvent.create({
      data: { agreement_id: agreement.id, actor_id: closerId, actor_role: closer.role, type: 'code_bound', occurred_at: now },
    });
  }

  await tx.agreementCode.update({
    where: { id: entered.id },
    data: {
      status: 'consumed_on_deal',
      agreement_id: agreement.id,
      consumed_at: now,
      ...(boundAtClose ? { bound_at: now, bound_by_id: closerId } : {}),
    },
  });
  await tx.agreementEvent.create({
    data: { agreement_id: agreement.id, actor_id: closerId, actor_role: closer.role, type: 'code_consumed', occurred_at: now },
  });

  return { ok: true, agreementId: agreement.id, codeId: entered.id, boundAtClose };
}

export interface FulfillResult {
  /** The requirement fulfilled, or null when there was nothing to fulfill. */
  requirementId: string | null;
  /** Why nothing was fulfilled, when `requirementId` is null. */
  skipped: 'no_offer' | 'no_requirement' | 'already_terminal' | null;
}

/**
 * Fulfill the requirement a verified deal served, through `_transition_requirement`
 * (which writes the terminal cascade). A pre-Phase-1 deal has no offer or no
 * requirement and is skipped; a requirement already terminal is skipped too — the
 * deal's verification must not fail on a state the cascade has already settled.
 * Call inside the same transaction that verifies the deal.
 */
export async function fulfillRequirementForDeal(
  db: Db,
  transactionId: string,
  actorId: string,
): Promise<FulfillResult> {
  const rows = await db.$queryRaw<
    { offer_id: string | null; requirement_id: string | null; status: string | null }[]
  >(Prisma.sql`
    SELECT t.offer_id, o.requirement_id, r.status::text AS status
      FROM listing_transactions t
      LEFT JOIN offers o ON o.id = t.offer_id
      LEFT JOIN property_requirements r ON r.id = o.requirement_id
     WHERE t.id = ${transactionId}::uuid`);
  const row = rows[0];
  if (!row?.offer_id) return { requirementId: null, skipped: 'no_offer' };
  if (!row.requirement_id) return { requirementId: null, skipped: 'no_requirement' };
  if (row.status === 'fulfilled' || row.status === 'cancelled' || row.status === 'expired') {
    return { requirementId: null, skipped: 'already_terminal' };
  }

  await db.$executeRaw(Prisma.sql`
    SELECT public._transition_requirement(
      ${row.requirement_id}::uuid, 'fulfilled'::"RequirementStatus", ${actorId}::uuid,
      NULL, NULL, ${transactionId}::uuid)`);
  return { requirementId: row.requirement_id, skipped: null };
}
