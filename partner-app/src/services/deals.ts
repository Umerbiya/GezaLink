import type { BrokerDeal, DealBucket, DealClosureValues } from '@/types';
import { rpc } from './rpc';

export function listBrokerDeals(bucket: DealBucket) {
  return rpc<BrokerDeal[]>('list_broker_deals', { p_bucket: bucket });
}

export function getBrokerDeal(payoutId: string) {
  return rpc<BrokerDeal>('get_broker_deal', { p_payout_id: payoutId });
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
      payment_reference: values.payment_reference.trim(),
      documents: values.documents,
      remarks: values.remarks.trim() || null,
    },
  });
}
