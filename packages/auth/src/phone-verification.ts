/**
 * The phone `verifications` row, written when a phone number passes its OTP (v2 S3.4, spec `listing-lifecycle.md` §3: reviewer
 * "system", no expiry, "a new number means re-verify").
 *
 * Two entry points, one SQL function (`_record_phone_verification`, service role only, which also revokes the row of a previous
 * number through the guarded door and writes the audit row):
 *
 *   `recordPhoneVerified`        the phone plugin's `callbackOnVerification`, right after a successful OTP.
 *   `ensurePhoneVerificationFor` the backstop run when a session is created: a user whose number Better Auth marks verified but
 *                                who has no approved phone row (the callback failed, or an account older than this hook) gets
 *                                one, so "verified in the auth tables" and "verified for posting" cannot drift apart.
 *
 * Both also copy the number to `profiles.phone_number`.
 *
 * Neither throws into the sign-in: a failure here must not lock somebody out of their account, and the backstop repairs it at
 * the next session.
 */

import { prisma } from '@Gezalink/database';

/**
 * `+251911223344` for every Ethiopian spelling (the same normalisation as `phoneTempEmail`, so the two cannot disagree about
 * which number is which). A number that is not Ethiopian is kept as its digits with a leading plus.
 */
export function canonicalPhone(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.startsWith('251')) return `+${digits}`;
  if (digits.startsWith('0') && digits.length >= 9 && digits.length <= 11) return `+251${digits.slice(1)}`;
  if (digits.length === 9) return `+251${digits}`;
  return `+${digits}`;
}

/**
 * The profile's copy of the number is what Call and WhatsApp reveal. A sign-up writes it when the profile is made; a member who verifies
 * a number later (web profile page, app) gets it here. Its own `try`: a clash on the unique column must not undo the verification.
 */
async function copyPhoneToProfile(userId: string, phone: string): Promise<void> {
  try {
    await prisma.profile.updateMany({
      where: { id: userId, OR: [{ phone_number: null }, { phone_number: { not: phone } }] },
      data: { phone_number: phone },
    });
  } catch (error) {
    console.error(`[auth] could not copy the verified phone to the profile of ${userId}`, error);
  }
}

export async function recordPhoneVerified(userId: string, phone: string): Promise<boolean> {
  await copyPhoneToProfile(userId, canonicalPhone(phone));
  try {
    const rows = await prisma.$queryRaw<{ recorded: boolean }[]>`
      SELECT public._record_phone_verification(${userId}::uuid, ${canonicalPhone(phone)}) AS recorded`;
    return rows[0]?.recorded === true;
  } catch (error) {
    console.error(`[auth] could not record the phone verification of ${userId}`, error);
    return false;
  }
}

export async function ensurePhoneVerificationFor(userId: string): Promise<boolean> {
  try {
    const user = await prisma.ba_user.findUnique({ where: { id: userId }, select: { phoneNumber: true, phoneNumberVerified: true } });
    if (!user?.phoneNumberVerified || !user.phoneNumber) return false;
    const have = await prisma.verification.count({ where: { profile_id: userId, kind: 'phone', status: 'approved' } });
    if (have > 0) {
      await copyPhoneToProfile(userId, canonicalPhone(user.phoneNumber));
      return false;
    }
    return await recordPhoneVerified(userId, user.phoneNumber);
  } catch (error) {
    console.error(`[auth] could not repair the phone verification of ${userId}`, error);
    return false;
  }
}
