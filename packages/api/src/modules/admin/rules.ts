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

/**
 * Addis Ababa is UTC+03:00 all year. The country has no daylight saving, so a platform day is the UTC clock moved by this fixed offset
 * and nothing needs a time-zone database. (The same constant lives in `@Gezalink/core-sdk/messaging` for the inbox's day separators.)
 */
export const ADDIS_ABABA_OFFSET = '+03:00';

const DAY = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/;

/** `YYYY-MM-DD` (a longer ISO string is cut to its date part) when it names a real calendar day, else `null`; `2026-02-31` is not a day. */
function calendarDay(value: string): string | null {
  const m = DAY.exec(value.trim());
  if (!m) return null;
  const day = `${m[1]}-${m[2]}-${m[3]}`;
  const probe = new Date(`${day}T00:00:00Z`);
  return Number.isNaN(probe.getTime()) || probe.toISOString().slice(0, 10) !== day ? null : day;
}

/** The first instant of that Addis Ababa calendar day (`2026-12-31` -> `2026-12-30T21:00:00.000Z`), or `null` for a value that is no day. */
export function addisDayStart(value: string): Date | null {
  const day = calendarDay(value);
  return day ? new Date(`${day}T00:00:00.000${ADDIS_ABABA_OFFSET}`) : null;
}

/** The last millisecond of that Addis Ababa calendar day (`2026-12-31` -> `2026-12-31T20:59:59.999Z`), or `null` for a value that is no day. */
export function addisDayEnd(value: string): Date | null {
  const day = calendarDay(value);
  return day ? new Date(`${day}T23:59:59.999${ADDIS_ABABA_OFFSET}`) : null;
}
