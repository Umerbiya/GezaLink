'use server';

/**
 * Advisor read-only Deal view (docs/advisor/sep_25_implementationplan.md
 * Phase 5, §2.15 / §4 Phase 5). `ListingTransaction` stays closer-owned —
 * commission and agreement-code integrity depend on the designated closer
 * entering the bound code (transactions.ts, D10); an advisor never closes. The
 * advisor may only look.
 *
 *
 * Stages are derived from the real DealVerificationStatus + Agreement.status +
 * the §10 integrity-hold signal (deal-integrity.ts) — NOT the spec's "Agreement
 * pending" / "Payment pending" tabs, which have no backing field. By the time a
 * ListingTransaction exists its Agreement is already `photo_uploaded`
 * (close_broker_deal_v2 enforces that at close), so
 * those two spec states can't actually occur post-close; the real intermediate
 * state is the §10 integrity hold (finance.ts's verifyDeal gate), surfaced here
 * as `needs_approval`. Agreement status is still surfaced per-row as a card
 * field — see §2.16: no separate Agreements route.
 */

import { prisma, type Prisma } from '@Gezalink/database';
import { appError, err } from './errors';
import { getMyProfile } from './profile';
import { integrityHoldReason } from './deal-integrity';
import { getSystemSettings } from './system-settings';

const ADVISOR_DEALS_ROLES = ['super_admin', 'advisor', 'city_admin', 'subcity_admin'];
const NO_MATCH_UUID = '00000000-0000-0000-0000-000000000000';

export type AdvisorDealStage = 'needs_approval' | 'awaiting_verification' | 'completed' | 'rejected';

export interface AdvisorDealRow {
  id: string;
  stage: AdvisorDealStage;
  /** Set only when stage === 'needs_approval' (§10 integrity hold). */
  holdReason: string | null;
  /** Set only when stage === 'rejected': the deal's
   *  `correction_reason` / `abandon_reason` on the deal (P3.1). The `rejected` stage now
   *  means "sent back for correction, or abandoned". */
  rejectionReason: string | null;
  listing: { id: string; title: string; city: string; subCity: string };
  /** The requirement the deal's offer belongs to; null for a pre-workflow deal. */
  requirementId: string | null;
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
        correction_reason: true,
        abandon_reason: true,
        accepted_offer_amount: true,
        tenant_confirmation_status: true,
        variance_approved_at: true,
        agreed_amount_variance_pct: true,
        buyer_name: true,
        seller_name: true,
        payment_channel: true,
        payment_reference: true,
        offer: { select: { requirement_id: true } },
        agreement: { select: { status: true } },
        listing: {
          select: { id: true, title: true, sub_city: { select: { name: true, city: { select: { name: true } } } } },
        },
      },
      orderBy: { closed_at: 'desc' },
      take: 200,
    });

    const tolerancePct = (await getSystemSettings()).variance_tolerance_pct;
    const rows: AdvisorDealRow[] = transactions.map((t) => {
      let stage: AdvisorDealStage;
      let holdReason: string | null = null;
      if (t.verification_status === 'verified') {
        stage = 'completed';
      } else if (
        t.verification_status === 'rejected' ||
        t.verification_status === 'correction_requested' ||
        t.verification_status === 'abandoned'
      ) {
        stage = 'rejected';
      } else {
        const hold = integrityHoldReason(
          {
            closing_price: t.closing_price,
            accepted_offer_amount: t.accepted_offer_amount,
            tenant_confirmation_status: t.tenant_confirmation_status,
            agreed_amount_variance_pct: t.agreed_amount_variance_pct,
          },
          tolerancePct,
        );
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
        rejectionReason:
          stage === 'rejected' ? (t.verification_status === 'abandoned' ? t.abandon_reason : t.correction_reason) : null,
        listing: {
          id: t.listing.id,
          title: t.listing.title,
          city: t.listing.sub_city.city.name,
          subCity: t.listing.sub_city.name,
        },
        requirementId: t.offer?.requirement_id ?? null,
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
