/**
 * What the advisor's dashboard shows and where each row goes (stage-3.md
 * Phase 3.3).
 *
 * Pure data and functions — no React, no `'use server'` — so the acceptance
 * criterion ("every dashboard bucket links to an action that clears it") is a
 * test (`advisor-meta.test.ts`) and not a promise: that every next action the
 * domain can derive lands in a bucket, and that every bucket's rows link to the
 * tab of the requirement workspace that resolves that kind of work.
 *
 */

import type {
  AdvisorDashboard,
  DashboardShowing,
  MyRequirementRow,
  NextAction,
} from '@Gezalink/api/domain/advisor-queues';

/**
 * The requirement-workspace tabs a dashboard row can open (stage-3.md Phase 3.4
 * builds them; the route is `/admin/requirements/[id]?tab=<tab>`). The
 * workspace must treat an unknown or missing `tab` as `overview`, so a link
 * produced here never lands on an error.
 */
export const WORKSPACE_TABS = ['overview', 'matching', 'showings', 'offers', 'activity', 'follow-ups'] as const;
export type WorkspaceTab = (typeof WORKSPACE_TABS)[number];

export function requirementHref(requirementId: string, tab?: WorkspaceTab): string {
  return tab && tab !== 'overview' ? `/admin/requirements/${requirementId}?tab=${tab}` : `/admin/requirements/${requirementId}`;
}

/** The field showing screen — start, OTP, complete. Only the assigned executor can act on it. */
export function fieldShowingHref(showingId: string): string {
  return `/admin/schedule/showings/${showingId}`;
}

/** The tab that clears each next action. `monitoring` has nothing to clear. */
export const TAB_FOR_NEXT_ACTION: Record<NextAction, WorkspaceTab> = {
  follow_up_due: 'follow-ups',
  offer_ghost: 'offers',
  offer_awaiting_property: 'offers',
  offer_awaiting_customer: 'offers',
  showing_upcoming: 'showings',
  needs_first_contact: 'activity',
  needs_matching: 'matching',
  monitoring: 'overview',
};

export type BucketKey =
  | 'needs_first_contact'
  | 'needs_matching'
  | 'conducting'
  | 'delegated'
  | 'showings_upcoming'
  | 'offer_awaiting_customer'
  | 'offer_awaiting_property'
  | 'follow_up_due';

export interface BucketRow {
  /** Unique within its bucket. */
  key: string;
  title: string;
  subtitle: string;
  href: string;
  /** A short flag shown beside the row, e.g. "Ghost", "Overdue". */
  flag?: { label: string; tone: 'red' | 'amber' | 'muted' };
  /** When the row is about a moment (a showing, a follow-up), for ordering and display. */
  at: Date | null;
}

export interface Bucket {
  key: BucketKey;
  title: string;
  /** What to do, in a sentence — shown when the bucket is empty so it still teaches. */
  hint: string;
  rows: BucketRow[];
  /**
   * Where "see all" goes: My Requirements narrowed to this bucket (`?bucket=`).
   * Absent for the two showing buckets, which are not a filter of requirements.
   */
  seeAllHref?: string;
}

/** Display order is the order a person works them in — the plan's order. */
export const BUCKET_ORDER: readonly BucketKey[] = [
  'needs_first_contact',
  'needs_matching',
  'conducting',
  'delegated',
  'showings_upcoming',
  'offer_awaiting_customer',
  'offer_awaiting_property',
  'follow_up_due',
];

const BUCKET_TITLE: Record<BucketKey, string> = {
  needs_first_contact: 'Needs first contact',
  needs_matching: 'Needs matching',
  conducting: "Showings I'm conducting today",
  delegated: 'Showings delegated, upcoming',
  showings_upcoming: 'Other showings coming up',
  offer_awaiting_customer: 'Offer awaiting the customer',
  offer_awaiting_property: 'Offer awaiting the property side',
  follow_up_due: 'Follow-ups due',
};

const BUCKET_HINT: Record<BucketKey, string> = {
  needs_first_contact: 'Nobody has called or messaged these customers yet.',
  needs_matching: 'Contacted, but nothing is on their shortlist.',
  conducting: 'Visits you will run yourself — open one to start it.',
  delegated: 'Visits on your requirements that someone else will run.',
  showings_upcoming: 'Booked visits on your requirements, later than today.',
  offer_awaiting_customer: 'A draft or a counter is waiting on the customer.',
  offer_awaiting_property: 'The offer is with the owner or broker; ghosts are chased from here.',
  follow_up_due: 'Calls you promised to make.',
};

/** Which requirement next-actions fill which requirement bucket. */
const REQUIREMENT_BUCKETS: ReadonlyArray<{ key: BucketKey; actions: readonly NextAction[] }> = [
  { key: 'needs_first_contact', actions: ['needs_first_contact'] },
  { key: 'needs_matching', actions: ['needs_matching'] },
  { key: 'showings_upcoming', actions: ['showing_upcoming'] },
  { key: 'offer_awaiting_customer', actions: ['offer_awaiting_customer'] },
  { key: 'offer_awaiting_property', actions: ['offer_awaiting_property', 'offer_ghost'] },
  { key: 'follow_up_due', actions: ['follow_up_due'] },
];

/** The buckets that are a filter of requirements — every one but the two showing lists. */
export const REQUIREMENT_BUCKET_KEYS: readonly BucketKey[] = REQUIREMENT_BUCKETS.map((b) => b.key);

export function isRequirementBucket(v: unknown): v is BucketKey {
  return (REQUIREMENT_BUCKET_KEYS as readonly unknown[]).includes(v);
}

export function bucketTitle(key: BucketKey): string {
  return BUCKET_TITLE[key];
}

/** The bucket a next action is shown in, or `null` for `monitoring` (nothing to do). */
export function bucketForNextAction(action: NextAction): BucketKey | null {
  return REQUIREMENT_BUCKETS.find((b) => b.actions.includes(action))?.key ?? null;
}

function ageText(from: Date, now: Date): string {
  const minutes = Math.max(0, Math.round((now.getTime() - from.getTime()) / 60_000));
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h`;
  return `${Math.round(hours / 24)}d`;
}

function requirementRow(r: MyRequirementRow, now: Date): BucketRow {
  const tab = TAB_FOR_NEXT_ACTION[r.nextAction];
  let flag: BucketRow['flag'];
  if (r.nextAction === 'offer_ghost') flag = { label: 'Ghost', tone: 'red' };
  else if (r.nextAction === 'follow_up_due' && r.nextFollowUpDueAt) {
    flag = r.nextFollowUpDueAt < now
      ? { label: `Overdue ${ageText(r.nextFollowUpDueAt, now)}`, tone: 'red' }
      : { label: 'Due now', tone: 'amber' };
  }
  return {
    key: r.id,
    title: r.customerName ?? 'Unnamed customer',
    subtitle: describeLoad(r),
    href: requirementHref(r.id, tab),
    flag,
    at: r.nextFollowUpDueAt,
  };
}

/** "2 on the shortlist · 1 offer in play" — what the brief has going, in a line. */
export function describeLoad(r: Pick<MyRequirementRow, 'shortlistLive' | 'liveOffers' | 'liveShowings'>): string {
  const parts = [
    `${r.shortlistLive} on the shortlist`,
    r.liveOffers > 0 ? `${r.liveOffers} offer${r.liveOffers === 1 ? '' : 's'} in play` : null,
    r.liveShowings > 0 ? `${r.liveShowings} showing${r.liveShowings === 1 ? '' : 's'} booked` : null,
  ].filter(Boolean);
  return parts.join(' · ');
}

function showingRow(s: DashboardShowing, kind: 'conducting' | 'delegated'): BucketRow {
  const where = s.listingTitle;
  const who = s.customerName ?? 'Customer';
  const delegate = kind === 'delegated' && s.executor ? ` · ${s.executor.name} will run it` : '';
  return {
    key: s.id,
    title: `${who} — ${where}`,
    subtitle: `${s.status === 'in_progress' ? 'In progress' : 'Scheduled'}${delegate}`,
    // Conducting opens the field screen, where the executor acts; a delegated
    // visit is the executor's to run, so the advisor's click goes to the
    // requirement's Showings tab, where they can change the executor or reschedule.
    href: kind === 'conducting' ? fieldShowingHref(s.id) : requirementHref(s.requirementId ?? '', 'showings'),
    flag: s.status === 'in_progress' ? { label: 'Live', tone: 'amber' } : undefined,
    at: s.scheduledAt,
  };
}

/**
 * The dashboard as buckets, in display order. A bucket with no rows is still
 * returned so the screen can say what it is for and show a calm "nothing here".
 *
 * "Other showings coming up" excludes a requirement already shown in the
 * conducting or delegated lists: those are the same visit, and listing it twice
 * is how an advisor learns to distrust a dashboard.
 */
export function bucketDashboard(data: AdvisorDashboard, now: Date = new Date()): Bucket[] {
  const alreadyShown = new Set<string>();
  for (const s of [...data.showingsConducting, ...data.showingsDelegated]) {
    if (s.requirementId) alreadyShown.add(s.requirementId);
  }

  const byBucket = new Map<BucketKey, BucketRow[]>();
  for (const r of data.requirements) {
    const key = bucketForNextAction(r.nextAction);
    if (!key) continue;
    if (key === 'showings_upcoming' && alreadyShown.has(r.id)) continue;
    const list = byBucket.get(key) ?? [];
    list.push(requirementRow(r, now));
    byBucket.set(key, list);
  }

  const showingRows = (list: DashboardShowing[], kind: 'conducting' | 'delegated') =>
    list.map((s) => showingRow(s, kind));

  return BUCKET_ORDER.map((key): Bucket => {
    const rows =
      key === 'conducting'
        ? showingRows(data.showingsConducting, 'conducting')
        : key === 'delegated'
          ? showingRows(data.showingsDelegated, 'delegated')
          : (byBucket.get(key) ?? []);
    return {
      key,
      title: BUCKET_TITLE[key],
      hint: BUCKET_HINT[key],
      rows,
      seeAllHref: isRequirementBucket(key) ? `/admin/requirements?bucket=${key}` : undefined,
    };
  });
}
