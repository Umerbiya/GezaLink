/**
 * The pure rules of the users and staff consoles (S6.2): the filters a URL carries, the words for what an account is and what was done to
 * it, and the messages for every refusal the doors can give. Kept out of the components so `users-console.test.ts` can pin them without
 * rendering anything, and so the filter form and the page agree on one list of values.
 */

export const USER_FILTER_FIELDS = ['q', 'role', 'account_type', 'status', 'badge', 'plan'] as const;
export type UserFilterField = (typeof USER_FILTER_FIELDS)[number];

export const ROLE_FILTER_OPTIONS = [
  { value: 'user', label: 'Members' },
  { value: 'staff', label: 'All staff' },
  { value: 'admin', label: 'Admins' },
  { value: 'moderator', label: 'Moderators' },
  { value: 'finance', label: 'Finance' },
] as const;
export const ACCOUNT_TYPE_FILTER_OPTIONS = [
  { value: 'individual', label: 'Individual' },
  { value: 'agency', label: 'Agency' },
  { value: 'none', label: 'Not set' },
] as const;
export const STATUS_FILTER_OPTIONS = [
  { value: 'active', label: 'Active' },
  { value: 'suspended', label: 'Suspended' },
  { value: 'deleted', label: 'Removed' },
] as const;
export const BADGE_FILTER_OPTIONS = [
  { value: 'phone_verified', label: 'Phone verified' },
  { value: 'verified_owner', label: 'Verified Owner' },
  { value: 'verified_agency', label: 'Verified Agency' },
  { value: 'none', label: 'No badge' },
] as const;
/** The plan codes seeded in S4.1, plus "no plan". A code the catalog adds later is reached by typing it in the URL. */
export const PLAN_FILTER_OPTIONS = [
  { value: 'basic', label: 'Basic' },
  { value: 'pro', label: 'Pro' },
  { value: 'agency', label: 'Agency' },
  { value: 'none', label: 'No plan' },
] as const;

export const TRUST_BADGE_LABEL: Record<string, string> = {
  phone_verified: 'Phone verified',
  verified_owner: 'Verified Owner',
  verified_agency: 'Verified Agency',
};

/** `?a=b&c=d` for the filters that hold a value, with `page` when it is past the first. */
export function usersHref(filters: Partial<Record<UserFilterField | 'page', string | number | null | undefined>>, page = 1): string {
  const params = new URLSearchParams();
  for (const field of USER_FILTER_FIELDS) {
    const v = filters[field];
    if (v !== null && v !== undefined && String(v) !== '') params.set(field, String(v));
  }
  if (page > 1) params.set('page', String(page));
  const qs = params.toString();
  return qs ? `/admin/users?${qs}` : '/admin/users';
}

export function hasFilters(filters: Partial<Record<UserFilterField, string | null | undefined>>): boolean {
  return USER_FILTER_FIELDS.some((f) => !!filters[f]);
}

/** The first value of a Next search param (a repeated one arrives as an array). */
export function firstParam(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

export const PERIOD_LABEL: Record<string, string> = { monthly: 'monthly', yearly: 'yearly' };

export const SUBSCRIPTION_STATUS_LABEL: Record<string, string> = {
  active: 'Active',
  past_due: 'Past due',
  lapsed: 'Lapsed',
  cancelled: 'Cancelled',
};

export const VERIFICATION_KIND_LABEL: Record<string, string> = {
  phone: 'Phone',
  identity: 'ID',
  business_license: 'Business licence',
};

export const VERIFICATION_STATUS_LABEL: Record<string, string> = {
  submitted: 'Waiting for review',
  approved: 'Approved',
  rejected: 'Rejected',
  revoked: 'Revoked',
};

export const LISTING_REPORT_STATUS_LABEL: Record<string, string> = {
  pending: 'Open',
  reviewed: 'Reviewed',
  action_taken: 'Action taken',
  dismissed: 'Dismissed',
};

export const MESSAGE_REPORT_STATUS_LABEL: Record<string, string> = { open: 'Open', resolved: 'Resolved', dismissed: 'Dismissed' };

/** What the audit rows of a person's page say, in words. An action not listed shows its code with the underscores taken out. */
const AUDIT_LABEL: Record<string, string> = {
  user_suspended: 'Account suspended',
  user_reinstated: 'Account reinstated',
  user_access_removed: 'Access removed',
  staff_role_granted: 'Staff role granted',
  staff_role_revoked: 'Staff role revoked',
  entitlement_granted: 'Entitlement granted',
  admin_override: 'Edited by staff',
  listing_removed: 'Listing removed',
  listing_approved: 'Listing approved',
  listing_rejected: 'Listing rejected',
  verification_approved: 'Verification approved',
  verification_rejected: 'Verification rejected',
  verification_revoked: 'Verification revoked',
};

export function auditLabel(action: string): string {
  return AUDIT_LABEL[action] ?? action.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
}

/** The one-line detail of an audit row: the note the door wrote, else the new value's reason or role. */
export function auditDetail(row: { note: string | null; new_value: unknown }): string {
  if (row.note) return row.note;
  const v = row.new_value;
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (typeof o.reason === 'string') return o.reason;
    if (typeof o.role === 'string') return `Role: ${o.role}`;
    if (typeof o.status === 'string') return `Status: ${o.status}`;
  }
  return '';
}

export const REASON_MAX = 500;

/**
 * What removing access does to the person's listings (DEC-9): every one that is not closed is archived in the same transaction, drafts
 * included, and an archive is final. `null` when there is nothing to archive. A suspension is the opposite (the listings stay up), so
 * the suspend dialog has its own line.
 */
export function removalImpactText(openListings: number): string | null {
  if (openListings <= 0) return null;
  return openListings === 1
    ? '1 listing (drafts and live ones alike) will be archived with the account, and an archived listing cannot be brought back.'
    : `${openListings} listings (drafts and live ones alike) will be archived with the account, and an archived listing cannot be brought back.`;
}

/** The words for every refusal the user and staff doors give, by the bare code. `FORBIDDEN` and the like are by `error.code`. */
const ERROR_COPY: Record<string, string> = {
  reason_required: 'Write a reason. The person is shown it.',
  invalid_status: 'That is not possible from the account’s current state. Reload the page.',
  non_staff_target: 'A moderator can act on members only. Ask an Admin to act on staff.',
  cannot_change_own_access: 'You cannot change your own access.',
  user_not_found: 'That person no longer exists.',
  account_suspended: 'Your own account is suspended, so you cannot make changes.',
  staff_owns_listings: 'This person still owns a listing that is not closed. Staff cannot list. Ask them to archive it, or remove it first.',
  last_admin: 'This is the last active Admin. Make someone else an Admin first.',
  no_change: 'They already have that role.',
  email_in_use: 'That email address is already used by an account.',
  phone_in_use: 'That phone number is already used by an account.',
  invalid_email: 'Enter a valid email address.',
  invalid_name: 'Enter the person’s full name.',
  invalid_phone: 'Enter an Ethiopian phone number, or leave it empty.',
  invalid_role: 'Choose Admin, Moderator or Finance.',
  invalid_input: 'Check the fields and try again.',
  invite_failed: 'The sign-in account could not be created. Nothing was changed. Try again.',
  REAUTH_REQUIRED: 'Confirm your password to continue.',
  FORBIDDEN: 'Your role cannot do this.',
};

export function usersErrorText(error: { code: string; message: string } | null | undefined): string {
  if (!error) return 'The change could not be saved. Try again.';
  return ERROR_COPY[error.message] ?? ERROR_COPY[error.code] ?? 'The change could not be saved. Try again.';
}

export const STAFF_ROLE_OPTIONS = [
  { value: 'admin', label: 'Admin', help: 'Everything, including staff, settings and flags.' },
  { value: 'moderator', label: 'Moderator', help: 'Listing and verification review, reports, and suspending members.' },
  { value: 'finance', label: 'Finance', help: 'Payments, orders, invoices and revenue.' },
] as const;

/** A person who was invited and has not signed in yet. */
export function inviteState(row: { invited: boolean; status: string }): 'pending' | 'suspended' | 'active' {
  if (row.status !== 'active') return 'suspended';
  return row.invited ? 'pending' : 'active';
}
