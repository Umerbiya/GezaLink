'use server';
import { err, appError } from './errors';

import { prisma } from '@Gezalink/database';
import crypto from 'crypto';
import { revalidatePath } from 'next/cache';
import { putStorageObject, resolveStorageHref } from './storage';
import { blockedWriteError } from './write-guard';
import { authorizeCould, authorizeFor } from './domain/authorize';

/**
 * Identity verification on the v2 `verifications` table (S2.3; spec listing-lifecycle §3). A submission is a row with
 * status `submitted`; a moderator moves it to `approved` or `rejected` through `_transition_verification` (the guard trigger
 * is in enforce mode, so a bare UPDATE is refused). Badges are computed from approved rows: nothing is written to the profile.
 *
 * The v1 ownership-document flow (`ownership_verifications`, one document per listing) is gone with its table; the v2 trust
 * model is per person (identity, business licence), built in S3.4. This file keeps the identity path the users page reads.
 */

export async function getIdentityVerifications(profileId: string) {
  try {
    const docs = await prisma.verification.findMany({
      where: { profile_id: profileId, kind: 'identity' },
      orderBy: { created_at: 'desc' },
    });
    const withHref = await Promise.all(
      docs.map(async (d) => ({
        ...d,
        document_href: d.evidence_keys[0] ? await resolveStorageHref(d.evidence_keys[0]) : null,
      })),
    );
    return { data: withHref, error: null };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function uploadIdentityDocument(profileId: string, formData: FormData) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    // Users upload for themselves (the cell's "own profile").
    const auth = await authorizeFor('verification.submit', { ownerId: profileId });
    if (auth.error) return { data: null, error: auth.error };
    const profile = auth.data;

    const file = formData.get('file') as File;
    if (!file) throw new Error('No file provided');

    if (!['image/jpeg', 'image/png', 'application/pdf'].includes(file.type)) {
      throw new Error('Invalid file type. Only JPEG, PNG, and PDF are allowed.');
    }

    if (file.size > 5 * 1024 * 1024) {
      throw new Error('File is too large. Maximum size is 5MB.');
    }

    const open = await prisma.verification.findFirst({ where: { profile_id: profileId, kind: 'identity', status: 'submitted' }, select: { id: true } });
    if (open) {
      return { data: null, error: appError('CONFLICT', 'An identity verification is already waiting for review.') };
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const ext = file.name.split('.').pop() || 'pdf';
    const path = `verifications/identity/${profileId}/${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${ext}`;

    // Private bucket — an identity document, resolved from the `verifications/` prefix by bucketForKey().
    // putStorageObject() throws rather than falling back, so a misconfiguration cannot publish it.
    await putStorageObject(path, buffer, file.type || 'application/octet-stream');

    const verification = await prisma.verification.create({
      data: { profile_id: profileId, kind: 'identity', status: 'submitted', evidence_keys: [path] },
    });

    await prisma.auditLog.create({
      data: {
        action: 'verification_submitted',
        entity_type: 'verification',
        entity_id: verification.id,
        actor_id: profile.id,
        new_value: { kind: 'identity', status: 'submitted', profile_id: profileId },
      },
    });

    revalidatePath(`/admin/users/${profileId}`);
    return { data: verification, error: null };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

async function review(verificationId: string, to: 'approved' | 'rejected', reason: string | null) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const existing = await prisma.verification.findUnique({ where: { id: verificationId }, select: { id: true, profile_id: true, status: true } });
    if (!existing) return { data: null, error: appError('NOT_FOUND', 'Verification not found.') };

    // `verification.review` (moderator, admin). The subject is passed so a reviewer cannot review their own.
    const auth = await authorizeFor('verification.review', { ownerId: existing.profile_id });
    if (auth.error) return { data: null, error: auth.error };
    const actor = auth.data;

    await prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw<{ moved: boolean }[]>`
        SELECT public._transition_verification(${verificationId}::uuid, ${to}::"VerificationStatus", 'submitted'::"VerificationStatus") AS moved`;
      if (rows[0]?.moved !== true) throw new Error('NOT_SUBMITTED');
      await tx.verification.update({
        where: { id: verificationId },
        data: { reviewed_by: actor.id, reviewed_at: new Date(), reason_code: to === 'rejected' ? 'other' : null, note: reason },
      });
      await tx.auditLog.create({
        data: {
          action: to === 'approved' ? 'identity_verified' : 'verification_rejected',
          entity_type: 'verification',
          entity_id: verificationId,
          actor_id: actor.id,
          new_value: { status: to },
          note: reason,
        },
      });
    });

    revalidatePath('/admin/users');
    return { data: { success: true }, error: null };
  } catch (e: unknown) {
    if (e instanceof Error && e.message === 'NOT_SUBMITTED') {
      return { data: null, error: appError('CONFLICT', 'This verification is no longer waiting for review.') };
    }
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function approveIdentity(verificationId: string) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;
  const gate = await authorizeCould('verification.review');
  if (gate.error) return { data: null, error: gate.error };
  return review(verificationId, 'approved', null);
}

export async function rejectIdentity(verificationId: string, reason: string) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;
  const gate = await authorizeCould('verification.review');
  if (gate.error) return { data: null, error: gate.error };
  if (!reason?.trim()) return { data: null, error: appError('VALIDATION_ERROR', 'Rejection reason is required') };
  return review(verificationId, 'rejected', reason.trim());
}
