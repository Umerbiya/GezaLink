/**
 * Interpretation of the SMS Ethiopia send response.
 *
 * SMS Ethiopia acknowledges an accepted message as:
 *   { "sent": true, "id": <number>, "description": "Accepted for delivery" }
 * (note `id` can legitimately be 0). Some alternate/legacy gateways instead
 * return { "status": "success" }. We treat any of these as "delivered".
 *
 * Ported from `supabase/functions/send-sms-hook/sms-response.ts` (migration plan
 * §6.1). `packages/api/src/sms.ts` previously checked only `status === 'success'`
 * — narrower than this, and a real production payload
 * (`{sent:true, id:0, description:"Accepted for delivery"}`) fails that check,
 * which would misreport a delivered message as failed.
 */
export interface SmsEthiopiaResponse {
  sent?: boolean;
  status?: string;
  description?: string;
  message?: string;
  id?: number | string;
}

/** True when the gateway acknowledged the message for delivery. */
export function isSmsEthiopiaDelivered(parsed: SmsEthiopiaResponse): boolean {
  const note = `${parsed.description ?? parsed.message ?? ''}`.toLowerCase();
  return (
    parsed.sent === true ||
    parsed.status === 'success' ||
    note.includes('accepted') ||
    note.includes('success')
  );
}
