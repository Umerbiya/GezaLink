/**
 * The verification queue's vocabulary as pure data and functions (S3.4), so `verifications.test.ts` can pin it and the two
 * components stay layout only: the tabs, the reasons a moderator picks from (and the words for them), how a document is named,
 * and what a name comparison says.
 *
 * The reason codes are the ones `modules/identity/rules.ts` accepts; the test holds the two lists equal. A badge is derived from
 * the approved row (decision D17), so approving here is what grants it and revoking is what removes it: there is nothing else to
 * update, and the page says so where the moderator decides.
 */

export const VERIFICATION_TAB_LIST = [
  { key: 'pending', label: 'Pending', hint: 'Waiting for a decision, oldest first' },
  { key: 'approved', label: 'Approved', hint: 'Holding a badge now, newest first' },
  { key: 'expiring', label: 'Ending soon', hint: 'Approved documents that end within 30 days' },
  { key: 'rejected', label: 'Rejected', hint: 'Sent back to the lister to resubmit' },
  { key: 'revoked', label: 'Revoked', hint: 'Badge removed by a moderator, or the document ended' },
] as const;
export type VerificationTabKey = (typeof VERIFICATION_TAB_LIST)[number]['key'];

export function parseVerificationTab(value: string | string[] | undefined): VerificationTabKey {
  const v = Array.isArray(value) ? value[0] : value;
  return VERIFICATION_TAB_LIST.find((t) => t.key === v)?.key ?? 'pending';
}

export type VerificationKindFilter = 'identity' | 'business_license';

export function parseKind(value: string | string[] | undefined): VerificationKindFilter | null {
  const v = Array.isArray(value) ? value[0] : value;
  return v === 'identity' || v === 'business_license' ? v : null;
}

export const KIND_LABELS: Record<string, { label: string; badge: string }> = {
  identity: { label: 'ID check', badge: 'Verified Owner' },
  business_license: { label: 'Business licence', badge: 'Verified Agency' },
  phone: { label: 'Phone', badge: 'Phone verified' },
};

export function kindLabel(kind: string): string {
  return KIND_LABELS[kind]?.label ?? kind.replace(/_/g, ' ');
}

export const DOCUMENT_LABELS: Record<string, string> = {
  national_id: 'National ID',
  fayda: 'Fayda',
  passport: 'Passport',
  driving_licence: 'Driving licence',
  trade_license: 'Trade licence',
  otp: 'One-time code',
};

export function documentLabel(type: string | null): string {
  if (!type) return 'Not stated';
  return DOCUMENT_LABELS[type] ?? type.replace(/_/g, ' ');
}

/** `modules/identity/rules.ts` `REJECTION_REASONS`, with the words a moderator sees. `other` needs a note. */
export const VERIFICATION_REJECTION_REASONS = [
  { code: 'unreadable', label: 'Unreadable', hint: 'The photo is blurred, dark or cut off' },
  { code: 'document_mismatch', label: 'Details do not match', hint: 'The number or dates differ from what was entered' },
  { code: 'name_mismatch', label: 'Name does not match', hint: 'The name differs from the account or the agency' },
  { code: 'expired_document', label: 'Document expired', hint: 'The document is past its end date' },
  { code: 'document_not_accepted', label: 'Document not accepted', hint: 'It is not one of the accepted document types' },
  { code: 'suspected_fraud', label: 'Could not confirm genuine', hint: 'Looks altered or does not check out. The lister sees a soft wording' },
  { code: 'other', label: 'Other', hint: 'Explain in the note' },
] as const;

/** `REVOCATION_REASONS`. */
export const VERIFICATION_REVOCATION_REASONS = [
  { code: 'document_invalid', label: 'Document no longer valid', hint: 'Cancelled, replaced or withdrawn by the issuer' },
  { code: 'suspected_fraud', label: 'Could not confirm genuine', hint: 'New evidence that it is not genuine' },
  { code: 'licence_lapsed', label: 'Licence lapsed', hint: 'The business licence is no longer in force' },
  { code: 'details_changed', label: 'Account details changed', hint: 'The account no longer matches the document' },
  { code: 'requested_by_user', label: 'Asked for by the lister', hint: 'They asked to have the badge removed' },
  { code: 'other', label: 'Other', hint: 'Explain in the note' },
] as const;

const ALL_REASONS: Record<string, string> = {
  ...Object.fromEntries(VERIFICATION_REJECTION_REASONS.map((r) => [r.code, r.label])),
  ...Object.fromEntries(VERIFICATION_REVOCATION_REASONS.map((r) => [r.code, r.label])),
  // written by the system, never picked
  expired: 'The document ended',
  number_changed: 'The phone number was changed',
};

export function reasonLabel(code: string | null): string {
  if (!code) return 'No reason recorded';
  return ALL_REASONS[code] ?? code.replace(/_/g, ' ');
}

export const NAME_MATCH_META = {
  match: { label: 'Names match', tone: 'ok', hint: 'The same words, in any order' },
  partial: { label: 'Names partly match', tone: 'warn', hint: 'Some words are shared, others are missing or different' },
  mismatch: { label: 'Names differ', tone: 'bad', hint: 'No word is shared' },
  unknown: { label: 'Cannot compare', tone: 'muted', hint: 'One of the names is empty' },
} as const;

export function nameMatchMeta(match: string) {
  return NAME_MATCH_META[match as keyof typeof NAME_MATCH_META] ?? NAME_MATCH_META.unknown;
}

/** `ends in 12 days`, `ends today`, `ended 3 days ago`, or `no end date`. */
export function endsLabel(expiresOn: string | null, now: Date = new Date()): { text: string; tone: 'ok' | 'soon' | 'past' | 'none' } {
  if (!expiresOn) return { text: 'No end date', tone: 'none' };
  const end = new Date(`${expiresOn}T00:00:00Z`).getTime();
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const days = Math.round((end - today) / 86_400_000);
  if (days < 0) return { text: `Ended ${-days} ${-days === 1 ? 'day' : 'days'} ago`, tone: 'past' };
  if (days === 0) return { text: 'Ends today', tone: 'soon' };
  return { text: `Ends in ${days} ${days === 1 ? 'day' : 'days'}`, tone: days <= 30 ? 'soon' : 'ok' };
}

/** Today plus `days`, as `YYYY-MM-DD`: the default and the bounds of the date field a moderator may correct. */
export function dayFromNow(days: number, now: Date = new Date()): string {
  return new Date(now.getTime() + days * 86_400_000).toISOString().slice(0, 10);
}
