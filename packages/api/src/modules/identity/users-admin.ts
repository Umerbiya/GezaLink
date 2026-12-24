/**
 * `identity` — the staff view of people (S6.2: `/admin/users`).
 *
 * `profiles`, `orders`, `subscriptions` and the report tables are closed to `authenticated`, so the console reads them through the
 * staff-only functions of migration `20261212100000_v2_users_staff` (each starts with `_require_staff`). Authorization here follows the
 * keys of the work each part shows, as the dashboard of S6.1 does: the list and the profile are for any staff role (`audit.read`, a key
 * every staff role holds at some scope, is the "is staff" test), and `_user_detail` returns a section as `null` to a role that does not
 * hold its key (verifications and reports: Admin and Moderator; orders and subscriptions: Admin and Finance; the audit trail: all of it
 * for Admin, the rows a person wrote themselves for the other two). The stock of entitlements and the grant are `billing`'s own
 * (`entitlement.grant`).
 *
 * `setUserStatus` is the one write: it calls the door `_set_profile_status`, which writes the status, the audit row and the person's
 * notice in one transaction. Propagating the status to the session stamps and the deny-list is the action's job (`identity/actions.ts`),
 * after the commit.
 */

import { assertCan, assertCouldAct, can, couldAct, type Actor } from '../../core/permissions';
import { withListingReferences } from '../../listing-reference';
import { DomainError } from '../../core/errors';
import type { Tx } from '../../core/tx';

export const USER_LIST_PAGE_SIZE = 25;

export const USER_ROLE_FILTERS = ['admin', 'moderator', 'finance', 'user', 'staff'] as const;
export const USER_ACCOUNT_TYPE_FILTERS = ['individual', 'agency', 'none'] as const;
export const USER_STATUS_FILTERS = ['active', 'suspended', 'deleted'] as const;
export const USER_BADGE_FILTERS = ['phone_verified', 'verified_owner', 'verified_agency', 'none'] as const;

export interface UserSearchInput {
  q?: string | null;
  role?: (typeof USER_ROLE_FILTERS)[number] | null;
  account_type?: (typeof USER_ACCOUNT_TYPE_FILTERS)[number] | null;
  status?: (typeof USER_STATUS_FILTERS)[number] | null;
  badge?: (typeof USER_BADGE_FILTERS)[number] | null;
  /** A plan code, or `none` for a person with no live subscription. */
  plan?: string | null;
  page?: number;
}

export interface UserRow {
  id: string;
  full_name: string;
  email: string | null;
  phone_number: string | null;
  role: string;
  account_type: string | null;
  status: string;
  created_at: string;
  trust_badges: string[];
  plan_code: string | null;
  plan_status: string | null;
  listings_total: number;
  reports_open: number;
}

export interface UserSearchResult {
  rows: UserRow[];
  total: number;
  page: number;
  page_size: number;
}

const oneOf = <T extends string>(list: readonly T[], value: unknown): T | null =>
  typeof value === 'string' && (list as readonly string[]).includes(value) ? (value as T) : null;

/** A filter value from a URL: a known one, or none. The database refuses the others; this keeps a stale link from erroring. */
export function cleanUserSearch(input: Record<string, unknown>): UserSearchInput {
  const plan = typeof input.plan === 'string' && /^[a-z0-9_-]{1,40}$/.test(input.plan) ? input.plan : null;
  const q = typeof input.q === 'string' ? input.q.trim().slice(0, 100) : '';
  const page = Number(input.page);
  return {
    q: q || null,
    role: oneOf(USER_ROLE_FILTERS, input.role),
    account_type: oneOf(USER_ACCOUNT_TYPE_FILTERS, input.account_type),
    status: oneOf(USER_STATUS_FILTERS, input.status),
    badge: oneOf(USER_BADGE_FILTERS, input.badge),
    plan,
    page: Number.isInteger(page) && page > 0 && page < 10000 ? page : 1,
  };
}

export async function searchUsers(tx: Tx, actor: Actor, input: UserSearchInput): Promise<UserSearchResult> {
  assertCouldAct(actor, 'audit.read');
  const clean = cleanUserSearch({ ...input });
  const page = clean.page ?? 1;
  const rows = await tx.$queryRaw<(Omit<UserRow, 'created_at'> & { created_at: Date; total_count: bigint })[]>`
    SELECT * FROM public._users_search(${clean.q}, ${clean.role ?? null}, ${clean.account_type ?? null}, ${clean.status ?? null},
                                       ${clean.badge ?? null}, ${clean.plan ?? null}, ${USER_LIST_PAGE_SIZE}::int,
                                       ${(page - 1) * USER_LIST_PAGE_SIZE}::int)`;
  return {
    rows: rows.map(({ total_count, created_at, ...r }) => ({ ...r, created_at: new Date(created_at).toISOString() })),
    total: rows.length ? Number(rows[0]!.total_count) : 0,
    page,
    page_size: USER_LIST_PAGE_SIZE,
  };
}

export interface UserDetailProfile {
  id: string;
  full_name: string;
  email: string | null;
  phone_number: string | null;
  role: string;
  account_type: string | null;
  status: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
  last_sign_in_at: string | null;
  trust_badges: string[];
  member_badge: string | null;
  agency: { business_name: string; slug: string } | null;
}

export interface UserAuditRow {
  id: string;
  action: string;
  entity_type: string;
  actor_id: string | null;
  actor_name: string | null;
  old_value: unknown;
  new_value: unknown;
  note: string | null;
  created_at: string;
}

export interface UserDetail {
  profile: UserDetailProfile;
  verifications: { id: string; kind: string; status: string; reason_code: string | null; expires_on: string | null; reviewed_at: string | null; created_at: string }[] | null;
  listings: { id: string; title: string; status: string; created_at: string; expires_at: string | null }[];
  listings_total: number;
  /** Live listings: they stay up while the account is suspended (a moderator removes one on its own). */
  listings_active: number;
  /** Listings a removal of the account would archive: every one that is not closed (rented, sold, removed, archived), drafts included (DEC-9). */
  listings_open: number;
  orders: { id: string; reference: string; status: string; total: string; currency: string; created_at: string }[] | null;
  subscriptions:
    | { id: string; plan_code: string; plan_name: string; status: string; billing_period: string; current_period_end: string; grace_until: string | null; ended_at: string | null; end_reason: string | null }[]
    | null;
  reports:
    | {
        listing: { id: string; listing_id: string; listing_reference: string; listing_title: string; reasons: string[]; status: string; created_at: string }[];
        message: { id: string; conversation_id: string; reason: string; status: string; created_at: string }[];
      }
    | null;
  audit: UserAuditRow[];
  /** `all` for Admin; `own` for the roles that read only the rows they wrote. */
  audit_scope: 'all' | 'own';
  /** What the caller may do on this page, from the matrix (the page shows a control only for a true one; the door asks again). */
  can: { suspend: boolean; reinstate: boolean; grant: boolean; manage_staff: boolean };
}

export async function getUserDetail(tx: Tx, actor: Actor, input: { id: string }): Promise<UserDetail> {
  assertCouldAct(actor, 'audit.read');
  const rows = await tx.$queryRaw<{ d: Omit<UserDetail, 'can'> }[]>`SELECT public._user_detail(${input.id}::uuid) AS d`;
  const d = rows[0]?.d;
  if (!d) throw new DomainError('user_not_found');
  const target = { ownerId: d.profile.id, targetRole: d.profile.role as Actor['role'] };
  const isSelf = d.profile.id === actor.id;
  const live = d.profile.status !== 'deleted';
  return {
    ...d,
    reports: d.reports ? { ...d.reports, listing: await withListingReferences(tx, d.reports.listing) } : null,
    can: {
      suspend: !isSelf && live && d.profile.status === 'active' && can(actor, 'user.suspend', target),
      reinstate: !isSelf && d.profile.status === 'suspended' && can(actor, 'user.reinstate', target),
      grant: d.profile.role === 'user' && !isSelf && live && couldAct(actor, 'entitlement.grant'),
      manage_staff: !isSelf && couldAct(actor, 'staff.manage'),
    },
  };
}

export interface SetUserStatusResult {
  id: string;
  status: 'active' | 'suspended' | 'deleted';
  previous: string;
  role: string;
  /** Only on a removal (`deleted`): how many listings the door archived in the same transaction. */
  listings_archived?: number;
}

/**
 * Suspend, reinstate or remove access. The matrix key follows the target status (`deleted` is `staff.manage`, Admin only), and the
 * target's role goes into the scope so a Moderator is refused on staff (`non_staff_target`). Suspension and removal need a reason.
 */
export async function setUserStatus(
  tx: Tx,
  actor: Actor,
  input: { id: string; status: 'active' | 'suspended' | 'deleted'; reason?: string | null },
): Promise<SetUserStatusResult> {
  const key = input.status === 'deleted' ? 'staff.manage' : input.status === 'suspended' ? 'user.suspend' : 'user.reinstate';
  assertCouldAct(actor, key);
  const rows = await tx.$queryRaw<{ role: string }[]>`SELECT public._user_detail(${input.id}::uuid) -> 'profile' ->> 'role' AS role`;
  const role = rows[0]?.role;
  if (!role) throw new DomainError('user_not_found');
  assertCan(actor, key, { ownerId: input.id, targetRole: role as Actor['role'] });
  const reason = input.reason?.trim() || null;
  if (input.status !== 'active' && !reason) throw new DomainError('reason_required');
  const done = await tx.$queryRaw<{ r: SetUserStatusResult }[]>`
    SELECT public._set_profile_status(${input.id}::uuid, ${input.status}, ${reason}) AS r`;
  return done[0]!.r;
}
