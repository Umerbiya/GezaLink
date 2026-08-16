'use server';

import { prisma, Prisma } from '@Gezalink/database';
import { revalidatePath } from 'next/cache';

import { appError, ok, err, type ServerActionResult } from './errors';
import { getMyProfile } from './profile';

/**
 * §6 two-tier reserve (Phase 3) — reservation TTL extension + tie-break conflict
 * administration. The 72h hard-reserve TTL is enforced by cron/reserve-expiry;
 * this file is the human levers on top of it.
 */

const RESERVE_EXTENSION_MS = 72 * 60 * 60 * 1000;

// Who may extend a reservation or resolve a tie-break: the managed-marketplace
// contact center plus the admin chain. Brokers are deliberately excluded — this
// is an oversight lever, not a party-to-the-deal action.
const RESERVE_ADMIN_ROLES = ['call_center_agent', 'subcity_admin', 'city_admin', 'super_admin'];

/**
 * One-time call-center extension of a Tier-2 reservation's 72h TTL (§6). Pushes
 * reserved_deadline_at out by another 72h and burns the one-shot flag so a second
 * extension is refused. Only valid while the listing is actually `reserved`.
 *
 * §11 retrofit (Phase 4): this is an on-behalf action for the reserving tenant,
 * so it flows through the SAME audited call-record as offer on-behalf responses
 * (`call_center_on_behalf_actions`) — not a bespoke audit_logs write. A verbal
 * consent note is mandatory; the structured call record plus the generic
 * audit_logs row (which references it) give both the on-behalf trail and the
 * admin audit stream, one mechanism rather than two.
 */
export async function extendReservation(
  listingId: string,
  verbalConsent: string,
  callReference?: string,
): Promise<ServerActionResult<{ reserved_deadline_at: Date }>> {
  const { data: actor } = await getMyProfile();
  if (!actor) return err('UNAUTHORIZED', 'You are not signed in.');
  if (!RESERVE_ADMIN_ROLES.includes(actor.role)) {
    return err('FORBIDDEN', 'You are not permitted to extend reservations.');
  }
  if (!verbalConsent?.trim()) {
    return err('VALIDATION_ERROR', 'A verbal-consent note is required to extend a reservation on the tenant’s behalf.');
  }

  try {
    const result = await prisma.$transaction(async (tx) => {
      const locked = await tx.$queryRaw<{ status: string; reserved_deadline_at: Date | null; reservation_extension_used: boolean }[]>(
        Prisma.sql`SELECT status, reserved_deadline_at, reservation_extension_used FROM listings WHERE id = ${listingId}::uuid FOR UPDATE`,
      );
      const l = locked[0];
      if (!l) return { ok: false as const, error: appError('NOT_FOUND', 'Listing not found.') };
      if (l.status !== 'reserved') return { ok: false as const, error: appError('CONFLICT', 'Only a reserved listing can have its reservation extended.') };
      if (l.reservation_extension_used) return { ok: false as const, error: appError('CONFLICT', 'This reservation has already been extended once.') };

      // Extend from the later of (now, current deadline) so an extension near the
      // wire always yields a full window rather than a partially-elapsed one.
      const base = l.reserved_deadline_at && l.reserved_deadline_at > new Date() ? l.reserved_deadline_at : new Date();
      const newDeadline = new Date(base.getTime() + RESERVE_EXTENSION_MS);

      await tx.listing.update({
        where: { id: listingId },
        data: { reserved_deadline_at: newDeadline, reservation_extension_used: true },
      });
      // §11 audited call record — same shape as an offer on-behalf action.
      const callRecord = await tx.callCenterOnBehalfAction.create({
        data: {
          agent_id: actor.id,
          listing_id: listingId,
          action_type: 'reservation_extend',
          on_behalf_of: 'reserving_tenant',
          call_outcome: 'reached_extension',
          verbal_consent_note: verbalConsent.trim(),
          call_reference: callReference?.trim() || null,
        },
      });
      await tx.auditLog.create({
        data: {
          action: 'admin_override',
          entity_type: 'listing',
          entity_id: listingId,
          actor_id: actor.id,
          new_value: {
            reserved_deadline_at: newDeadline.toISOString(),
            reservation_extension_used: true,
            call_record_id: callRecord.id,
          },
          note: 'Reservation TTL extended once (§6/§11 call-center on-behalf extension)',
        },
      });
      return { ok: true as const, data: { reserved_deadline_at: newDeadline } };
    });

    if (!result.ok) return { data: null, error: result.error };
    revalidatePath('/admin/listings');
    return ok(result.data);
  } catch (e) {
    console.error('[extendReservation]', e);
    return err('INTERNAL', 'Failed to extend the reservation.');
  }
}

// ── Tie-break conflicts (§6) ────────────────────────────────────────────────
// Resolving is an admin decision, not a call-center one, so brokers AND the
// contact center are excluded here.
const CONFLICT_ADMIN_ROLES = ['subcity_admin', 'city_admin', 'super_admin'];

export interface ReservationConflictRow {
  id: string;
  listing_id: string;
  listing_title: string;
  status: string;
  created_at: Date;
  winning: { agreement_id: string; tenant_name: string | null; signed_at: Date | null };
  losing: { agreement_id: string; tenant_name: string | null; signed_at: Date | null };
  resolution_note: string | null;
  resolved_at: Date | null;
}

export async function listReservationConflicts(filters?: { status?: 'pending' | 'all' }): Promise<ServerActionResult<ReservationConflictRow[]>> {
  const { data: actor } = await getMyProfile();
  if (!actor) return err('UNAUTHORIZED', 'You are not signed in.');
  if (!CONFLICT_ADMIN_ROLES.includes(actor.role)) return err('FORBIDDEN', 'Admins only.');

  const rows = await prisma.reservationConflict.findMany({
    where: filters?.status === 'all' ? {} : { status: 'pending' },
    include: {
      listing: { select: { title: true } },
      winning_agreement: { select: { id: true, tenant_name: true, tenant_signed_at: true } },
      losing_agreement: { select: { id: true, tenant_name: true, tenant_signed_at: true } },
    },
    orderBy: { created_at: 'desc' },
    take: 200,
  });

  return ok(
    rows.map((c) => ({
      id: c.id,
      listing_id: c.listing_id,
      listing_title: c.listing.title,
      status: c.status,
      created_at: c.created_at,
      winning: { agreement_id: c.winning_agreement.id, tenant_name: c.winning_agreement.tenant_name, signed_at: c.winning_agreement.tenant_signed_at },
      losing: { agreement_id: c.losing_agreement.id, tenant_name: c.losing_agreement.tenant_name, signed_at: c.losing_agreement.tenant_signed_at },
      resolution_note: c.resolution_note,
      resolved_at: c.resolved_at,
    })),
  );
}

/**
 * Record the admin's tie-break decision. `first_wins` upholds the default (the
 * earlier signer keeps the reserve — no state change needed, the listing already
 * reflects it). `overridden` records that the admin ruled for the later signer;
 * note that operational enforcement of WHO closes still happens at close time via
 * Agreement-Code ownership (§9) — this resolution is the audited decision record,
 * it does not itself re-point the listing's reserve. A reason is required.
 */
export async function resolveReservationConflict(
  conflictId: string,
  resolution: 'first_wins' | 'overridden',
  note: string,
): Promise<ServerActionResult<{ id: string }>> {
  const { data: actor } = await getMyProfile();
  if (!actor) return err('UNAUTHORIZED', 'You are not signed in.');
  if (!CONFLICT_ADMIN_ROLES.includes(actor.role)) return err('FORBIDDEN', 'Admins only.');
  if (!note?.trim()) return err('VALIDATION_ERROR', 'A resolution note is required.');

  const conflict = await prisma.reservationConflict.findUnique({ where: { id: conflictId }, select: { status: true } });
  if (!conflict) return err('NOT_FOUND', 'Conflict not found.');
  if (conflict.status !== 'pending') return err('CONFLICT', 'This conflict is already resolved.');

  const nextStatus = resolution === 'first_wins' ? 'resolved_first_wins' : 'resolved_overridden';

  try {
    await prisma.$transaction(async (tx) => {
      await tx.reservationConflict.update({
        where: { id: conflictId },
        data: { status: nextStatus, resolution_note: note.trim(), resolved_by_id: actor.id, resolved_at: new Date() },
      });
      await tx.auditLog.create({
        data: {
          action: 'admin_override',
          entity_type: 'reservation_conflict',
          entity_id: conflictId,
          actor_id: actor.id,
          new_value: { status: nextStatus, resolution: resolution } as Prisma.InputJsonValue,
          note: `Reservation tie-break resolved (${nextStatus}): ${note.trim()}`,
        },
      });
    });
    revalidatePath('/admin/reservation-conflicts');
    return ok({ id: conflictId });
  } catch (e) {
    console.error('[resolveReservationConflict]', e);
    return err('INTERNAL', 'Failed to resolve the conflict.');
  }
}
