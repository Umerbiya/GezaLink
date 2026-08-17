'use server';

import crypto from 'crypto';
import { createClient } from '@supabase/supabase-js';
import { prisma, Prisma } from '@Gezalink/database';
import { revalidatePath } from 'next/cache';

import { appError, ok, err, type ServerActionResult } from './errors';
import { getMyProfile } from './profile';

/**
 * Agreement lifecycle (pr-new.md §9, Phase 2): draft → filled → tenant_signed →
 * owner_signed → photo_uploaded → verified. `verified` is set by finance.ts's
 * verifyDeal, not here — this file covers draft→photo_uploaded, i.e. everything
 * a subcity_admin / premium broker does in the field, largely offline.
 *
 * Actor population matches _require_scheduler() on the mobile side: a
 * subcity_admin or a local_broker (any tier can start a draft; only a premium
 * broker can ever be ALLOCATED a code, so only premium closes actually reach
 * `verified` — see agreement-codes.ts).
 */

const getAdminSupabase = () =>
  createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!);

type ActorProfile = NonNullable<Awaited<ReturnType<typeof getMyProfile>>['data']>;
type ActorGate = { error: ReturnType<typeof appError> } | { actor: ActorProfile };

async function requireAgreementActor(): Promise<ActorGate> {
  const { data: actor } = await getMyProfile();
  if (!actor) return { error: appError('UNAUTHORIZED', 'You are not signed in.') };
  if (!['subcity_admin', 'local_broker'].includes(actor.role)) {
    return { error: appError('FORBIDDEN', 'Only SubCity Admins and brokers fill Agreements.') };
  }
  return { actor };
}

export interface AgreementDraftInput {
  clientDraftId: string;
  listingId: string;
  showingRequestId?: string | null;
  leadId?: string | null;
  ownerName?: string | null;
  ownerPhone?: string | null;
  tenantName?: string | null;
  tenantPhone?: string | null;
  agreedAmount?: string | null;
  leasePeriodMonths?: number | null;
  otherTerms?: string | null;
  /** Device-reported — distinct from server created_at/updated_at (sync time). */
  deviceFilledAt: string; // ISO
  fillLat?: number | null;
  fillLng?: number | null;
}

function isFilled(input: AgreementDraftInput): boolean {
  return !!(input.ownerName && input.ownerPhone && input.tenantName && input.tenantPhone && input.agreedAmount);
}

/**
 * Upsert the in-progress Agreement by client_draft_id — idempotent, so a retried
 * offline sync never duplicates. Advances status to `filled` (and logs the
 * `contact_exchanged` event) the moment both parties' contact details are present.
 */
export async function saveAgreementDraft(input: AgreementDraftInput): Promise<ServerActionResult<{ id: string; status: string }>> {
  const gate = await requireAgreementActor();
  if ('error' in gate) return { data: null, error: gate.error };

  if (!input.clientDraftId?.trim()) return err('VALIDATION_ERROR', 'clientDraftId is required.');

  const listing = await prisma.listing.findUnique({ where: { id: input.listingId }, select: { id: true } });
  if (!listing) return err('NOT_FOUND', 'Listing not found.');

  const filled = isFilled(input);
  const deviceFilledAt = new Date(input.deviceFilledAt);

  try {
    const result = await prisma.$transaction(async (tx) => {
      const existing = await tx.agreement.findUnique({ where: { client_draft_id: input.clientDraftId } });

      const data = {
        listing_id: input.listingId,
        showing_request_id: input.showingRequestId ?? null,
        lead_id: input.leadId ?? null,
        filled_by_id: gate.actor.id,
        owner_name: input.ownerName ?? null,
        owner_phone: input.ownerPhone ?? null,
        tenant_name: input.tenantName ?? null,
        tenant_phone: input.tenantPhone ?? null,
        agreed_amount: input.agreedAmount ?? null,
        lease_period_months: input.leasePeriodMonths ?? null,
        other_terms: input.otherTerms ?? null,
        device_filled_at: deviceFilledAt,
        fill_lat: input.fillLat ?? null,
        fill_lng: input.fillLng ?? null,
        // Never regress status — a later sync of an earlier-captured draft edit
        // must not undo tenant_signed/owner_signed/photo_uploaded already recorded.
        ...(filled && (!existing || existing.status === 'draft') ? { status: 'filled' as const } : {}),
      };

      const agreement = existing
        ? await tx.agreement.update({ where: { id: existing.id }, data })
        : await tx.agreement.create({
            data: { client_draft_id: input.clientDraftId, status: filled ? 'filled' : 'draft', ...data },
          });

      const becameFilled = filled && (!existing || existing.status === 'draft');
      if (!existing) {
        await tx.agreementEvent.create({
          data: { agreement_id: agreement.id, actor_id: gate.actor.id, actor_role: gate.actor.role, type: 'drafted', occurred_at: deviceFilledAt },
        });
      }
      if (becameFilled) {
        await tx.agreementEvent.create({
          data: { agreement_id: agreement.id, actor_id: gate.actor.id, actor_role: gate.actor.role, type: 'filled', occurred_at: deviceFilledAt },
        });
        // The discrete, timestamped anti-leakage boundary event (Objective 3) —
        // provable when contact was exchanged, not inferred from the draft's
        // updated_at (which reflects sync time, not fill time).
        await tx.agreementEvent.create({
          data: { agreement_id: agreement.id, actor_id: gate.actor.id, actor_role: gate.actor.role, type: 'contact_exchanged', occurred_at: deviceFilledAt },
        });
      }

      return agreement;
    });

    revalidatePath('/admin/agreement-codes');
    return ok({ id: result.id, status: result.status });
  } catch (e) {
    console.error('[saveAgreementDraft]', e);
    return err('INTERNAL', 'Failed to save Agreement draft.');
  }
}

async function markSigned(
  agreementId: string,
  which: 'tenant' | 'owner',
  occurredAt: string,
): Promise<ServerActionResult<{ id: string; status: string }>> {
  const gate = await requireAgreementActor();
  if ('error' in gate) return { data: null, error: gate.error };

  const agreement = await prisma.agreement.findUnique({ where: { id: agreementId } });
  if (!agreement) return err('NOT_FOUND', 'Agreement not found.');

  if (which === 'tenant' && agreement.status !== 'filled') {
    return err('CONFLICT', `Agreement must be 'filled' before tenant signature (currently '${agreement.status}').`);
  }
  if (which === 'owner' && agreement.status !== 'tenant_signed') {
    return err('CONFLICT', `Agreement must be 'tenant_signed' before owner signature (currently '${agreement.status}').`);
  }

  const occurred = new Date(occurredAt);
  const nextStatus = which === 'tenant' ? ('tenant_signed' as const) : ('owner_signed' as const);
  const eventType = which === 'tenant' ? ('tenant_signed' as const) : ('owner_signed' as const);

  try {
    await prisma.$transaction(async (tx) => {
      await tx.agreement.update({
        where: { id: agreementId },
        data: {
          status: nextStatus,
          ...(which === 'tenant' ? { tenant_signed_at: occurred } : { owner_signed_at: occurred }),
        },
      });
      await tx.agreementEvent.create({
        data: { agreement_id: agreementId, actor_id: gate.actor.id, actor_role: gate.actor.role, type: eventType, occurred_at: occurred },
      });

      // §6 Tier 2 (Phase 3): the FIRST tenant signature on a single-unit listing
      // takes the hard `reserved` lock — this is the trigger, replacing the old
      // lock-at-acceptance. The signature is always recorded (above); the reserve
      // logic runs inside the same transaction and serializes on the listing row.
      if (which === 'tenant') {
        await applyTierTwoReserveOnTenantSigned(tx, {
          agreementId,
          listingId: agreement.listing_id,
          tenantPhone: agreement.tenant_phone,
          leadId: agreement.lead_id,
        }, occurred);
      }
    });
    revalidatePath('/admin/agreement-codes');
    revalidatePath('/admin/reservation-conflicts');
    return ok({ id: agreementId, status: nextStatus });
  } catch (e) {
    console.error('[markSigned]', e);
    return err('INTERNAL', 'Failed to record signature.');
  }
}

/**
 * 72-hour Tier-2 reservation TTL (§6). File-local ('use server' files may only
 * export async functions); the mobile RPC mirrors this literal.
 */
const RESERVE_TTL_MS = 72 * 60 * 60 * 1000;

/**
 * §6 Tier 2 hard-reserve trigger, shared by the portal signature action and
 * (mirrored in SQL) the mobile mark_agreement_tenant_signed RPC. Runs inside the
 * caller's transaction. Takes a FOR UPDATE lock on the listing row so two tenants
 * signing near-simultaneously on the same single-unit listing serialize: the
 * first wins the reserve; the second is recorded as a ReservationConflict for
 * admin tie-break rather than silently overwriting the reserve. Not exported —
 * called only from markSigned in this file.
 */
async function applyTierTwoReserveOnTenantSigned(
  tx: Prisma.TransactionClient,
  agreement: { agreementId: string; listingId: string; tenantPhone: string | null; leadId: string | null },
  occurred: Date,
): Promise<void> {
  const locked = await tx.$queryRaw<{ id: string; is_single_unit: boolean; status: string }[]>(
    Prisma.sql`SELECT id, is_single_unit, status FROM listings WHERE id = ${agreement.listingId}::uuid FOR UPDATE`,
  );
  const listing = locked[0];
  // Multi-unit listings never reserve (several tenants can transact in parallel).
  if (!listing || !listing.is_single_unit) return;

  if (listing.status === 'reserved') {
    // Tie-break: someone already holds the reserve. Find that holder (the earliest
    // still-live signed Agreement on this listing other than this one) and record a
    // conflict for an admin — never silently drop or override the first reserve.
    const winner = await tx.agreement.findFirst({
      where: {
        listing_id: agreement.listingId,
        id: { not: agreement.agreementId },
        status: { in: ['tenant_signed', 'owner_signed', 'photo_uploaded', 'verified'] },
      },
      orderBy: { tenant_signed_at: 'asc' },
      select: { id: true },
    });
    if (winner) {
      await tx.reservationConflict.create({
        data: {
          listing_id: agreement.listingId,
          winning_agreement_id: winner.id,
          losing_agreement_id: agreement.agreementId,
        },
      });
    }
    return;
  }

  // First signer wins: take the hard reserve with a 72h TTL.
  await tx.listing.update({
    where: { id: agreement.listingId },
    data: {
      status: 'reserved',
      reserved_at: occurred,
      reserved_deadline_at: new Date(occurred.getTime() + RESERVE_TTL_MS),
      reservation_extension_used: false,
    },
  });

  // Suspend every OTHER live offer on the listing as a backup (SLA paused).
  // §3 (Phase 6): winner identification is now EXACT — the Agreement carries the
  // Lead, and the winning Offer is the accepted offer attached to that same Lead
  // (offers.lead_id, set at acceptance). The Phase-3 tenant-phone match is kept
  // only as a fallback for legacy agreements whose lead predates the bridge (no
  // offer-linked lead). If neither resolves, all live offers are flagged backup
  // and the close links no offer (Phase 1's require-if-present path) — non-breaking.
  const winnerOffer =
    (agreement.leadId
      ? await tx.offer.findFirst({
          where: { listing_id: agreement.listingId, status: 'accepted', lead_id: agreement.leadId },
          orderBy: { updated_at: 'desc' },
          select: { id: true },
        })
      : null) ??
    (agreement.tenantPhone
      ? await tx.offer.findFirst({
          where: { listing_id: agreement.listingId, status: 'accepted', tenant: { phone_number: agreement.tenantPhone } },
          orderBy: { updated_at: 'desc' },
          select: { id: true },
        })
      : null);

  await tx.offer.updateMany({
    where: {
      listing_id: agreement.listingId,
      backup_queued_at: null,
      status: { in: ['accepted', 'awaiting_owner', 'awaiting_tenant'] },
      ...(winnerOffer ? { id: { not: winnerOffer.id } } : {}),
    },
    data: { backup_queued_at: occurred },
  });
}

/** Captured at the showing. */
export function markTenantSigned(agreementId: string, occurredAt: string) {
  return markSigned(agreementId, 'tenant', occurredAt);
}

/** Frequently trails the tenant's signature by hours/days. */
export function markOwnerSigned(agreementId: string, occurredAt: string) {
  return markSigned(agreementId, 'owner', occurredAt);
}

/** Photo of the fully-signed paper (showing the code) — the evidentiary artifact for disputes. */
export async function uploadAgreementPhoto(agreementId: string, formData: FormData): Promise<ServerActionResult<{ id: string; status: string }>> {
  const gate = await requireAgreementActor();
  if ('error' in gate) return { data: null, error: gate.error };

  const agreement = await prisma.agreement.findUnique({ where: { id: agreementId } });
  if (!agreement) return err('NOT_FOUND', 'Agreement not found.');
  if (agreement.status !== 'owner_signed') {
    return err('CONFLICT', `Agreement must be 'owner_signed' before the photo (currently '${agreement.status}').`);
  }

  const file = formData.get('file') as File;
  if (!file) return err('VALIDATION_ERROR', 'No file provided.');
  if (!['image/jpeg', 'image/png'].includes(file.type)) {
    return err('VALIDATION_ERROR', 'Only JPEG/PNG images are allowed.');
  }
  if (file.size > 8 * 1024 * 1024) {
    return err('VALIDATION_ERROR', 'File is too large. Maximum size is 8MB.');
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const fileHash = crypto.createHash('sha256').update(buffer).digest('hex');
  const ext = file.name.split('.').pop() || 'jpg';
  const path = `agreements/${agreementId}/${Date.now()}_${crypto.randomBytes(4).toString('hex')}.${ext}`;

  const supabase = getAdminSupabase();
  const { error: uploadError } = await supabase.storage.from('media').upload(path, buffer, { contentType: file.type });
  if (uploadError) return err('INTERNAL', 'Upload failed: ' + uploadError.message);

  try {
    await prisma.$transaction(async (tx) => {
      const doc = await tx.legalDocument.create({
        data: {
          doc_type: 'signed_agreement_photo',
          listing_id: agreement.listing_id,
          storage_url: path,
          file_hash: fileHash,
          uploaded_by_id: gate.actor.id,
        },
      });
      await tx.agreement.update({
        where: { id: agreementId },
        data: { status: 'photo_uploaded', photo_document_id: doc.id },
      });
      await tx.agreementEvent.create({
        data: { agreement_id: agreementId, actor_id: gate.actor.id, actor_role: gate.actor.role, type: 'photo_uploaded', occurred_at: new Date() },
      });
    });
    revalidatePath('/admin/agreement-codes');
    return ok({ id: agreementId, status: 'photo_uploaded' });
  } catch (e) {
    console.error('[uploadAgreementPhoto]', e);
    return err('INTERNAL', 'Failed to save Agreement photo.');
  }
}

export type AgreementCodeRejectReason =
  | 'unknown_code'
  | 'code_voided'
  | 'code_already_consumed'
  | 'wrong_owner'
  | 'no_agreement_for_actor'
  | 'agreement_incomplete';

/**
 * Shared code-validation + consumption logic (Objective 1) — called from BOTH
 * close paths (portal closeListingDeal and, conceptually, the mobile
 * close_broker_deal RPC mirrors this same logic in SQL). Must run inside the
 * caller's existing $transaction so code consumption and the ListingTransaction
 * insert commit atomically.
 *
 * Resolves the actor's own in-progress Agreement for this listing (there should
 * be at most one live one per listing per actor at photo_uploaded), validates
 * the entered serial against it, and on success links transaction_id + consumes
 * the code — but does NOT create the ListingTransaction itself; the caller does
 * that in the same transaction.
 */
export async function validateAndConsumeAgreementCode(
  tx: Prisma.TransactionClient,
  actorId: string,
  listingId: string,
  serialNumber: string,
): Promise<{ ok: true; agreementId: string } | { ok: false; reason: AgreementCodeRejectReason }> {
  const code = await tx.agreementCode.findUnique({ where: { serial_number: serialNumber.trim() } });
  if (!code) return { ok: false, reason: 'unknown_code' };
  if (code.status === 'voided') return { ok: false, reason: 'code_voided' };
  if (code.status === 'consumed_on_deal') return { ok: false, reason: 'code_already_consumed' };
  if (code.allocated_to_id !== actorId) return { ok: false, reason: 'wrong_owner' };

  const agreement = await tx.agreement.findFirst({
    where: { listing_id: listingId, filled_by_id: actorId, status: 'photo_uploaded', transaction_id: null },
    orderBy: { created_at: 'desc' },
  });
  if (!agreement) return { ok: false, reason: 'no_agreement_for_actor' };
  if (agreement.status !== 'photo_uploaded') return { ok: false, reason: 'agreement_incomplete' };

  await tx.agreementCode.update({
    where: { id: code.id },
    data: { status: 'consumed_on_deal', agreement_id: agreement.id, consumed_at: new Date() },
  });
  // transaction_id is set by the caller once the ListingTransaction id is known.
  await tx.agreementEvent.create({
    data: { agreement_id: agreement.id, actor_id: actorId, actor_role: (await tx.profile.findUnique({ where: { id: actorId }, select: { role: true } }))!.role, type: 'code_consumed', occurred_at: new Date() },
  });

  return { ok: true, agreementId: agreement.id };
}

export const AGREEMENT_CODE_REJECT_MESSAGES: Record<AgreementCodeRejectReason, string> = {
  unknown_code: 'Agreement code not recognized.',
  code_voided: 'This Agreement code has been voided.',
  code_already_consumed: 'This Agreement code has already been used on another deal.',
  wrong_owner: 'This Agreement code is not allocated to you.',
  no_agreement_for_actor: 'No completed Agreement (signed + photographed) found for this listing under your account.',
  agreement_incomplete: 'The Agreement for this listing is not yet at the photo-uploaded stage.',
};
