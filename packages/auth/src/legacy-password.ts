/**
 * Password hashing across the Supabase → Better Auth boundary.
 *
 * Phase 0 measured the live `auth.users` table: **22 of 23 users carry a
 * `bcrypt-$2a` hash at cost 10** (`infra/postgres/extracted/auth-inventory.txt`).
 * Better Auth hashes with scrypt. If we did nothing, every one of those 22
 * accounts — including the `super_admin` — would be locked out at cutover and
 * need a password reset. The plan's non-negotiable is that **users keep their
 * existing passwords**, so this module verifies either format and quietly
 * upgrades bcrypt to scrypt on the first successful sign-in.
 *
 * Why the rehash is written here rather than in a sign-in hook: Better Auth's
 * `emailAndPassword.password.verify` receives only `{ hash, password }` — no
 * user id, no adapter. But a bcrypt hash embeds a per-user random salt, so the
 * hash *is* a unique key for the row that holds it. `UPDATE ba_account SET
 * password = <scrypt> WHERE password = <bcrypt>` therefore updates exactly the
 * credential we just verified, with no ambiguity and no extra lookup.
 *
 * The rehash is best-effort by construction: it runs after the boolean verdict
 * is known and its failure is swallowed. A database hiccup during an upgrade
 * must never turn a correct password into a failed login — the user simply
 * stays on bcrypt and we try again next time.
 */

import { compare as bcryptCompare } from 'bcryptjs';
import { hashPassword, verifyPassword } from 'better-auth/crypto';
import { prisma } from '@Gezalink/database';

/** `$2a$`, `$2b$`, `$2y$` — every bcrypt variant Supabase/GoTrue ever wrote. */
const BCRYPT_RE = /^\$2[aby]?\$\d{2}\$/;

export const isBcryptHash = (hash: string): boolean => BCRYPT_RE.test(hash);

/** Better Auth's own scrypt hash — the format every new and upgraded credential uses. */
export const hashCurrent = (password: string): Promise<string> => hashPassword(password);

/**
 * Replace a verified legacy hash with a scrypt one. Fire-and-forget: never
 * awaited on the sign-in path, never allowed to throw.
 */
async function upgradeHash(legacyHash: string, password: string): Promise<void> {
  try {
    const scrypt = await hashCurrent(password);
    // Scoped by the exact legacy hash: bcrypt's embedded salt makes it unique to
    // one credential row. `updateMany` (not `update`) because `password` is not
    // a unique column — the WHERE is what guarantees a single match.
    const { count } = await prisma.ba_account.updateMany({
      where: { password: legacyHash },
      data: { password: scrypt, updatedAt: new Date() },
    });
    if (count !== 1) {
      // 0 = the row moved under us (concurrent login already upgraded it).
      // >1 would mean two accounts share a bcrypt hash, which cannot happen
      // with per-user salts — worth a log if it ever does.
      console.warn(`[auth] bcrypt upgrade matched ${count} rows, expected 1`);
    }
  } catch (error) {
    console.error('[auth] bcrypt→scrypt upgrade failed; credential left on bcrypt', error);
  }
}

/**
 * The `emailAndPassword.password.verify` implementation.
 *
 * Accepts a Supabase bcrypt hash or a Better Auth scrypt hash, and returns only
 * a boolean — the caller must not be able to tell which format was used, or
 * whether an upgrade happened.
 */
export async function verifyLegacyOrCurrent({
  hash,
  password,
}: {
  hash: string;
  password: string;
}): Promise<boolean> {
  if (isBcryptHash(hash)) {
    const ok = await bcryptCompare(password, hash);
    if (ok) void upgradeHash(hash, password);
    return ok;
  }
  return verifyPassword({ hash, password });
}
