// Runtime-safe constants split out of the `'use server'` module `agreements.ts`,
// which (per Next.js) may only export async functions — an exported const object
// there is a build-time error ("A 'use server' file can only export async
// functions, found object."). The reason type lives with the logic in
// `domain/deals.ts`; this file holds the copy.
import type { AgreementCodeRejectReason } from './domain/deals';

/** Friendly, user-facing message for each Agreement-code rejection reason. */
export const AGREEMENT_CODE_REJECT_MESSAGES: Record<AgreementCodeRejectReason, string> = {
  unknown_code: 'Agreement code not recognized.',
  code_voided: 'This Agreement code has been voided.',
  code_already_consumed: 'This Agreement code has already been used on another deal.',
  code_not_bound: 'This agreement has no Agreement code bound to it. Re-photograph it with the code printed on the form.',
  agreement_not_ready:
    'No completed Agreement (signed + photographed) exists for this offer yet.',
  code_mismatch: 'This is not the Agreement code that was recorded when the form was photographed.',
};
