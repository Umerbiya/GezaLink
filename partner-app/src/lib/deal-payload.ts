import { toMoneyPayload } from '@/lib/money';
import { normalizeCodeSerial } from '@/lib/agreement-payload';
import type { DealClosureValues } from '@/types';

/**
 * The request of `close_broker_deal_v2` (Stage 2.8): the OFFER is explicit — an accepted,
 * non-backup offer on a listing the caller is the designated closer of. A deal can no longer be
 * closed against an implied offer, so a missing offer id is an error here rather
 * than a server round trip that fails with a less helpful message.
 *
 * `closing_price` goes over the wire as an ETB decimal string, never a JS double — it is the
 * figure the frozen commission basis and City Finance's variance check are computed from
 * (audit B1). `agreement_code` is the serial re-entered from the physical form; it must equal
 * the code bound to the offer's agreement at the photo step (`code_mismatch`).
 */
export function buildCloseDealRequest(offerId: string | null | undefined, values: DealClosureValues) {
  const id = offerId?.trim();
  if (!id) throw new Error('An accepted offer is required to close a deal.');
  return {
    p_offer_id: id,
    p_payload: {
      closing_price: toMoneyPayload(values.closing_price),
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
      agreement_code: normalizeCodeSerial(values.agreement_code),
    },
  };
}
