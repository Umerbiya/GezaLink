/**
 * `identity` — read models.
 *
 * Everything here runs inside `withUser` as `authenticated`. Row security shows a lister their own verifications and a moderator
 * all of them (migration `20261201160000_v2_listing_lifecycle`), so a row that is not the caller's is `null`, the same as one that
 * does not exist. What `authenticated` cannot read (a profile, an agency) comes through the SECURITY DEFINER functions of
 * `20261201220000_v2_verification_badges`.
 */

import type { Prisma } from '@Gezalink/database';

import type { Tx } from '../../core/tx';

export type VerificationRecord = Prisma.VerificationGetPayload<Record<string, never>>;

export async function findVerification(tx: Tx, id: string): Promise<VerificationRecord | null> {
  return tx.verification.findFirst({ where: { id } });
}

export async function verificationsOf(tx: Tx, profileId: string): Promise<VerificationRecord[]> {
  return tx.verification.findMany({ where: { profile_id: profileId }, orderBy: { created_at: 'desc' } });
}

export async function findOpenSubmission(tx: Tx, profileId: string, kind: 'identity' | 'business_license'): Promise<VerificationRecord | null> {
  return tx.verification.findFirst({ where: { profile_id: profileId, kind, status: 'submitted' } });
}

/** An approved row that still counts: the same predicate as `_profile_trust_badges`. */
export async function findLiveApproval(tx: Tx, profileId: string, kind: 'identity' | 'business_license', now: Date): Promise<VerificationRecord | null> {
  const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
  return tx.verification.findFirst({
    where: { profile_id: profileId, kind, status: 'approved', OR: [{ expires_on: null }, { expires_on: { gte: day } }] },
  });
}

export async function hasApprovedPhone(tx: Tx, profileId: string): Promise<boolean> {
  return (await tx.verification.count({ where: { profile_id: profileId, kind: 'phone', status: 'approved' } })) > 0;
}

/** A verified phone, or the caller's verified email (SQL `_my_contact_verified`, which answers for the caller only). */
export async function hasVerifiedContact(tx: Tx, profileId: string): Promise<boolean> {
  if (await hasApprovedPhone(tx, profileId)) return true;
  const rows = await tx.$queryRaw<{ ok: boolean }[]>`SELECT public._my_contact_verified(${profileId}::uuid) AS ok`;
  return rows[0]?.ok === true;
}

export interface AccountFacts {
  /** NULL until the person first lists or becomes an agency. */
  account_type: string | null;
  full_name: string;
  agency_name: string | null;
}

/** The caller's account type and names, through `my_account_facts()` (`authenticated` has no grant on `profiles`). */
export async function myAccountFacts(tx: Tx): Promise<AccountFacts | null> {
  const rows = await tx.$queryRaw<AccountFacts[]>`SELECT account_type, full_name, agency_name FROM public.my_account_facts()`;
  return rows[0] ?? null;
}
