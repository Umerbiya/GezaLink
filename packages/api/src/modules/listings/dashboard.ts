/**
 * `listings` — the lister dashboard's overview (S3.5): how many listings are in each status, which ones end soon, which ones need
 * the lister to do something, and the facts about the account that decide what the dashboard offers (phone verified, account
 * type, the badges held).
 *
 * Runs as `authenticated`: row security narrows every listing query to the caller's own rows, and the account facts come from
 * the same functions the verification flow reads.
 */

import type { Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';
import { getMyAgency } from '../identity/agency';
import { getTrustBadges } from '../identity/badges';
import { LISTING_STATUSES, type ListingStatus } from './rules';
import { hasVerifiedContact } from './queries';

export const EXPIRING_WINDOW_DAYS = 7;
/** A draft nobody has touched for this long is on the "needs attention" list. */
export const STALE_DRAFT_DAYS = 3;

export type AttentionKind = 'changes_requested' | 'expired' | 'stale_draft' | 'revision_waiting';

export interface AttentionItem {
  id: string;
  title: string;
  kind: AttentionKind;
  /** `rejection_reason` as stored (`code` or `code: note`) for `changes_requested`. */
  detail: string | null;
}

export interface ExpiringItem {
  id: string;
  title: string;
  status: ListingStatus;
  expires_at: string;
  days_left: number;
}

export interface DashboardOverview {
  counts: Record<ListingStatus, number>;
  total: number;
  expiring_soon: ExpiringItem[];
  attention: AttentionItem[];
  account: {
    full_name: string | null;
    account_type: 'individual' | 'agency' | null;
    agency_slug: string | null;
    phone_verified: boolean;
    trust_badges: string[];
  };
}

export async function getDashboardOverview(tx: Tx, actor: Actor): Promise<DashboardOverview> {
  // permissions: n/a — owner-scoped read: every query is bound to `owner_id = actor.id`, and a suspended user keeps reads (spec §1).
  const [statusRows, expiring, attention, facts, phone, trust, agency] = await Promise.all([
    tx.$queryRaw<{ status: string; n: number }[]>`
      SELECT status::text, count(*)::int AS n FROM public.listings
       WHERE owner_id = ${actor.id}::uuid AND deleted_at IS NULL GROUP BY status`,
    tx.$queryRaw<{ id: string; title: string; status: string; expires_at: Date }[]>`
      SELECT id, title, status::text, expires_at FROM public.listings
       WHERE owner_id = ${actor.id}::uuid AND deleted_at IS NULL AND status IN ('active', 'paused', 'under_offer')
         AND expires_at IS NOT NULL AND expires_at > now() AND expires_at <= now() + make_interval(days => ${EXPIRING_WINDOW_DAYS})
       ORDER BY expires_at, id LIMIT 10`,
    tx.$queryRaw<{ id: string; title: string; kind: AttentionKind; detail: string | null }[]>`
      SELECT * FROM (
        SELECT l.id, l.title, 'changes_requested' AS kind, l.rejection_reason AS detail, 1 AS ord, l.updated_at
          FROM public.listings l WHERE l.owner_id = ${actor.id}::uuid AND l.deleted_at IS NULL AND l.status = 'rejected'
        UNION ALL
        SELECT l.id, l.title, 'expired', NULL, 2, l.updated_at
          FROM public.listings l WHERE l.owner_id = ${actor.id}::uuid AND l.deleted_at IS NULL AND l.status = 'expired'
        UNION ALL
        SELECT l.id, l.title, 'stale_draft', NULL, 3, l.updated_at
          FROM public.listings l WHERE l.owner_id = ${actor.id}::uuid AND l.deleted_at IS NULL AND l.status = 'draft'
           AND l.updated_at < now() - make_interval(days => ${STALE_DRAFT_DAYS})
        UNION ALL
        SELECT l.id, l.title, 'revision_waiting', NULL, 4, r.created_at
          FROM public.listings l JOIN public.listing_revisions r ON r.listing_id = l.id AND r.status = 'pending'
         WHERE l.owner_id = ${actor.id}::uuid AND l.deleted_at IS NULL
      ) a ORDER BY ord, updated_at DESC, id LIMIT 20`,
    tx.$queryRaw<{ account_type: string | null; full_name: string | null }[]>`SELECT account_type, full_name FROM public.my_account_facts()`,
    hasVerifiedContact(tx, actor.id),
    getTrustBadges(tx, actor.id),
    getMyAgency(tx, actor),
  ]);

  const counts = Object.fromEntries(LISTING_STATUSES.map((s) => [s, 0])) as Record<ListingStatus, number>;
  for (const r of statusRows) if (r.status in counts) counts[r.status as ListingStatus] = r.n;
  const now = Date.now();
  const type = facts[0]?.account_type;
  return {
    counts,
    total: Object.values(counts).reduce((a, b) => a + b, 0),
    expiring_soon: expiring.map((e) => ({
      id: e.id,
      title: e.title,
      status: e.status as ListingStatus,
      expires_at: e.expires_at.toISOString(),
      days_left: Math.max(0, Math.ceil((e.expires_at.getTime() - now) / 86_400_000)),
    })),
    attention,
    account: {
      full_name: facts[0]?.full_name ?? null,
      account_type: type === 'agency' || type === 'individual' ? type : null,
      agency_slug: agency?.slug ?? null,
      phone_verified: phone,
      trust_badges: trust,
    },
  };
}
