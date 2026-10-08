import type { FollowUpReason } from '@Gezalink/database';

/**
 * The follow-up reasons as a form lists them. A client component cannot import
 * `FOLLOW_UP_REASON_LABELS` from `@Gezalink/api/domain/follow-ups` — that module
 * pulls the Prisma client in with it — so the labels are mirrored here, typed as
 * `Record<FollowUpReason, string>` so adding an enum value fails the build until
 * it is labelled. Wording matches the domain's.
 */
export const FOLLOW_UP_REASON_LABELS: Record<FollowUpReason, string> = {
  customer_requested: 'Customer asked to be called back',
  missed_call: 'We tried them just now, no answer',
  needs_time_to_decide: 'They need time to decide',
  awaiting_document: 'Waiting on ID / payment / paperwork',
  internal_follow_up: 'Our own follow-up (check in on a case)',
  other: 'Other',
};

export const FOLLOW_UP_REASONS = Object.keys(FOLLOW_UP_REASON_LABELS) as FollowUpReason[];
