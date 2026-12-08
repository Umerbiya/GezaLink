/** The report triage tabs and the reason names of `/admin/moderation/reports` (S3.3, R9: the v1 report feature, kept as is). */

export const REPORT_TABS = [
  { key: 'pending', label: 'Pending' },
  { key: 'reviewed', label: 'Reviewed' },
  { key: 'action_taken', label: 'Action taken' },
  { key: 'dismissed', label: 'Dismissed' },
  { key: 'all', label: 'All' },
] as const;
export type ReportTabKey = (typeof REPORT_TABS)[number]['key'];

export function parseReportTab(value: string | string[] | undefined): ReportTabKey {
  const v = Array.isArray(value) ? value[0] : value;
  return REPORT_TABS.find((t) => t.key === v)?.key ?? 'pending';
}

/** Per-tab counts from the service's grouped count over every report (`all` is every report), a missing status counting as 0. */
export function countReports(counts: Readonly<Record<string, number>> | null | undefined): Record<ReportTabKey, number> {
  return {
    pending: counts?.pending ?? 0,
    reviewed: counts?.reviewed ?? 0,
    action_taken: counts?.action_taken ?? 0,
    dismissed: counts?.dismissed ?? 0,
    all: counts?.all ?? 0,
  };
}

/** The address of one page of a tab: the first page of Pending is the bare route, a later page carries the service's `cursor`. */
export function reportsHref(tab: ReportTabKey, cursor?: string | null): string {
  const q = new URLSearchParams();
  if (tab !== 'pending') q.set('status', tab);
  if (cursor) q.set('cursor', cursor);
  const qs = q.toString();
  return qs ? `/admin/moderation/reports?${qs}` : '/admin/moderation/reports';
}

const REASON_LABELS: Record<string, string> = {
  inaccurate_details: 'Inaccurate details',
  already_unavailable: 'Already rented or sold',
  suspected_fraud: 'Suspected fraud',
  wrong_price: 'Wrong price',
  wrong_location: 'Wrong location',
  duplicate: 'Duplicate',
  offensive_content: 'Offensive content',
  other: 'Other',
};

export function reasonLabel(value: string): string {
  return REASON_LABELS[value] ?? value.replace(/_/g, ' ');
}

// ---------------------------------------------------------------------------------------------
// Chat messages tab (M3, GAP-002): reported conversations beside the listing reports
// ---------------------------------------------------------------------------------------------

export const REPORT_KINDS = [
  { key: 'listings', label: 'Listing reports' },
  { key: 'chat', label: 'Chat messages' },
] as const;
export type ReportKindKey = (typeof REPORT_KINDS)[number]['key'];

/** `?kind=chat` selects the chat tab; anything else is the listing reports (the page's behaviour before M3). */
export function parseReportKind(value: string | string[] | undefined): ReportKindKey {
  const v = Array.isArray(value) ? value[0] : value;
  return REPORT_KINDS.find((k) => k.key === v)?.key ?? 'listings';
}

export function reportKindHref(kind: ReportKindKey): string {
  return kind === 'chat' ? '/admin/moderation/reports?kind=chat' : '/admin/moderation/reports';
}

const MESSAGE_REPORT_REASON_LABELS: Record<string, string> = {
  spam: 'Spam',
  harassment: 'Harassment',
  scam: 'Scam',
  inappropriate: 'Inappropriate',
  other: 'Other',
};

export function messageReasonLabel(value: string): string {
  return MESSAGE_REPORT_REASON_LABELS[value] ?? value.replace(/_/g, ' ');
}

/** The queue is "oldest report first" in SQL; sorted again here so the screen never depends on that. */
export function oldestFirst<T extends { first_reported_at: string }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => a.first_reported_at.localeCompare(b.first_reported_at));
}

/** A thread read comes newest first; the screen shows it as a conversation, oldest at the top. */
export function chronological<T extends { seq: number }>(items: readonly T[]): T[] {
  return [...items].sort((a, b) => a.seq - b.seq);
}

/** Stable "Person 1", "Person 2" labels per sender id (the read returns ids, never names, phones or emails). */
export function senderLabels(items: readonly { sender_id: string | null }[]): Map<string, string> {
  const out = new Map<string, string>();
  for (const m of items) if (m.sender_id && !out.has(m.sender_id)) out.set(m.sender_id, `Person ${out.size + 1}`);
  return out;
}

const CONVERSATION_ERRORS: Record<string, string> = {
  conversation_not_found: 'This conversation no longer exists.',
  forbidden: 'You cannot read this conversation. It may have no open report any more.',
  account_suspended: 'Your account is suspended. You can read, but not resolve.',
  not_found: 'There is no open report left on this conversation.',
  invalid_outcome: 'Choose resolved or dismissed.',
  invalid_note: 'The note is too long (1,000 characters at most).',
  UNAUTHENTICATED: 'Your session has ended. Sign in again.',
};

/** A short staff-facing line for a failed read or resolve. The service carries the bare snake_case code in `message`. */
export function conversationErrorMessage(error: { code?: string; message?: string } | null | undefined): string {
  const message = (error?.message ?? '').trim();
  if (CONVERSATION_ERRORS[message]) return CONVERSATION_ERRORS[message];
  if (error?.code === 'ASSIGNMENT_BLOCKED') return CONVERSATION_ERRORS.account_suspended;
  if (error?.code === 'FORBIDDEN') return CONVERSATION_ERRORS.forbidden;
  if (error?.code && CONVERSATION_ERRORS[error.code]) return CONVERSATION_ERRORS[error.code];
  return 'Something went wrong. Try again in a moment.';
}
