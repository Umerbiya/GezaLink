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

/** Per-tab counts for a list of reports (`all` is every report). */
export function countReports(reports: readonly { status: string }[]): Record<ReportTabKey, number> {
  const out: Record<ReportTabKey, number> = { pending: 0, reviewed: 0, action_taken: 0, dismissed: 0, all: reports.length };
  for (const r of reports) if (r.status in out && r.status !== 'all') out[r.status as ReportTabKey]++;
  return out;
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
