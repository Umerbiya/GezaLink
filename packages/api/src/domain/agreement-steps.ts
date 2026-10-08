/**
 * The Agreement capture state machine, as pure data (stage-3.md Phase 3.5, D10).
 *
 * No imports, so a client component can use it at runtime: `agreement-capture.ts`
 * reads the database and cannot be bundled for the browser, but the *order* of the
 * steps and "are the details still editable" are things the capture screen and the
 * server both have to agree on, and one copy is how they stay agreed.
 *
 * Mirrors `AgreementStatus` and the SQL's step gates:
 *
 *   draft ─(owner, tenant, phones, amount present)─► filled
 *     ─(tenant signs; takes the 72h hard reserve)─► tenant_signed
 *     ─(owner signs)─► owner_signed
 *     ─(photo of the form + its serial; binds the code)─► photo_uploaded
 *
 * `verified` is City Finance's (`verifyDeal`), never a capture step.
 */

import type { AgreementStatus } from '@Gezalink/database';

/** The capture stages in order. */
export const AGREEMENT_STAGES = ['draft', 'filled', 'tenant_signed', 'owner_signed', 'photo_uploaded'] as const;
export type AgreementStage = (typeof AGREEMENT_STAGES)[number];

/**
 * Which action advances an agreement from `status`. `draft` and `filled` are one
 * editing stage until the tenant signs (`filled` just means enough was entered to
 * sign); `done` is everything after the photo (`verified` included).
 */
export function stepFor(status: AgreementStatus | null): 'fill' | 'tenant_sign' | 'owner_sign' | 'photo' | 'done' {
  switch (status) {
    case null:
    case 'draft':
      return 'fill';
    case 'filled':
      return 'tenant_sign';
    case 'tenant_signed':
      return 'owner_sign';
    case 'owner_signed':
      return 'photo';
    default:
      return 'done';
  }
}

/** The details are editable until the tenant signs. */
export function fieldsLocked(status: AgreementStatus | null): boolean {
  return status !== null && status !== 'draft' && status !== 'filled';
}
