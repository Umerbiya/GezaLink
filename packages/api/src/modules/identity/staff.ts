/**
 * `identity` — the staff console's service (S6.2: `/admin/staff`, Admin only).
 *
 * Every function asks `staff.manage` (Admin only) and the SQL behind it repeats `_require_staff(admin)`. The write is the door
 * `_staff_assign`: it grants, changes or revokes a staff role (`user` revokes) and, for a person just invited, creates their profile. The door
 * refuses oneself (`cannot_change_own_access`), a promotion of someone who still owns an open listing (`staff_owns_listings`: staff cannot
 * list), a suspended or removed person (`invalid_status`), a role they already hold (`no_change`) and the demotion of the last active Admin
 * (`last_admin`). It writes the audit row (`staff_role_granted` / `staff_role_revoked`).
 *
 * What the database cannot do is the action's (`identity/actions.ts`, after the commit): re-stamp the person's live sessions, put a revoked
 * staff member on the deny-list so the console closes on their next request, and the invitation itself (a Better Auth user and an email).
 * Second factor needs nothing here: every staff role gets a session only through the emailed code (`packages/auth/src/two-factor-policy.ts`).
 */

import { normalizeEthiopianPhone } from '@Gezalink/core-sdk';
import { STAFF_ROLES, type StaffRole } from '@Gezalink/core-sdk/roles';

import { DomainError } from '../../core/errors';
import { assertCan, type Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';

export interface StaffRow {
  id: string;
  full_name: string;
  email: string | null;
  phone_number: string | null;
  role: StaffRole;
  status: string;
  created_at: string;
  last_sign_in_at: string | null;
  /** Never signed in: an invitation that has not been accepted yet. */
  invited: boolean;
}

export interface StaffAssignResult {
  id: string;
  role: string;
  previous_role: string | null;
  created: boolean;
}

export interface StaffInviteInput {
  full_name: string;
  email: string;
  phone?: string | null;
  role: StaffRole;
}

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

/** The invite's fields, cleaned, or the code of the first one that is wrong. */
export function cleanStaffInvite(input: StaffInviteInput): { full_name: string; email: string; phone: string | null; role: StaffRole } {
  const full_name = (input.full_name ?? '').trim().replace(/\s+/g, ' ');
  const email = (input.email ?? '').trim().toLowerCase();
  if (full_name.length < 2 || full_name.length > 120) throw new DomainError('invalid_name');
  if (!EMAIL.test(email) || email.length > 254) throw new DomainError('invalid_email');
  if (!(STAFF_ROLES as readonly string[]).includes(input.role)) throw new DomainError('invalid_role');
  const raw = (input.phone ?? '').trim();
  const phone = raw ? normalizeEthiopianPhone(raw) : null;
  if (raw && !phone) throw new DomainError('invalid_phone');
  return { full_name, email, phone, role: input.role };
}

export async function listStaff(tx: Tx, actor: Actor): Promise<StaffRow[]> {
  assertCan(actor, 'staff.manage');
  const rows = await tx.$queryRaw<(Omit<StaffRow, 'created_at' | 'last_sign_in_at'> & { created_at: Date; last_sign_in_at: Date | null })[]>`
    SELECT * FROM public._staff_list()`;
  return rows.map((r) => ({
    ...r,
    created_at: new Date(r.created_at).toISOString(),
    last_sign_in_at: r.last_sign_in_at ? new Date(r.last_sign_in_at).toISOString() : null,
  }));
}

/** Before an invitation creates anything: the email or phone is already on a profile. Throws `email_in_use` / `phone_in_use`. */
export async function checkStaffInvite(tx: Tx, actor: Actor, input: StaffInviteInput): Promise<{ full_name: string; email: string; phone: string | null; role: StaffRole }> {
  assertCan(actor, 'staff.manage');
  const clean = cleanStaffInvite(input);
  const rows = await tx.$queryRaw<{ r: { email_in_use: boolean; phone_in_use: boolean } }[]>`
    SELECT public._staff_invite_check(${clean.email}, ${clean.phone}) AS r`;
  if (rows[0]?.r.email_in_use) throw new DomainError('email_in_use');
  if (rows[0]?.r.phone_in_use) throw new DomainError('phone_in_use');
  return clean;
}

export async function assignStaffRole(
  tx: Tx,
  actor: Actor,
  input: { id: string; role: StaffRole | 'user'; full_name?: string | null; email?: string | null; phone?: string | null },
): Promise<StaffAssignResult> {
  assertCan(actor, 'staff.manage', { ownerId: input.id });
  if (input.role !== 'user' && !(STAFF_ROLES as readonly string[]).includes(input.role)) throw new DomainError('invalid_role');
  const rows = await tx.$queryRaw<{ r: StaffAssignResult }[]>`
    SELECT public._staff_assign(${input.id}::uuid, ${input.role}, ${input.full_name ?? null}, ${input.phone ?? null}, ${input.email ?? null}) AS r`;
  return rows[0]!.r;
}
