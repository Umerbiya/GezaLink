'use server';

/**
 * Advisor read-only Deal view (docs/advisor/sep_25_implementationplan.md
 * Phase 5, §2.15 / §4 Phase 5). `ListingTransaction` stays closer-owned —
 * commission and agreement-code integrity depend on the designated closer
 * entering the bound code (transactions.ts, D10); an advisor never closes. The
 * advisor may only look.
 *
 * Scope (workflow Phase 2.8): through the deal's OFFER to its REQUIREMENT, never a
 * lead. The advisor sees the deals of requirements they currently own; a City
 * Admin sees their city's (`requirement.city_id`), a SubCity Admin their
 * sub-city's advisors', super_admin every advisor-owned deal. This replaces the
 * `lead.owning_advisor_id` scope, which dropped every deal whose lead was
 * archived by the backfill ("legacy agent rows vanish from oversight").
 *
 * Stages are derived from the real DealVerificationStatus + Agreement.status +
 * the §10 integrity-hold signal (deal-integrity.ts) — NOT the spec's "Agreement
 * pending" / "Payment pending" tabs, which have no backing field. By the time a
 * ListingTransaction exists its Agreement is already `photo_uploaded`
 * (validateAndConsumeAgreementCode enforces that at close, transactions.ts), so
 * those two spec states can't actually occur post-close; the real intermediate
 * state is the §10 integrity hold (finance.ts's verifyDeal gate), surfaced here
 * as `needs_approval`. Agreement status is still surfaced per-row as a card
 * field — see §2.16: no separate Agreements route.
 */

import { prisma, type Prisma } from '@Gezalink/database';
import { appError, err } from './errors';
import { getMyProfile } from './profile';
import { integrityHoldReason } from './deal-integrity';

const ADVISOR_DEALS_ROLES = ['super_admin', 'advisor', 'city_admin', 'subcity_admin'];
const NO_MATCH_UUID = '00000000-0000-0000-0000-000000000000';

export type AdvisorDealStage = 'needs_approval' | 'awaiting_verification' | 'completed' | 'rejected';

export interface AdvisorDealRow {
  id: string;
  stage: AdvisorDealStage;
  /** Set only when stage === 'needs_approval' (§10 integrity hold). */
  holdReason: string | null;
  /** Set only when stage === 'rejected' — pulled from the AuditLog note, since
   *  rejection carries no dedicated column (rejectDeal, finance.ts). */
  rejectionReason: string | null;
  listing: { id: string; title: string; city: string; subCity: string };
  /** The requirement the deal's offer belongs to; null for a pre-workflow deal. */
  requirementId: string | null;
  /** Legacy: the pre-workflow lead, for the old case page until Stage 3. */
  leadId: string | null;
  contractType: string | null;
  closingPrice: string;
  closedAt: string;
  /** Null only for a legacy/manual-override-eligible transaction with no
   *  linked Agreement (finance.ts's verifyDealManualOverride path). */
  agreementStatus: string | null;
  tenantConfirmationStatus: string;
  buyerName: string | null;
  sellerName: string | null;
  paymentChannel: string | null;
  paymentReference: string | null;
}

export async function getAdvisorDeals(): Promise<{ data: AdvisorDealRow[] | null; error: ReturnType<typeof appError> | null }> {
  const { data: actor } = await getMyProfile();
  if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
  if (!ADVISOR_DEALS_ROLES.includes(actor.role)) {
    return { data: null, error: appError('FORBIDDEN', 'Advisors only.') };
  }

  let scope: Prisma.ListingTransactionWhereInput;
  if (actor.role === 'super_admin') {
    scope = { offer: { requirement: { current_advisor_id: { not: null } } } };
  } else if (actor.role === 'city_admin') {
    const cityAdmin = await prisma.cityAdminProfile.findUnique({ where: { id: actor.id }, select: { assigned_city_id: true } });
    scope = { offer: { requirement: { city_id: cityAdmin?.assigned_city_id ?? NO_MATCH_UUID } } };
  } else if (actor.role === 'subcity_admin') {
    const subcityAdmin = await prisma.subCityAdminProfile.findUnique({ where: { id: actor.id }, select: { assigned_sub_city_id: true } });
    scope = { offer: { requirement: { current_advisor: { advisor: { assigned_sub_city_id: subcityAdmin?.assigned_sub_city_id ?? NO_MATCH_UUID } } } } };
  } else {
    scope = { offer: { requirement: { current_advisor_id: actor.id } } };
  }

  try {
    const transactions = await prisma.listingTransaction.findMany({
      where: scope,
      select: {
        id: true,
        closing_price: true,
        closed_at: true,
        contract_type: true,
        verification_status: true,
        accepted_offer_amount: true,
        tenant_confirmation_status: true,
        variance_approved_at: true,
        buyer_name: true,
        seller_name: true,
        payment_channel: true,
        payment_reference: true,
        lead_id: true,
        offer: { select: { requirement_id: true } },
        agreement: { select: { status: true } },
        listing: {
          select: { id: true, title: true, sub_city: { select: { name: true, city: { select: { name: true } } } } },
        },
      },
      orderBy: { closed_at: 'desc' },
      take: 200,
    });

    // Rejection reasons live on AuditLog, not a transaction column — fetch only
    // for the rejected subset (rejectDeal, finance.ts).
    const rejectedIds = transactions.filter((t) => t.verification_status === 'rejected').map((t) => t.id);
    const rejectionNotes = rejectedIds.length
      ? await prisma.auditLog.findMany({
          where: { entity_type: 'listing_transaction', entity_id: { in: rejectedIds }, action: 'verification_rejected' },
          select: { entity_id: true, note: true, created_at: true },
          orderBy: { created_at: 'desc' },
        })
      : [];
    const reasonByTxn = new Map<string, string | null>();
    for (const r of rejectionNotes) {
      if (!reasonByTxn.has(r.entity_id)) reasonByTxn.set(r.entity_id, r.note);
    }

    const rows: AdvisorDealRow[] = transactions.map((t) => {
      let stage: AdvisorDealStage;
      let holdReason: string | null = null;
      if (t.verification_status === 'verified') {
        stage = 'completed';
      } else if (t.verification_status === 'rejected') {
        stage = 'rejected';
      } else {
        const hold = integrityHoldReason({
          closing_price: t.closing_price,
          accepted_offer_amount: t.accepted_offer_amount,
          tenant_confirmation_status: t.tenant_confirmation_status,
        });
        if (hold && !t.variance_approved_at) {
          stage = 'needs_approval';
          holdReason = hold;
        } else {
          stage = 'awaiting_verification';
        }
      }

      return {
        id: t.id,
        stage,
        holdReason,
        rejectionReason: t.verification_status === 'rejected' ? (reasonByTxn.get(t.id) ?? null) : null,
        listing: {
          id: t.listing.id,
          title: t.listing.title,
          city: t.listing.sub_city.city.name,
          subCity: t.listing.sub_city.name,
        },
        requirementId: t.offer?.requirement_id ?? null,
        leadId: t.lead_id,
        contractType: t.contract_type,
        closingPrice: t.closing_price.toString(),
        closedAt: t.closed_at.toISOString(),
        agreementStatus: t.agreement?.status ?? null,
        tenantConfirmationStatus: t.tenant_confirmation_status,
        buyerName: t.buyer_name,
        sellerName: t.seller_name,
        paymentChannel: t.payment_channel,
        paymentReference: t.payment_reference,
      };
    });

    return { data: rows, error: null };
  } catch (e) {
    console.error('[getAdvisorDeals]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}
