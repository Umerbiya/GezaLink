/**
 * The TypeScript door to the money-side status columns (Oct-19 plan P2.1, parts 2 and 3):
 * deal verification, payout, agreement and agreement code. Same contract as
 * `./listing-transition.ts`: the SQL `_transition_*` functions are the only sanctioned
 * writers, the guard trigger logs (later: refuses) the rest, and each helper returns whether
 * the row moved (`false` = already there, or `from` was given and not met).
 *
 * Deliberately NOT a `'use server'` module.
 */
import type {
  AgreementCodeStatus,
  AgreementStatus,
  DealVerificationStatus,
  PayoutStatus,
  Prisma,
} from '@Gezalink/database';

export type StatusTransitionDb = Pick<Prisma.TransactionClient, '$queryRaw'>;

export async function transitionDeal(
  db: StatusTransitionDb,
  dealId: string,
  to: DealVerificationStatus,
  from?: DealVerificationStatus,
): Promise<boolean> {
  const rows = await db.$queryRaw<{ moved: boolean }[]>`
    SELECT public._transition_deal(${dealId}::uuid, ${to}::"DealVerificationStatus", ${from ?? null}::"DealVerificationStatus") AS moved`;
  return rows[0]?.moved === true;
}

export async function transitionPayout(
  db: StatusTransitionDb,
  payoutId: string,
  to: PayoutStatus,
  from?: PayoutStatus,
): Promise<boolean> {
  const rows = await db.$queryRaw<{ moved: boolean }[]>`
    SELECT public._transition_payout(${payoutId}::uuid, ${to}::"PayoutStatus", ${from ?? null}::"PayoutStatus") AS moved`;
  return rows[0]?.moved === true;
}

/** Rejects every pending / approved / payment_submitted payout of a deal; returns how many. */
export async function rejectOpenPayouts(db: StatusTransitionDb, transactionId: string): Promise<number> {
  const rows = await db.$queryRaw<{ n: number }[]>`
    SELECT public._reject_open_payouts(${transactionId}::uuid) AS n`;
  return Number(rows[0]?.n ?? 0);
}

/**
 * For a writer that passed `from` and has already read the row once outside the lock: a
 * `false` means somebody else moved it in between. Throw, so the surrounding transaction
 * rolls back instead of carrying on (creating an invoice, a ledger entry) for a state change
 * that did not happen. The `INVALID_TRANSITION:` prefix matches payouts.ts's existing errors.
 */
export async function mustTransition(moved: Promise<boolean>, what: string): Promise<void> {
  if (!(await moved)) throw new Error(`INVALID_TRANSITION: ${what} (state changed concurrently)`);
}

export async function transitionAgreement(
  db: StatusTransitionDb,
  agreementId: string,
  to: AgreementStatus,
  from?: AgreementStatus,
): Promise<boolean> {
  const rows = await db.$queryRaw<{ moved: boolean }[]>`
    SELECT public._transition_agreement(${agreementId}::uuid, ${to}::"AgreementStatus", ${from ?? null}::"AgreementStatus") AS moved`;
  return rows[0]?.moved === true;
}

export async function transitionAgreementCode(
  db: StatusTransitionDb,
  codeId: string,
  to: AgreementCodeStatus,
  from?: AgreementCodeStatus,
): Promise<boolean> {
  const rows = await db.$queryRaw<{ moved: boolean }[]>`
    SELECT public._transition_agreement_code(${codeId}::uuid, ${to}::"AgreementCodeStatus", ${from ?? null}::"AgreementCodeStatus") AS moved`;
  return rows[0]?.moved === true;
}
