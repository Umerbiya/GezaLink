import type { BrokerDeal, CommissionPreview, DealClosureValues, DealFilterBucket, PaymentAccountRow } from '@/types';
import { rpc } from './rpc';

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

/** Active company bank/wallet accounts for the lead's listing's city. */
export function getDealPaymentAccounts(leadId: string) {
  return rpc<PaymentAccountRow[]>('list_deal_payment_accounts', { p_lead_id: leadId });
}

/** Live total commission for the price/contract type entered so far — never editable, always system-computed. */
export function getDealCommissionPreview(leadId: string, closingPrice: number, contractType: 'rental' | 'sale') {
  return rpc<CommissionPreview>('get_deal_commission_preview', {
    p_lead_id: leadId,
    p_closing_price: closingPrice,
    p_contract_type: contractType,
  });
}

/** Premium-only deal closure (pr-broker §8.3). */
export function closeDeal(leadId: string, values: DealClosureValues) {
  return rpc<{ transaction_id: string }>('close_broker_deal', {
    p_lead_id: leadId,
    p_payload: {
      closing_price: Number(values.closing_price),
      contract_type: values.contract_type,
      buyer_name: values.buyer_name.trim(),
      buyer_phone: values.buyer_phone.trim(),
      seller_name: values.seller_name.trim(),
      seller_phone: values.seller_phone.trim(),
      payment_channel: values.payment_channel,
      payment_account_id: values.payment_account_id,
      payment_reference: values.payment_reference.trim(),
      documents: values.documents,
      remarks: values.remarks.trim() || null,
      agreement_code: values.agreement_code.trim().toUpperCase(),
    },
  });
}
