'use server';

import { prisma, Prisma } from '@Gezalink/database';

import { appError, ok, err, type ServerActionResult } from './errors';
import { getMyProfile } from './profile';

/**
 * §10 premium-broker integrity metrics (Phase 5) — QUERYABLE ONLY. Surfaces the
 * three tracked signals per broker so oversight can see them; it does NOT revoke
 * premium status or gate anything. Whether revocation is automatic at a threshold
 * or always a human review is an open product decision (see PHASE5_HANDOFF).
 *
 *   • variance_rate — share of the broker's agreement-verified deals (that have an
 *     accepted-offer basis) where closing was >10% below the accepted offer.
 *   • mismatch_rate — share of the broker's answered tenant confirmations that
 *     came back `mismatch`.
 *   • dispute_rate — disputes raised on the broker's listings, over their deals.
 *
 * Manual-override verifications are excluded from variance (verified_via filter),
 * so an override can never distort the metric — matching Objective 0's intent.
 */

const OVERSIGHT_ROLES = ['city_admin', 'super_admin', 'city_finance'];

export interface BrokerIntegrityMetrics {
  broker_id: string;
  total_deals: number;
  variance_basis: number; // agreement-verified deals with an accepted-offer basis
  variance_flagged: number;
  variance_rate: number; // 0..1
  confirmation_answered: number;
  confirmation_mismatch: number;
  mismatch_rate: number; // 0..1
  disputes: number;
  dispute_rate: number; // 0..1
}

interface Agg {
  total_deals: bigint;
  variance_basis: bigint;
  variance_flagged: bigint;
  confirmation_answered: bigint;
  confirmation_mismatch: bigint;
  disputes: bigint;
}

const rate = (num: bigint, den: bigint): number => (den > BigInt(0) ? Number(num) / Number(den) : 0);

export async function getBrokerIntegrityMetrics(brokerId: string): Promise<ServerActionResult<BrokerIntegrityMetrics>> {
  const { data: actor } = await getMyProfile();
  if (!actor) return err('UNAUTHORIZED', 'You are not signed in.');
  if (!OVERSIGHT_ROLES.includes(actor.role)) return err('FORBIDDEN', 'Oversight roles only.');

  const rows = await prisma.$queryRaw<Agg[]>(Prisma.sql`
    SELECT
      COUNT(*)                                                              AS total_deals,
      COUNT(*) FILTER (
        WHERE t.verification_status = 'verified' AND t.verified_via = 'agreement'
          AND t.accepted_offer_amount IS NOT NULL AND t.accepted_offer_amount > 0
      )                                                                     AS variance_basis,
      COUNT(*) FILTER (
        WHERE t.verification_status = 'verified' AND t.verified_via = 'agreement'
          AND t.accepted_offer_amount IS NOT NULL AND t.accepted_offer_amount > 0
          AND t.closing_price < t.accepted_offer_amount * 0.9
      )                                                                     AS variance_flagged,
      COUNT(*) FILTER (WHERE t.tenant_confirmation_status IN ('confirmed', 'mismatch')) AS confirmation_answered,
      COUNT(*) FILTER (WHERE t.tenant_confirmation_status = 'mismatch')     AS confirmation_mismatch,
      (
        SELECT COUNT(*) FROM public.disputes d
        JOIN public.showing_requests sr ON sr.id = d.showing_request_id
        JOIN public.listings dl ON dl.id = sr.listing_id
        WHERE dl.local_broker_id = ${brokerId}::uuid
      )                                                                     AS disputes
    FROM public.listing_transactions t
    JOIN public.listings l ON l.id = t.listing_id
    WHERE l.local_broker_id = ${brokerId}::uuid
  `);

  const a = rows[0];
  if (!a) return { data: null, error: appError('NOT_FOUND', 'No data for this broker.') };

  return ok({
    broker_id: brokerId,
    total_deals: Number(a.total_deals),
    variance_basis: Number(a.variance_basis),
    variance_flagged: Number(a.variance_flagged),
    variance_rate: rate(a.variance_flagged, a.variance_basis),
    confirmation_answered: Number(a.confirmation_answered),
    confirmation_mismatch: Number(a.confirmation_mismatch),
    mismatch_rate: rate(a.confirmation_mismatch, a.confirmation_answered),
    disputes: Number(a.disputes),
    dispute_rate: rate(a.disputes, a.total_deals),
  });
}
