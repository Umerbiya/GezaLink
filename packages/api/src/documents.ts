'use server';
import { err, appError } from './errors';

import { prisma } from '@Gezalink/database';
import { getMyProfile } from './profile';
import { revalidatePath } from 'next/cache';
import crypto from 'crypto';
import { putStorageObject } from './storage';
import { blockedWriteError } from './write-guard';
import { authorizeCould, authorizeFor, listingResponderFor } from './domain/authorize';

export async function getListingDocuments(listingId: string) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    const documents = await prisma.legalDocument.findMany({
      where: { listing_id: listingId },
      orderBy: { created_at: 'desc' }
    });

    const actorIds = Array.from(new Set(documents.map(d => d.uploaded_by_id)));
    const uploaders = await prisma.profile.findMany({
      where: { id: { in: actorIds } },
      select: { id: true, full_name: true }
    });
    const uploaderMap = Object.fromEntries(uploaders.map(u => [u.id, u.full_name]));

    const serialized = documents.map(d => ({
      ...d,
      uploader_name: uploaderMap[d.uploaded_by_id] || 'System'
    }));

    return { data: serialized, error: null };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function getLeaseDocuments(leaseId: string) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    const documents = await prisma.legalDocument.findMany({
      where: { lease_contract_id: leaseId },
      orderBy: { created_at: 'desc' }
    });

    const actorIds = Array.from(new Set(documents.map(d => d.uploaded_by_id)));
    const uploaders = await prisma.profile.findMany({
      where: { id: { in: actorIds } },
      select: { id: true, full_name: true }
    });
    const uploaderMap = Object.fromEntries(uploaders.map(u => [u.id, u.full_name]));

    const serialized = documents.map(d => ({
      ...d,
      uploader_name: uploaderMap[d.uploaded_by_id] || 'System'
    }));

    return { data: serialized, error: null };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function uploadDocument(input: {
  docType: string;
  storageUrl: string;
  fileHash: string;
  listingId?: string;
  leaseId?: string;
  expiresAt?: Date;
  signedAt?: Date;
}) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const { data: me } = await getMyProfile();
    if (!me) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    // `document.upload`: a user attaches documents to their own listings (or to a lease on one);
    // SubCity, City and Super Admins to any. Each target is authorized on its listing's owner/broker.
    const targets: { owner_id: string | null; local_broker_id: string | null }[] = [];
    if (input.listingId) {
      const l = await prisma.listing.findUnique({ where: { id: input.listingId }, select: { owner_id: true, local_broker_id: true } });
      if (l) targets.push(l);
    }
    if (input.leaseId) {
      const lc = await prisma.leaseContract.findUnique({
        where: { id: input.leaseId },
        select: { listing: { select: { owner_id: true, local_broker_id: true } } },
      });
      if (lc) targets.push(lc.listing);
    }
    let actor = me as { id: string; role: string };
    for (const t of targets.length ? targets : [null]) {
      const auth = await authorizeFor('document.upload', { listingResponderId: listingResponderFor(me.id, t) });
      if (auth.error) return { data: null, error: auth.error };
      actor = auth.data;
    }

    if (!input.fileHash) return { data: null, error: appError('VALIDATION_ERROR', 'file_hash is required for all new uploads.') };
    if (!input.listingId && !input.leaseId) return { data: null, error: appError('VALIDATION_ERROR', 'Must attach to listing or lease.') };

    const doc = await prisma.legalDocument.create({
      data: {
        doc_type: input.docType as any,
        storage_url: input.storageUrl,
        file_hash: input.fileHash,
        listing_id: input.listingId || undefined,
        lease_contract_id: input.leaseId || undefined,
        expires_at: input.expiresAt,
        signed_at: input.signedAt,
        uploaded_by_id: actor.id,
      }
    });

    await prisma.auditLog.create({
      data: {
        action: 'document_uploaded' as any,
        entity_type: 'legal_document',
        entity_id: doc.id,
        actor_id: actor.id,
        note: `Document type: ${input.docType}`,
        new_value: { storage_url: input.storageUrl, file_hash: input.fileHash },
      }
    });

    if (input.listingId) revalidatePath(`/admin/listings/${input.listingId}/documents`);
    if (input.leaseId) revalidatePath(`/admin/lease-contracts/${input.leaseId}/documents`);

    return { data: doc, error: null };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ── Stage 9 — Deal Closure supporting documents ──────────────────────────────
//
// The rep attaches the signed lease/sale agreement and payment receipt while
// filling the Deal Closure form. The file is stored immediately; the returned
// storage keys are passed to closeListingDeal, which persists LegalDocument
// rows inside the closure transaction.

const DEAL_DOC_MAX_BYTES = 10 * 1024 * 1024; // 10MB

/** Magic-byte sniff — never trust the client-supplied MIME type. */
function sniffDealDoc(buf: Buffer): { ext: string; contentType: string } | null {
  if (buf.length < 12) return null;
  if (buf.subarray(0, 4).toString('latin1') === '%PDF') return { ext: 'pdf', contentType: 'application/pdf' };
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return { ext: 'jpg', contentType: 'image/jpeg' };
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return { ext: 'png', contentType: 'image/png' };
  if (buf.subarray(0, 4).toString('latin1') === 'RIFF' && buf.subarray(8, 12).toString('latin1') === 'WEBP') return { ext: 'webp', contentType: 'image/webp' };
  return null;
}

/**
 * Uploads one Deal-Closure supporting document (PDF / JPEG / PNG / WebP, ≤10MB)
 * to storage and returns its key. Restricted to deal-closer roles.
 */
export async function uploadDealDocument(formData: FormData) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    // Same people as `deal.close`: a closer (SubCity or City Admin, Premium Broker) or a Super Admin
    // for support. A standard-tier broker and an advisor are refused.
    const auth = await authorizeCould('deal.close');
    if (auth.error) return { data: null, error: auth.error };

    const file = formData.get('file');
    if (!(file instanceof File) || file.size === 0) {
      return { data: null, error: appError('VALIDATION_ERROR', 'No file provided') };
    }
    if (file.size > DEAL_DOC_MAX_BYTES) {
      return { data: null, error: appError('VALIDATION_ERROR', 'File exceeds the 10MB limit') };
    }

    const buffer = Buffer.from(await file.arrayBuffer());
    const kind = sniffDealDoc(buffer);
    if (!kind) {
      return { data: null, error: appError('VALIDATION_ERROR', 'Only PDF, JPEG, PNG or WebP files are allowed') };
    }

    const key = `deals/documents/${crypto.randomUUID()}.${kind.ext}`;
    // Private bucket (the `deals/` prefix is not on the public allow-list). A
    // failure throws out of putStorageObject rather than returning a flag, so the
    // caller cannot end up with a LegalDocument row pointing at nothing.
    try {
      await putStorageObject(key, buffer, kind.contentType);
    } catch (uploadError) {
      console.error('[uploadDealDocument]', uploadError);
      return { data: null, error: appError('INTERNAL', 'Failed to store the document') };
    }

    return { data: { key, name: file.name }, error: null };
  } catch (e: unknown) {
    console.error('[uploadDealDocument]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function verifyDocumentHash(documentId: string, currentHash: string) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    const doc = await prisma.legalDocument.findUnique({ where: { id: documentId } });
    if (!doc) return { data: null, error: appError('NOT_FOUND', 'Document not found') };

    const isTampered = doc.file_hash !== currentHash;

    await prisma.auditLog.create({
      data: {
        action: 'admin_override',
        entity_type: 'legal_document',
        entity_id: doc.id,
        actor_id: actor.id,
        note: `Hash verification. Result: ${isTampered ? 'TAMPERED' : 'VALID'}`
      }
    });

    return { data: { isTampered }, error: null };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}
