'use server';
/**
 * Advisor ownership continuity (Phase 3b — docs/advisor-role-implementation-plan.md
 * §9 step 5; third-order review §17 Phase 3b).
 *
 * Resolves who should OWN a lead's case, for the Path-A (ContactAttempt → Lead)
 * side. Path B doesn't come through here at all — an accepted offer already has
 * `assigned_advisor_id`, and `_attach_or_create_offer_lead` copies it onto the lead
 * in the same transaction that creates it (marketplace-app/db/2026-09-23-lead-owning-advisor.sql).
 *
 * This is a thin wrapper over the `resolve_offer_advisor(listing, tenant)` RPC, on
 * purpose. Everything that decides WHO — continuity with the advisor already
 * working this customer, then sub-city → city → platform tiering, then the
 * transitional legacy-agent tier, with a least-loaded tiebreak inside whichever
 * tier wins — lives in that one SQL function
 * (marketplace-app/db/2026-09-23-advisor-continuity-resolver.sql). Keeping the
 * policy there rather than mirroring it here is the third-order review §15's
 * explicit conclusion: "a second Prisma/TypeScript implementation of advisor
 * assignment is confirmed unnecessary". Passing the tenant is what makes the
 * customer-continuity tier (first audit C2.3) fire for leads as well as offers.
 *
 * Returns null when nothing resolves — no advisors or agents provisioned, or the
 * RPC isn't deployed yet. Every caller treats that as "leave the lead unowned" and
 * carries on; ownership is a continuity improvement, never a gate on qualifying a
 * lead.
 *
 * Plain server-side module invoked from other server actions, same shape as
 * assignment.ts.
 */
import { prisma } from '@Gezalink/database';

export async function resolveOwningAdvisorId(input: {
  listingId: string;
  /**
   * profiles.id of the authenticated tenant, when the lead has one. Null for a
   * guest lead, which degrades to plain tiered assignment with no continuity —
   * there is no identity to be continuous with.
   */
  tenantId?: string | null;
}): Promise<string | null> {
  try {
    const rows = await prisma.$queryRaw<{ advisor_id: string | null }[]>`
      select public.resolve_offer_advisor(${input.listingId}::uuid, ${input.tenantId ?? null}::uuid) as advisor_id
    `;
    return rows[0]?.advisor_id ?? null;
  } catch (e) {
    // A missing/failing RPC must not fail the qualification it was called from.
    // Note the two-argument signature ships in
    // marketplace-app/db/2026-09-23-advisor-continuity-resolver.sql — against an
    // older database this throws, is swallowed here, and the lead is simply left
    // unowned rather than qualification breaking.
    console.error('[resolveOwningAdvisorId] resolve_offer_advisor failed', e);
    return null;
  }
}
