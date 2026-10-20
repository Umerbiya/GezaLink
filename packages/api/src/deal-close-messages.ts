// Runtime-safe constants kept out of the `'use server'` module `transactions.ts`,
// which (per Next.js) may only export async functions.
//
// The deal close itself is SQL (`close_broker_deal_v2`, migration
// 20261019120000_deal_close_single_sql). It raises bare snake_case codes, which
// stay the API. This is only the portal's copy for them.

/** Friendly, user-facing message for each code `close_broker_deal_v2` can raise. */
export const DEAL_CLOSE_MESSAGES: Record<string, string> = {
  forbidden: 'You are not the designated closer for this listing.',
  not_authenticated: 'Your session has expired or your access is not active. Sign in again.',
  offer_not_found: 'Offer not found.',
  offer_not_accepted: 'This offer is not the accepted offer on its listing.',
  listing_not_found: 'Listing not found.',
  listing_not_closeable: 'This listing cannot be closed in its current state. It may already be closed or withdrawn.',
  deal_exists: 'A deal already exists for this offer.',
  showing_not_found: 'The selected showing is not a completed showing of this listing.',
  invalid_input: 'Some deal details are missing or invalid. Check the price, dates, payment and contact fields.',
  no_commission_rule: 'No commission rule is in effect for this listing type and city.',
  commission_split_invalid: 'The commission rule in effect is misconfigured (its split does not add up to 100%).',
  unknown_code: 'Agreement code not recognized.',
  code_voided: 'This Agreement code has been voided.',
  code_already_consumed: 'This Agreement code has already been used on another deal.',
  code_not_entered: 'Enter the code printed on the signed Agreement form. It may only be skipped when the person who captured the paper is also the closer.',
  code_not_bound: 'This agreement has no Agreement code bound to it. Re-photograph it with the code printed on the form.',
  agreement_not_ready: 'No completed Agreement (signed + photographed) exists for this offer yet.',
  deal_not_found: 'Deal not found.',
  deal_not_correctable: 'This deal is not waiting for a correction.',
  reason_required: 'A reason is required.',
  code_mismatch: 'This is not the Agreement code that was recorded when the form was photographed.',
};
