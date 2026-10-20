import { toMoneyPayload } from '@/lib/money';
import { normalizeCodeSerial } from '@/lib/agreement-payload';
import type { DealClosureValues, DealResubmitValues } from '@/types';

/**
 * The request of `close_broker_deal_v2` (Stage 2.8): the OFFER is explicit — an accepted,
 * non-backup offer on a listing the caller is the designated closer of. A deal can no longer be
 * closed against an implied offer, so a missing offer id is an error here rather
 * than a server round trip that fails with a less helpful message.
 *
 * `closing_price` goes over the wire as an ETB decimal string, never a JS double — it is the
 * figure the frozen commission basis and City Finance's variance check are computed from
 * (audit B1). `agreement_code` is the serial re-entered from the physical form; it must equal
 * the code bound to the offer's agreement at the photo step (`code_mismatch`), and is optional
 * only for the capturer-closer (`code_not_entered` otherwise).
 */
export function buildCloseDealRequest(offerId: string | null | undefined, values: DealClosureValues) {
  const id = offerId?.trim();
  if (!id) throw new Error('An accepted offer is required to close a deal.');
  // P4.3: left blank, the key is omitted. The server accepts that only when the closer is also
  // the person who captured the paper (the code was bound by them at photo time).
  const serial = normalizeCodeSerial(values.agreement_code);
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
      ...(serial ? { agreement_code: serial } : {}),
    },
  };
}

/**
 * The request of `resubmit_broker_deal` (P3.1). Only fields the closer actually filled go over
 * the wire: an absent key keeps the stored value on the server, so a blank input can never wipe
 * the payment reference. The price is a decimal string for the same reason as the close.
 */
export function buildResubmitDealRequest(dealId: string | null | undefined, values: DealResubmitValues) {
  const id = dealId?.trim();
  if (!id) throw new Error('A deal is required to resubmit.');
  const payload: Record<string, string> = {};
  const price = values.closing_price.trim() ? toMoneyPayload(values.closing_price) : null;
  if (price) payload.closing_price = price;
  if (values.payment_reference.trim()) payload.payment_reference = values.payment_reference.trim();
  if (values.remarks.trim()) payload.remarks = values.remarks.trim();
  return { p_deal_id: id, p_payload: payload };
}
