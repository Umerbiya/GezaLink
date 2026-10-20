import type { BrokerDeal, CommissionPreview, DealClosureValues, DealFilterBucket, DealResubmitValues, PaymentAccountRow } from '@/types';
import { buildCloseDealRequest, buildResubmitDealRequest } from '@/lib/deal-payload';
import { rpc, type Result } from './rpc';

/**
 * Deal-closure copy that differs from the shared map. `code_mismatch` here is the AGREEMENT serial
 * (the shared map's copy is about the showing's SMS code), and the serial the closer enters is
 * checked against the form the capturer photographed, not against anything the tenant received.
 */
const CLOSE_DEAL_MESSAGES: Record<string, string> = {
  code_mismatch: "That code doesn't match the agreement form for this offer. Re-enter the serial printed on the signed form.",
  wrong_owner: 'That agreement code is not allocated to the person who filled the agreement.',
};

export function listBrokerDeals(bucket: DealFilterBucket) {
  return rpc<BrokerDeal[]>('list_broker_deals', { p_bucket: bucket });
}

/**
 * One deal. `dealId` is the payout id once City Finance has verified the deal, or
 * the listing_transaction id while it is still pending verification (a payout row
 * doesn't exist yet — audit A2). The RPC accepts either; its parameter keeps the
 * name `p_payout_id` because renaming it is a PostgREST signature change.
 */
export function getBrokerDeal(dealId: string) {
  return rpc<BrokerDeal>('get_broker_deal', { p_payout_id: dealId });
}

/** Active company bank/wallet accounts for the accepted offer's listing's city. */
export function getDealPaymentAccounts(offerId: string) {
  return rpc<PaymentAccountRow[]>('list_deal_payment_accounts_v2', { p_offer_id: offerId });
}

/**
 * Live total commission for the price/contract type entered so far — never editable,
 * always system-computed. `closingPrice` is an ETB decimal string (no-float rule);
 * PostgREST coerces it to the RPC's `numeric` parameter.
 */
export function getDealCommissionPreview(offerId: string, closingPrice: string, contractType: 'rental' | 'sale') {
  return rpc<CommissionPreview>('get_deal_commission_preview_v2', {
    p_offer_id: offerId,
    p_closing_price: closingPrice,
    p_contract_type: contractType,
  });
}

/**
 * Premium-only deal closure (pr-broker §8.3), against an explicit accepted offer
 * (`close_broker_deal_v2`). Errors the screen should expect: `deal_exists`,
 * `offer_not_accepted`, `agreement_not_ready`, `code_mismatch`, `forbidden`,
 * `listing_not_closeable`.
 */
export async function closeDeal(offerId: string, values: DealClosureValues): Promise<Result<{ transaction_id: string }>> {
  let request;
  try {
    request = buildCloseDealRequest(offerId, values);
  } catch (e) {
    return { data: null, error: e instanceof Error ? e.message : 'Something went wrong.' };
  }
  return rpc<{ transaction_id: string }>('close_broker_deal_v2', request, CLOSE_DEAL_MESSAGES);
}

/**
 * The closer fixes a deal City Finance sent back and resubmits it (`resubmit_broker_deal`).
 * Errors to expect: `deal_not_correctable`, `forbidden`, `invalid_input`.
 */
export async function resubmitDeal(dealId: string, values: DealResubmitValues): Promise<Result<{ transaction_id: string }>> {
  let request;
  try {
    request = buildResubmitDealRequest(dealId, values);
  } catch (e) {
    return { data: null, error: e instanceof Error ? e.message : 'Something went wrong.' };
  }
  return rpc<{ transaction_id: string }>('resubmit_broker_deal', request);
}

/** End a deal awaiting correction (`abandon_deal`): the offer falls through, the listing reopens. */
export function abandonDeal(dealId: string, reason: string) {
  return rpc<{ transaction_id: string; listing_reopened: boolean }>('abandon_deal', {
    p_deal_id: dealId,
    p_reason: reason.trim(),
  });
}

/**
 * P4.7: the payee disputes the deal or holds the payout (`raise_dispute`). A payout dispute
 * freezes that payout until staff resolve it. Errors to expect: `dispute_exists`, `forbidden`,
 * `payout_not_disputable`, `reason_required`.
 */
export function raiseDispute(subject: { type: 'deal' | 'payout'; id: string }, reason: string) {
  return rpc<{ id: string; subject_type: string }>('raise_dispute', {
    p_subject_type: subject.type,
    p_subject_id: subject.id,
    p_reason: reason.trim(),
  });
}
