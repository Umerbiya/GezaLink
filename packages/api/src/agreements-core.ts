// Runtime-safe constants split out of the `'use server'` module `agreements.ts`,
// which (per Next.js) may only export async functions — an exported const object
// there is a build-time error ("A 'use server' file can only export async
// functions, found object."). The type stays in `agreements.ts` (type exports are
// erased, so they're allowed); this file holds the value.
import type { AgreementCodeRejectReason } from './agreements';

/** Friendly, user-facing message for each Agreement-code rejection reason. */
export const AGREEMENT_CODE_REJECT_MESSAGES: Record<AgreementCodeRejectReason, string> = {
  unknown_code: 'Agreement code not recognized.',
  code_voided: 'This Agreement code has been voided.',
  code_already_consumed: 'This Agreement code has already been used on another deal.',
  wrong_owner: 'This Agreement code is not allocated to you.',
  no_agreement_for_actor:
    'No completed Agreement (signed + photographed) found for this listing under your account.',
  agreement_incomplete: 'The Agreement for this listing is not yet at the photo-uploaded stage.',
};
