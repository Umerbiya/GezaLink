/**
 * The finance half of the deal boundary.
 *
 * Closing a deal is SQL only: `close_broker_deal_v2` validates the agreement code
 * and consumes it (docs/oct_19/implementation_plan.md P1.3). The TS copy that
 * lived here (`validateAndConsumeAgreementCode`) was deleted with the TS close.
 *
 * `fulfillRequirementForDeal` runs when finance verifies a deal: the requirement it
 * served is fulfilled in the same transaction, which runs the terminal cascade
 * (`_requirement_terminal_cascade`): the requirement's other open offers withdrawn,
 * its open showings cancelled.
 */

import { Prisma } from '@Gezalink/database';

import type { Db } from './customers';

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
