/**
 * `admin` — pure console rules (S6.1).
 *
 * The three SLAs the dashboard measures its queues against. Constants, not settings, like `PAYMENT_SLA_HOURS` (billing/rules.ts): nothing
 * in the plan asks for them to be edited, and the runbooks (`docs/ops/payments.md`, `docs/ops/moderation.md`) quote them. The SQL
 * functions take them as parameters, so there is no second copy of a number in the database.
 *
 * `MODERATION_SLA_HOURS` and `VERIFICATION_SLA_HOURS` are NOT in the spec (only the payment SLA is: master plan §1, "95% within 1
 * business day"). They are the values chosen in S6.1 and are recorded as a deviation in `stage_6_status.md` for the owner to confirm.
 */

export { PAYMENT_SLA_HOURS } from '../billing/rules';

/** A listing waits in `pending_review` no longer than this before it counts as late. */
export const MODERATION_SLA_HOURS = 24;

/** A submitted identity or licence document waits no longer than this before it counts as late (a person reads it, so a day longer). */
export const VERIFICATION_SLA_HOURS = 48;

/** The window of the draft → paid → live funnel, in days. */
export const FUNNEL_DAYS = 30;
