/**
 * The administrative identity operations, as one module.
 *
 * Replaces the 16 `supabase.auth.admin.*` calls spread across
 * `packages/api/src/users.ts` (9), the broker modules (6, since deleted) and
 * `session-security.ts`.
 *
 * Two of these functions are better than the Supabase calls they replace, not
 * merely equivalent, and both differences are worth knowing about:
 *
 * - **`findAuthUserByEmail()` replaces `listUsers()` + `Array.find()`.**
 *   `auth.admin.listUsers()` is *paginated* and defaults to 50 users per page.
 *   The existing code (`users.ts:499`, `users.ts:870`, `brokers.ts:307`) takes
 *   page one and searches it, so every one of those duplicate-email and
 *   orphan-reuse checks silently stops working once the project passes 50 auth
 *   users. There are 23 today. This is an indexed single-row lookup with no
 *   page to fall off.
 *
 * - **`verifyCredential()` replaces "sign in with a no-op cookie jar".**
 *   Three places need to check a password *without* granting a session — the
 *   portal's factor 1, the financial-action re-auth in `session-security.ts`,
 *   and the marketplace password sign-in's pre-flight. They all did it by
 *   calling `signInWithPassword` against a client whose cookie adapter
 *   discarded everything. That works, but it mints a real session server-side on
 *   every password check (including every failed-then-retried login). Here the
 *   credential is verified directly, so nothing is minted and the bcrypt→scrypt
 *   upgrade still happens.
 *
 * Everything here runs with full privilege. It is server-only by construction
 * (it talks to Prisma), and no function in it may be exposed as a Server Action
 * or a REST route without its own authorization check in front.
 */

import { createHash, randomUUID } from 'node:crypto';

import { prisma } from '@Gezalink/database';

import { hashCurrent, verifyLegacyOrCurrent } from './legacy-password';
import { isSyntheticPhoneEmail, phoneTempEmail, suppressWelcomeFor } from './identity';

export type AuthUser = {
  id: string;
  /** `null` for a synthetic phone-only address — callers must not display those. */
  email: string | null;
  /** The raw stored address, synthetic or not. Needed by the OTP paths. */
  rawEmail: string;
  emailVerified: boolean;
  phone: string | null;
  phoneVerified: boolean;
  name: string | null;
  /**
   * Replaces Supabase's `last_sign_in_at`. Better Auth does not track it on the
   * user, so it is maintained by `recordSignIn()` from the session-create hook.
   * `null` means "never signed in", which is exactly what the orphan-reuse logic
   * in `users.ts` / `brokers.ts` tests for.
   */
  lastSignInAt: Date | null;
  createdAt: Date;
};

type BaUserRow = {
  id: string;
  email: string;
  emailVerified: boolean;
  name: string;
  phoneNumber: string | null;
  phoneNumberVerified: boolean | null;
  lastSignInAt: Date | null;
  createdAt: Date;
};

function toAuthUser(row: BaUserRow): AuthUser {
  const synthetic = isSyntheticPhoneEmail(row.email);
  return {
    id: row.id,
    email: synthetic ? null : row.email,
    rawEmail: row.email,
    emailVerified: row.emailVerified,
    phone: row.phoneNumber ?? null,
    phoneVerified: row.phoneNumberVerified ?? false,
    name: row.name || null,
    lastSignInAt: row.lastSignInAt,
    createdAt: row.createdAt,
  };
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

/** Replaces `auth.admin.getUserById`. */
export async function getAuthUserById(userId: string): Promise<AuthUser | null> {
  const row = await prisma.ba_user.findUnique({ where: { id: userId } });
  return row ? toAuthUser(row as BaUserRow) : null;
}

/** Replaces `auth.admin.listUsers()` + find-by-email. See the header note. */
export async function findAuthUserByEmail(email: string): Promise<AuthUser | null> {
  const normalized = email.trim().toLowerCase();
  if (!normalized) return null;
  const row = await prisma.ba_user.findUnique({ where: { email: normalized } });
  return row ? toAuthUser(row as BaUserRow) : null;
}

/**
 * Look up by phone. Checks the `phoneNumber` column *and* the synthetic email a
 * phone-only account would have been created under, because the two can disagree
 * for a user imported from Supabase who never re-verified their phone.
 */
export async function findAuthUserByPhone(phone: string): Promise<AuthUser | null> {
  const normalized = phone.trim();
  if (!normalized) return null;
  const row = await prisma.ba_user.findFirst({
    where: { OR: [{ phoneNumber: normalized }, { email: phoneTempEmail(normalized) }] },
  });
  return row ? toAuthUser(row as BaUserRow) : null;
}

/**
 * Does this account have a password at all? Replaces the implicit knowledge that
 * a Supabase user with `encrypted_password IS NULL` was OAuth-only or invited
 * and never activated. `auth-inventory.txt` records one such user of 23.
 */
export async function hasCredential(userId: string): Promise<boolean> {
  const count = await prisma.ba_account.count({
    where: { userId, providerId: 'credential', password: { not: null } },
  });
  return count > 0;
}

/** A linked provider, or an email address the person has proven: a way in other than the phone number. */
export async function hasOtherSignIn(userId: string): Promise<boolean> {
  const user = await prisma.ba_user.findUnique({
    where: { id: userId },
    select: { email: true, emailVerified: true, _count: { select: { accounts: { where: { providerId: { not: 'credential' } } } } } },
  });
  if (!user) return false;
  return user._count.accounts > 0 || (user.emailVerified && !isSyntheticPhoneEmail(user.email));
}

// ---------------------------------------------------------------------------
// Credential verification (no session minted)
// ---------------------------------------------------------------------------

/**
 * Verify a password for an existing user **without** creating a session.
 *
 * Returns `false` for a missing user, a user with no credential, and a wrong
 * password alike — callers must not distinguish them in what they tell the
 * client (anti-enumeration; `authErrorCode()` in `public/auth-core.ts` already
 * flattens these to one message).
 *
 * The bcrypt→scrypt upgrade runs here too, so a user whose only interaction is a
 * financial-action re-auth still gets migrated off bcrypt.
 */
export async function verifyCredential(userId: string, password: string): Promise<boolean> {
  if (!password) return false;
  const account = await prisma.ba_account.findFirst({
    where: { userId, providerId: 'credential' },
    select: { password: true },
  });
  if (!account?.password) return false;
  return verifyLegacyOrCurrent({ hash: account.password, password });
}

/** Same, addressed by email — the portal login form's factor 1. */
export async function verifyCredentialByEmail(
  email: string,
  password: string,
): Promise<{ ok: boolean; user: AuthUser | null }> {
  const user = await findAuthUserByEmail(email);
  if (!user) return { ok: false, user: null };
  return { ok: await verifyCredential(user.id, password), user };
}

/** Same, addressed by phone — the marketplace's phone+password sign-in. */
export async function verifyCredentialByPhone(
  phone: string,
  password: string,
): Promise<{ ok: boolean; user: AuthUser | null }> {
  const user = await findAuthUserByPhone(phone);
  if (!user) return { ok: false, user: null };
  return { ok: await verifyCredential(user.id, password), user };
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

export type CreateAuthUserInput = {
  email?: string | null;
  phone?: string | null;
  /** Omit for an invited account that will set its own password. */
  password?: string | null;
  name: string;
  /**
   * `true` mirrors Supabase's `email_confirm: true`. Both admin paths set it,
   * on the stated reasoning that an admin vouching for the address is proof
   * enough and the separate confirmation gate adds nothing.
   */
  emailVerified?: boolean;
  phoneVerified?: boolean;
};

/**
 * Replaces `auth.admin.createUser`. Returns the new uuid — which becomes
 * `Profile.id`, so it must be a uuid and not a cuid; `id` is generated here with
 * `randomUUID()` rather than left to the adapter so that is unconditional.
 *
 * Note it does *not* create the `Profile` row. Both admin call sites
 * (`users.ts`, `brokers.ts`) create it themselves inside a transaction with
 * their role-specific sub-profile, and they upsert precisely because the old
 * `handle_new_user` trigger raced them. That trigger is gone and the
 * `databaseHooks.user.create.after` hook that replaced it only fires on Better
 * Auth's own signup endpoints, not on this direct insert — so the callers' own
 * profile creation is now the only writer, and their upsert is harmless.
 */
export async function createAuthUser(input: CreateAuthUserInput): Promise<AuthUser> {
  const email = input.email?.trim().toLowerCase() || null;
  const phone = input.phone?.trim() || null;
  if (!email && !phone) {
    throw new Error('[auth] createAuthUser needs an email or a phone number');
  }

  const id = randomUUID();
  const now = new Date();

  const row = await prisma.$transaction(async (tx) => {
    const created = await tx.ba_user.create({
      data: {
        id,
        email: email ?? phoneTempEmail(phone as string),
        emailVerified: email ? (input.emailVerified ?? false) : false,
        name: input.name,
        phoneNumber: phone,
        phoneNumberVerified: phone ? (input.phoneVerified ?? false) : false,
        createdAt: now,
        updatedAt: now,
      },
    });
    if (input.password) {
      await tx.ba_account.create({
        data: {
          id: randomUUID(),
          userId: id,
          accountId: id,
          providerId: 'credential',
          password: await hashCurrent(input.password),
          createdAt: now,
          updatedAt: now,
        },
      });
    }
    return created;
  });

  return toAuthUser(row as BaUserRow);
}

export type UpdateAuthUserInput = {
  email?: string | null;
  password?: string | null;
  name?: string | null;
  phone?: string | null;
  emailVerified?: boolean;
  phoneVerified?: boolean;
};

/**
 * Replaces `auth.admin.updateUserById`. Setting `password` on an account that
 * has none creates the credential row — which is what "admin sets a password for
 * an invited user who never activated" has to mean.
 */
export async function updateAuthUser(userId: string, input: UpdateAuthUserInput): Promise<void> {
  const now = new Date();
  await prisma.$transaction(async (tx) => {
    const data: Record<string, unknown> = { updatedAt: now };
    if (input.email !== undefined && input.email !== null) {
      data.email = input.email.trim().toLowerCase();
      if (input.emailVerified !== undefined) data.emailVerified = input.emailVerified;
    } else if (input.emailVerified !== undefined) {
      data.emailVerified = input.emailVerified;
    }
    if (input.name !== undefined && input.name !== null) data.name = input.name;
    if (input.phone !== undefined) {
      data.phoneNumber = input.phone?.trim() || null;
      if (input.phoneVerified !== undefined) data.phoneNumberVerified = input.phoneVerified;
    }
    await tx.ba_user.update({ where: { id: userId }, data });

    if (input.password) {
      const hash = await hashCurrent(input.password);
      const existing = await tx.ba_account.findFirst({
        where: { userId, providerId: 'credential' },
        select: { id: true },
      });
      if (existing) {
        await tx.ba_account.update({ where: { id: existing.id }, data: { password: hash, updatedAt: now } });
      } else {
        await tx.ba_account.create({
          data: {
            id: randomUUID(),
            userId,
            accountId: userId,
            providerId: 'credential',
            password: hash,
            createdAt: now,
            updatedAt: now,
          },
        });
      }
      // A password change invalidates every live session for that user — the
      // behaviour Supabase had, and the reason a compromised account can be
      // recovered by resetting the password rather than by waiting a week.
      await tx.ba_session.deleteMany({ where: { userId } });
    }
  });
}

/**
 * Set (or replace) a user's password, keeping one session alive.
 *
 * **This exists because neither of Better Auth's two obvious endpoints fits the
 * two flows that need it**, and picking the wrong one fails at runtime rather
 * than at compile time:
 *
 * - `auth.api.setPassword` (server-only) only works when the account has **no
 *   password yet** — it ends in
 *   `throw APIError.from('BAD_REQUEST', PASSWORD_ALREADY_SET)`. Fine for finishing
 *   a registration; wrong for a forgot-password reset or a settings change, which
 *   are exactly the cases where a password already exists.
 * - `auth.api.changePassword` requires `currentPassword`. A user in the
 *   forgot-password flow does not have it by definition, and the sudo-gated
 *   change in `account.ts` holds a signed proof that the password was checked
 *   recently, not the password itself.
 *
 * So the credential is written directly, with the session handling made explicit:
 *
 * - `keepSessionToken` — the caller's own session, which survives. Without this
 *   an OTP-verified reset would sign the user out at the moment of success, and
 *   the settings page would log the user out for changing their own password.
 * - every **other** session is deleted. That is the property that makes a reset a
 *   real recovery action for a compromised account rather than a cosmetic one,
 *   and it is what Better Auth's own `revokeSessionsOnPasswordReset` does on the
 *   token-link path.
 *
 * Authorization is the caller's job: this function trusts `userId`. Every call
 * site establishes it from a verified session first.
 */
export async function setUserPassword(
  userId: string,
  newPassword: string,
  opts: { keepSessionToken?: string | null } = {},
): Promise<void> {
  const now = new Date();
  const hash = await hashCurrent(newPassword);

  await prisma.$transaction(async (tx) => {
    const existing = await tx.ba_account.findFirst({
      where: { userId, providerId: 'credential' },
      select: { id: true },
    });
    if (existing) {
      await tx.ba_account.update({ where: { id: existing.id }, data: { password: hash, updatedAt: now } });
    } else {
      // No credential yet: an OAuth-only account setting its first password, or a
      // registration finishing. Better Auth's own reset path does the same.
      await tx.ba_account.create({
        data: {
          id: randomUUID(),
          userId,
          accountId: userId,
          providerId: 'credential',
          password: hash,
          createdAt: now,
          updatedAt: now,
        },
      });
    }

    await tx.ba_session.deleteMany({
      where: {
        userId,
        ...(opts.keepSessionToken ? { token: { not: opts.keepSessionToken } } : {}),
      },
    });
  });
}

// ---------------------------------------------------------------------------
// Proof for setting a password without the current one
// ---------------------------------------------------------------------------

/** How long a one-time-code check allows a password to be set. */
const PASSWORD_PROOF_TTL_MS = 15 * 60 * 1000;

const passwordProofId = (sessionToken: string) => `password-setup:${createHash('sha256').update(sessionToken).digest('hex')}`;

/**
 * Record that the holder of this session has just passed a one-time code sent to the account's own phone or email. This, or the
 * current password, is what a new password needs: a session alone is never enough. Call it only straight after such a check.
 */
export async function grantPasswordSetup(userId: string, sessionToken: string): Promise<void> {
  const now = new Date();
  await prisma.ba_verification.create({
    data: {
      id: randomUUID(),
      identifier: passwordProofId(sessionToken),
      value: userId,
      expiresAt: new Date(now.getTime() + PASSWORD_PROOF_TTL_MS),
      createdAt: now,
      updatedAt: now,
    },
  });
}

/** Spend the proof. True at most once per grant (the delete is the claim), and only for that session and user, before it expires. */
export async function consumePasswordSetup(userId: string, sessionToken: string): Promise<boolean> {
  const { count } = await prisma.ba_verification.deleteMany({
    where: { identifier: passwordProofId(sessionToken), value: userId, expiresAt: { gt: new Date() } },
  });
  return count > 0;
}

/**
 * Replaces `auth.admin.deleteUser`. Sessions, accounts and verification rows go
 * with the user through `onDelete: Cascade` in `schema.prisma`; `profiles` does
 * **not** cascade, and must not — `deleteUserProfile()` in `users.ts` already
 * chooses between a hard delete and a soft anonymise based on whether related
 * business records exist, and that choice stays its own.
 */
export async function deleteAuthUser(userId: string): Promise<void> {
  await prisma.ba_user.delete({ where: { id: userId } }).catch((error: unknown) => {
    // Matches every existing call site, all of which are cleanup paths that log
    // and continue: `.catch(err => console.error(...))`.
    console.error(`[auth] failed to delete auth user ${userId}`, error);
  });
}

/**
 * Remove a person's login for good (R3.1, account deletion): the sessions, the linked accounts (password, Google, phone) and the user row
 * itself. **Idempotent** (`deleteMany` on a person already gone is a no-op, so the outbox job `account.purge_auth` can retry it) and it
 * **throws** on a database failure, unlike `deleteAuthUser`, which logs and carries on because every other caller is a cleanup path: this one's
 * caller must know, to queue the retry. The profile row is not touched (it is the record of the deletion); nothing references `ba_user`
 * but the two tables that cascade.
 */
export async function purgeAuthIdentity(userId: string): Promise<{ sessions: number; accounts: number; user: boolean }> {
  return prisma.$transaction(async (tx) => {
    const sessions = await tx.ba_session.deleteMany({ where: { userId } });
    const accounts = await tx.ba_account.deleteMany({ where: { userId } });
    const user = await tx.ba_user.deleteMany({ where: { id: userId } });
    return { sessions: sessions.count, accounts: accounts.count, user: user.count > 0 };
  });
}

/** Sign every session for a user out. Used by revoke and by forced password reset. */
export async function revokeAllSessions(userId: string): Promise<number> {
  const { count } = await prisma.ba_session.deleteMany({ where: { userId } });
  return count;
}

/**
 * Refresh the `portalRole` / `portalStatus` stamped on a user's live
 * sessions.
 *
 * Needed because those fields are written once, by
 * `databaseHooks.session.create.before`, and then cached in a cookie. A role
 * change that only touched `profiles` would not be visible to the middleware
 * until the session was recreated. Calling this from the role-assignment and
 * block/unblock actions closes that gap to one cookie-cache window
 * (5 minutes) instead of one session lifetime (7 days).
 *
 * Revocation does not use this — it uses the deny-list in `./revocation.ts`,
 * which is immediate.
 */
export async function syncSessionClaims(userId: string): Promise<void> {
  const profile = await prisma.profile.findUnique({
    where: { id: userId },
    select: { role: true, status: true },
  });
  if (!profile) return;
  await prisma.ba_session.updateMany({
    where: { userId },
    data: { portalRole: profile.role, portalStatus: profile.status, updatedAt: new Date() },
  });
}

/**
 * Maintains `ba_user.lastSignInAt`, the replacement for Supabase's
 * `last_sign_in_at`. Called from the session-create hook. Best-effort: a failed
 * bookkeeping write must not fail a sign-in.
 */
export async function recordSignIn(userId: string): Promise<void> {
  await prisma.ba_user
    .update({ where: { id: userId }, data: { lastSignInAt: new Date() } })
    .catch(() => undefined);
}

// ---------------------------------------------------------------------------
// Invites
// ---------------------------------------------------------------------------

/** 7 days, matching the copy in `sendInviteEmail`. */
const INVITE_TTL_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Replaces `auth.admin.inviteUserByEmail`.
 *
 * Supabase created the user and emailed a magic link that let them set a
 * password. There is no equivalent single call in Better Auth, so this composes
 * it from parts that already exist: create the user with **no credential**, then
 * mint a reset token in `ba_verification` under the same `reset-password:` key
 * prefix Better Auth's own `/reset-password` endpoint consumes. Following the
 * link is therefore an ordinary password reset, handled by code we did not write
 * — and an account that is never activated has no credential and cannot be
 * signed into, which is the property the invite flow depends on.
 *
 * Returns the URL so the caller can email it (and so a test can follow it).
 */
export async function inviteAuthUser(input: {
  email: string;
  name: string;
  /** Absolute origin for the link, e.g. `https://portal.gezalink.com`. */
  origin: string;
  /** Path the reset page lives at. Defaults to the portal's existing route. */
  resetPath?: string;
}): Promise<{ user: AuthUser; url: string }> {
  suppressWelcomeFor(input.email);
  const user = await createAuthUser({
    email: input.email,
    name: input.name,
    // Same rationale as `createUser`'s `email_confirm: true`: an admin vouching
    // for the address is the verification.
    emailVerified: true,
  });

  const token = randomUUID().replace(/-/g, '') + randomUUID().replace(/-/g, '');
  await prisma.ba_verification.create({
    data: {
      id: randomUUID(),
      identifier: `reset-password:${token}`,
      value: user.id,
      expiresAt: new Date(Date.now() + INVITE_TTL_MS),
      createdAt: new Date(),
      updatedAt: new Date(),
    },
  });

  const path = input.resetPath ?? '/en/auth/reset-password';
  const url = `${input.origin.replace(/\/$/, '')}${path}?token=${token}`;
  return { user, url };
}
