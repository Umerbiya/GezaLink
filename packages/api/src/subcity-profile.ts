'use server';
import { err, appError } from './errors';

import { prisma } from '@Gezalink/database';
import { getMyProfile } from './profile';
import { revalidatePath } from 'next/cache';
import { parsePhoneNumber } from 'libphonenumber-js';
import { blockedWriteError } from './write-guard';
import { authorizeFor } from './domain/authorize';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/**
 * Bank details are encrypted at rest via pgcrypto — there is no safe fallback
 * key. A missing env var must fail the request, not silently encrypt with a
 * key that's sitting in source control.
 */
function getEncryptionKey(): string {
  const key = process.env.DATABASE_ENCRYPTION_KEY;
  if (!key) {
    throw new Error('DATABASE_ENCRYPTION_KEY is not configured on the server.');
  }
  return key;
}

/** Thrown by assertCanManageProfile so the catch blocks can map it to a 403. */
class ForbiddenError extends Error {
  constructor() {
    super('Forbidden');
    this.name = 'ForbiddenError';
  }
}

async function assertCanManageProfile(callerId: string, callerRole: string, targetId: string) {
  if (callerId !== targetId && !['super_admin', 'city_admin'].includes(callerRole)) {
    throw new ForbiddenError();
  }
}

function validateEthiopianPhone(phone: string): string {
  // Must be valid Ethiopian mobile: +2519xxxxxxxx or +2517xxxxxxxx
  const trimmed = phone.trim();
  if (!trimmed) return '';
  try {
    const parsed = parsePhoneNumber(trimmed, 'ET');
    if (!parsed.isValid() || parsed.country !== 'ET') {
      throw new Error('invalid');
    }
    const e164 = parsed.format('E.164'); // "+2519..."
    // Ethiopian mobile: national starts with 9 or 7
    const national = parsed.nationalNumber;
    if (!national.startsWith('9') && !national.startsWith('7')) {
      throw new Error('invalid mobile');
    }
    return e164;
  } catch {
    throw new Error('Phone number must be a valid Ethiopian mobile number (+2519xxxxxxxx or +2517xxxxxxxx).');
  }
}

// ---------------------------------------------------------------------------
// Get SubCity Admin Profile (decrypts bank fields)
// ---------------------------------------------------------------------------

export async function getSubCityAdminProfile(adminId: string) {
  try {
    const { data: caller, error } = await getMyProfile();
    if (error || !caller) throw new Error('Unauthorized');
    await assertCanManageProfile(caller.id, caller.role, adminId);

    const subProfile = await (prisma as any).subCityAdminProfile.findUnique({
      where: { id: adminId },
      include: {
        profile: { select: { full_name: true, phone_number: true } },
        assigned_sub_city: { select: { name: true, city: { select: { name: true } } } },
      },
    });

    if (!subProfile) {
      return { data: null, error: appError('NOT_FOUND', 'SubCity admin profile not found.') };
    }

    // Decrypt bank fields via pgcrypto — gracefully degrade on failure (including a
    // missing DATABASE_ENCRYPTION_KEY, which getEncryptionKey() throws on — there is
    // no fallback key to decrypt with, so nulling out is the correct behavior here).
    try {
      const key = getEncryptionKey();
      const rows = await prisma.$queryRaw<any[]>`
        SELECT
          CASE WHEN bank_account_name IS NOT NULL
            THEN convert_from(pgp_sym_decrypt(decode(bank_account_name, 'base64'), ${key}), 'UTF8')
            ELSE NULL END AS bank_account_name,
          CASE WHEN bank_account_number IS NOT NULL
            THEN convert_from(pgp_sym_decrypt(decode(bank_account_number, 'base64'), ${key}), 'UTF8')
            ELSE NULL END AS bank_account_number,
          CASE WHEN bank_name IS NOT NULL
            THEN convert_from(pgp_sym_decrypt(decode(bank_name, 'base64'), ${key}), 'UTF8')
            ELSE NULL END AS bank_name
        FROM public.subcity_admin_profiles
        WHERE id = ${adminId}::uuid
      `;
      if (rows?.length > 0) {
        subProfile.bank_account_name = rows[0].bank_account_name ?? null;
        subProfile.bank_account_number = rows[0].bank_account_number ?? null;
        subProfile.bank_name = rows[0].bank_name ?? null;
      }
    } catch {
      // Decryption failed (unencrypted legacy row, wrong key, or key unset) — return nulls
      subProfile.bank_account_name = null;
      subProfile.bank_account_number = null;
      subProfile.bank_name = null;
    }

    return { data: subProfile, error: null };
  } catch (e: any) {
    if (e instanceof ForbiddenError) {
      return err('FORBIDDEN', 'You are not allowed to manage this profile.');
    }
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ---------------------------------------------------------------------------
// Update SubCity Phone
// ---------------------------------------------------------------------------

export async function updateSubCityPhone(adminId: string, phone: string) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const auth = await authorizeFor('subcity_profile.manage', { customerProfileId: adminId });
    if (auth.error) {
      if (auth.error.code === 'FORBIDDEN') throw new ForbiddenError();
      return { data: null, error: auth.error };
    }
    const caller = auth.data;

    let formattedPhone: string | null = null;
    if (phone.trim()) {
      formattedPhone = validateEthiopianPhone(phone);
    }

    await prisma.$transaction(async (tx) => {
      await (tx as any).subCityAdminProfile.update({
        where: { id: adminId },
        data: { subcity_phone_number: formattedPhone },
      });

      await tx.auditLog.create({
        data: {
          action: 'admin_override',
          entity_type: 'subcity_admin_profile',
          entity_id: adminId,
          actor_id: caller.id,
          new_value: { subcity_phone_number: formattedPhone } as any,
          note: `SubCity phone updated by ${caller.id === adminId ? 'owner' : caller.role}`,
        },
      });
    });

    revalidatePath('/admin/settings/profile');
    return { data: { subcity_phone_number: formattedPhone }, error: null };
  } catch (e: any) {
    if (e instanceof ForbiddenError) {
      return err('FORBIDDEN', 'You are not allowed to manage this profile.');
    }
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ---------------------------------------------------------------------------
// Update SubCity Bank Details (encrypts via pgcrypto)
// ---------------------------------------------------------------------------

export async function updateSubCityBankDetails(
  adminId: string,
  details: {
    bank_account_name: string;
    bank_account_number: string;
    bank_name: string;
  }
) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const auth = await authorizeFor('subcity_profile.manage', { customerProfileId: adminId });
    if (auth.error) {
      if (auth.error.code === 'FORBIDDEN') throw new ForbiddenError();
      return { data: null, error: auth.error };
    }
    const caller = auth.data;

    if (!details.bank_account_name?.trim()) {
      return { data: null, error: appError('VALIDATION_ERROR', 'Account holder name is required.') };
    }
    if (!details.bank_account_number?.trim()) {
      return { data: null, error: appError('VALIDATION_ERROR', 'Account number is required.') };
    }
    if (!details.bank_name?.trim()) {
      return { data: null, error: appError('VALIDATION_ERROR', 'Bank name is required.') };
    }

    // Encrypt each field with pgcrypto pgp_sym_encrypt and base64-encode.
    // getEncryptionKey() throws if unconfigured — never silently write bank
    // details encrypted with a fallback key.
    const key = getEncryptionKey();
    await prisma.$executeRaw`
      UPDATE public.subcity_admin_profiles SET
        bank_account_name   = encode(pgp_sym_encrypt(${details.bank_account_name}::text,   ${key}::text), 'base64'),
        bank_account_number = encode(pgp_sym_encrypt(${details.bank_account_number}::text, ${key}::text), 'base64'),
        bank_name           = encode(pgp_sym_encrypt(${details.bank_name}::text,           ${key}::text), 'base64'),
        updated_at          = NOW()
      WHERE id = ${adminId}::uuid
    `;

    await prisma.auditLog.create({
      data: {
        action: 'admin_override',
        entity_type: 'subcity_admin_profile',
        entity_id: adminId,
        actor_id: caller.id,
        new_value: { bank_name: details.bank_name, bank_account_name: details.bank_account_name } as any,
        note: `Bank details updated by ${caller.id === adminId ? 'owner' : caller.role}`,
      },
    });

    revalidatePath('/admin/settings/profile');
    return { data: true, error: null };
  } catch (e: any) {
    if (e instanceof ForbiddenError) {
      return err('FORBIDDEN', 'You are not allowed to manage this profile.');
    }
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ---------------------------------------------------------------------------
// Clear bank details
// ---------------------------------------------------------------------------

export async function clearSubCityBankDetails(adminId: string) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const auth = await authorizeFor('subcity_profile.manage', { customerProfileId: adminId });
    if (auth.error) {
      if (auth.error.code === 'FORBIDDEN') throw new ForbiddenError();
      return { data: null, error: auth.error };
    }
    const caller = auth.data;

    await (prisma as any).subCityAdminProfile.update({
      where: { id: adminId },
      data: { bank_account_name: null, bank_account_number: null, bank_name: null },
    });

    revalidatePath('/admin/settings/profile');
    return { data: true, error: null };
  } catch (e: any) {
    if (e instanceof ForbiddenError) {
      return err('FORBIDDEN', 'You are not allowed to manage this profile.');
    }
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}
