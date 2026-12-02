import type { MessageKey } from '@/i18n/messages';

export type CheckStatus = 'pass' | 'warn' | 'fail';
export interface CheckRow {
  check: string;
  status: CheckStatus;
  details: Record<string, unknown>;
}

/**
 * Which sentence to show for one automated check, and what to fill into it. The same rules as the web wizard's review step: the
 * checks say what is wrong in `details` (which fields are missing, how many photos match another listing, whether the price is
 * below or above the area), never another owner's listing. A result with no sentence of its own falls back to its status word.
 */
export function checkMessage(row: CheckRow, missingLabel: (field: string) => string): { key: MessageKey; params?: Record<string, string | number> } {
  const { check, status, details } = row;
  if (check === 'required_fields' && status === 'fail') {
    const missing = Array.isArray(details.missing) ? (details.missing as string[]) : [];
    return { key: 'wizard.review.msg.required_fields_fail', params: { fields: missing.map(missingLabel).join(', ') } };
  }
  if (check === 'duplicate_photos' && status === 'warn') {
    const count = Number(details.match_count ?? 0);
    return count === 1
      ? { key: 'wizard.review.msg.duplicate_photos_warn_one' }
      : { key: 'wizard.review.msg.duplicate_photos_warn_many', params: { count } };
  }
  if (check === 'price_sanity' && status === 'warn') {
    return { key: details.below_market ? 'wizard.review.msg.price_sanity_warn_low' : 'wizard.review.msg.price_sanity_warn_high' };
  }
  const own = `wizard.review.msg.${check}_${status}` as MessageKey;
  return { key: own };
}

/** The fields a failed `required_fields` check is missing, as `stepForField` input. */
export function missingFields(row: CheckRow): string[] {
  return row.check === 'required_fields' && Array.isArray(row.details.missing) ? (row.details.missing as string[]) : [];
}
