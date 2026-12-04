'use server';

/**
 * Self-service account settings (pr.web-portal Settings §).
 *
 * Every portal staff member — regardless of role — manages their own basic
 * account here: display name, contact phone, notification channel preferences,
 * and password. Role-specific *operational* settings (a SubCity Admin's payout
 * bank details, a Super Admin's platform financial knobs) live in their own
 * modules (subcity-profile.ts, system-config) and are surfaced from the Settings
 * hub per role — this file is only the account basics common to everyone.
 */

import { prisma } from '@Gezalink/database';
import { parsePhoneNumber } from 'libphonenumber-js';
import { revalidatePath } from 'next/cache';

import { appError, err, ok, getErrorBodyMessage, getErrorCode, getErrorMessage, maybeErrorMessage } from './errors';
import type { ServerActionResult } from './errors';
import { headers } from 'next/headers';

import { setUserPassword } from '@Gezalink/auth/admin';

import { getServerSession } from './auth';
import { auth } from './auth-server';
import { getMyProfile } from './profile';
import { requireRecentReauth, clearReauth } from './session-security';

// Categories the mobile/push layer honors (mirror of PushCategory in push.ts).
export type NotificationPrefs = {
  push_enabled?: boolean;
  listings?: boolean;
  deals?: boolean;
  showings?: boolean;
  /** Viewing reminders (S5.3). */
  viewings?: boolean;
  account?: boolean;
};

function normalizeEthiopianPhone(phone: string): string {
  const trimmed = phone.trim();
  try {
    const parsed = parsePhoneNumber(trimmed, 'ET');
    const national = parsed?.nationalNumber ?? '';
    if (!parsed?.isValid() || parsed.country !== 'ET' || (!national.startsWith('9') && !national.startsWith('7'))) {
      throw new Error('invalid');
    }
    return parsed.format('E.164');
  } catch {
    throw new Error('Phone number must be a valid Ethiopian mobile number (+2519xxxxxxxx or +2517xxxxxxxx).');
  }
}

// ---------------------------------------------------------------------------
// Read: the signed-in user's account (basics + email from the auth session)
// ---------------------------------------------------------------------------

// permissions: n/a — own rows only: every read and write is keyed on the signed-in user's own id
export async function getMyAccount() {
  try {
    const { data: { user }, error: sessErr } = await getServerSession();
    if (sessErr || !user) return err('UNAUTHORIZED', 'You are not signed in.');

    const profile = await prisma.profile.findUnique({
      where: { id: user.id },
      select: {
        id: true,
        role: true,
        full_name: true,
        phone_number: true,
        avatar_url: true,
        status: true,
        notification_prefs: true,
      },
    });
    if (!profile) return err('NOT_FOUND', 'Profile not found.');

    return ok({
      id: profile.id,
      role: profile.role as string,
      full_name: profile.full_name,
      phone_number: profile.phone_number,
      avatar_url: profile.avatar_url,
      status: profile.status as string,
      email: user.email ?? null,
      notification_prefs: (profile.notification_prefs ?? {}) as NotificationPrefs,
    });
  } catch (e) {
    console.error('[getMyAccount]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ---------------------------------------------------------------------------
// Update: display name + contact phone
// ---------------------------------------------------------------------------

// permissions: n/a — own rows only: every read and write is keyed on the signed-in user's own id
export async function updateMyProfile(input: {
  full_name: string;
  phone_number: string;
}): Promise<ServerActionResult<{ full_name: string; phone_number: string }>> {
  try {
    const { data: caller, error } = await getMyProfile();
    if (error || !caller) return err('UNAUTHORIZED', 'You are not signed in.');

    const full_name = input.full_name?.trim() ?? '';
    if (full_name.length < 2) {
      return err('VALIDATION_ERROR', 'Please enter your full name.');
    }

    let phone_number: string;
    try {
      phone_number = normalizeEthiopianPhone(input.phone_number ?? '');
    } catch (e: unknown) {
      return err('VALIDATION_ERROR', getErrorMessage(e));
    }

    try {
      await prisma.$transaction(async (tx) => {
        const before = await tx.profile.findUnique({
          where: { id: caller.id },
          select: { full_name: true, phone_number: true },
        });

        await tx.profile.update({
          where: { id: caller.id },
          data: { full_name, phone_number },
        });

        await tx.auditLog.create({
          data: {
            action: 'admin_override',
            entity_type: 'profile',
            entity_id: caller.id,
            actor_id: caller.id,
            old_value: before ?? undefined,
            new_value: { full_name, phone_number },
            note: 'account_profile_self_update',
          },
        });
      });
    } catch (e: unknown) {
      // Unique violation on phone_number (another account already uses it).
      if (getErrorCode(e) === 'P2002') {
        return err('CONFLICT', 'That phone number is already in use by another account.');
      }
      throw e;
    }

    revalidatePath('/admin/settings/account');
    return ok({ full_name, phone_number });
  } catch (e) {
    console.error('[updateMyProfile]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ---------------------------------------------------------------------------
// Update: notification channel preferences
// ---------------------------------------------------------------------------

// permissions: n/a — own rows only: every read and write is keyed on the signed-in user's own id
export async function updateMyNotificationPrefs(
  prefs: NotificationPrefs,
): Promise<ServerActionResult<NotificationPrefs>> {
  try {
    const { data: caller, error } = await getMyProfile();
    if (error || !caller) return err('UNAUTHORIZED', 'You are not signed in.');

    const existing = await prisma.profile.findUnique({
      where: { id: caller.id },
      select: { notification_prefs: true },
    });
    const current = (existing?.notification_prefs ?? {}) as NotificationPrefs;

    // Only persist known boolean keys — never let an arbitrary JSON blob through.
    const allowed: (keyof NotificationPrefs)[] = ['push_enabled', 'listings', 'deals', 'showings', 'viewings', 'account'];
    const merged: NotificationPrefs = { ...current };
    for (const key of allowed) {
      if (typeof prefs[key] === 'boolean') merged[key] = prefs[key];
    }

    await prisma.profile.update({
      where: { id: caller.id },
      data: { notification_prefs: merged as any },
    });

    revalidatePath('/admin/settings/account');
    return ok(merged);
  } catch (e) {
    console.error('[updateMyNotificationPrefs]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ---------------------------------------------------------------------------
// Update: password (gated by an in-session password re-entry)
// ---------------------------------------------------------------------------

// permissions: n/a — own rows only: every read and write is keyed on the signed-in user's own id
export async function changeMyPassword(
  newPassword: string,
): Promise<ServerActionResult<true>> {
  try {
    // Sudo gate: the caller must have re-entered their current password recently
    // (reauthenticate()), exactly like the financial actions.
    const gate = await requireRecentReauth();
    if (gate.error) return { data: null, error: gate.error };

    if (!newPassword || newPassword.length < 8) {
      return err('VALIDATION_ERROR', 'Password must be at least 8 characters.');
    }

    // Neither `changePassword` nor `setPassword` fits. `changePassword` wants the
    // current password, and the sudo gate above holds a signed proof that it was
    // checked in the last 5 minutes rather than the password itself — asking for it
    // again would mean typing it twice for one change. `setPassword` would throw
    // PASSWORD_ALREADY_SET, which is the normal case here. The gate is what
    // authorizes this, and it is checked first.
    //
    // The caller's session survives; every other session is dropped, so changing
    // your password signs out your other devices.
    try {
      const current = await auth.api.getSession({ headers: await headers() });
      if (!current?.user?.id) return err('UNAUTHORIZED', 'You are not signed in.');
      await setUserPassword(current.user.id, newPassword, { keepSessionToken: current.session?.token });
    } catch (updateError: unknown) {
      const message = getErrorBodyMessage(updateError) ?? maybeErrorMessage(updateError);
      return err('VALIDATION_ERROR', message || 'Could not update password.');
    }

    // Close the sudo window so the elevated session isn't left open after use.
    await clearReauth();
    return ok(true as const);
  } catch (e) {
    console.error('[changeMyPassword]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}
