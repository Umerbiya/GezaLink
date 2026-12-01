'use server';
import { err, appError } from './errors';

import { prisma } from '@Gezalink/database';
import { getMyProfile } from './profile';
import { revalidatePath } from 'next/cache';
import { blockedWriteError } from './write-guard';
import { authorizeFor, listingResponderFor } from './domain/authorize';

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
      const auth = await authorizeFor('listing.update', { listingOwnerId: listingResponderFor(me.id, t) });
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
