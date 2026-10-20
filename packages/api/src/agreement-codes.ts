'use server';

import { prisma, type Prisma, type AgreementCodeStatus } from '@Gezalink/database';
import { revalidatePath } from 'next/cache';

import { appError, ok, err, type ServerActionResult } from './errors';
import { getMyProfile } from './profile';
import { blockedWriteError } from './write-guard';
import { assertCan, isPermissionDenied, type Action } from './domain/permissions';
import { resolveActor } from './domain/actor';
import { mustTransition, transitionAgreementCode } from './status-transition';

/**
 * Agreement Code inventory administration (pr-new.md §9, Phase 2).
 *
 * Codes are pre-issued in serial-numbered batches, then allocated one at a time
 * to a named custodian — a real inventory record, never free text. Binding
 * (the agreement's photo step) and consumption (the close) happen exclusively in
 * the agreement / close flow (agreements.ts, transactions.ts, the mobile
 * register_agreement_photo / close_broker_deal_v2 RPCs), never here. City Admin +
 * Super Admin only.
 *
 * Eligible custodians (D10 rule 5): an advisor, a SubCity Admin, a City Admin or a
 * Premium Broker — anyone who can hold the paper form at a showing. Never an
 * intake agent or a standard broker.
 *
 * Lifecycle: issued → allocated_to_actor → bound_to_agreement (the form was
 * photographed) → consumed_on_deal (the closer entered it), or voided.
 */

const CUSTODIAN_ROLES = ['advisor', 'subcity_admin', 'city_admin'] as const;

type ActorProfile = NonNullable<Awaited<ReturnType<typeof getMyProfile>>['data']>;
type AdminGate = { error: ReturnType<typeof appError> } | { actor: ActorProfile };

async function requireCodeAdmin(): Promise<AdminGate> {
  const { data: actor } = await getMyProfile();
  if (!actor) return { error: appError('UNAUTHORIZED', 'You are not signed in.') };
  if (!['super_admin', 'city_admin'].includes(actor.role)) {
    return { error: appError('FORBIDDEN', 'Only City Admin / Super Admin can manage Agreement Codes.') };
  }
  return { actor };
}

/**
 * The write gate for code administration: the matrix rows `agreement_code.issue / allocate / void`
 * (City Admin of the batch's own city, Super Admin). Unlike the role-only `requireCodeAdmin` used by
 * the reads, this loads the actor's city and decides on the BATCH's city, so a City Admin cannot
 * issue, allocate or void another city's codes.
 */
async function authorizeCodeWrite(action: Action, cityId: string): Promise<AdminGate> {
  const resolved = await resolveActor();
  if (resolved.error) return { error: resolved.error };
  try {
    assertCan(resolved.data, action, { cityId });
  } catch (e) {
    if (isPermissionDenied(e)) return { error: e.appError };
    throw e;
  }
  const { data: actor } = await getMyProfile();
  if (!actor) return { error: appError('UNAUTHORIZED', 'You are not signed in.') };
  return { actor };
}

export interface AgreementCodeRow {
  id: string;
  serial_number: string;
  status: AgreementCodeStatus;
  allocated_to: { id: string; full_name: string; role: string } | null;
  allocated_at: Date | null;
  consumed_at: Date | null;
  transaction_id: string | null;
  voided_at: Date | null;
  void_reason: string | null;
}

export interface AgreementCodeBatchSummary {
  id: string;
  city_id: string;
  city_name: string;
  prefix: string;
  quantity: number;
  issued_at: Date;
  issued_by: string;
  note: string | null;
  counts: { issued: number; allocated: number; bound: number; consumed: number; voided: number };
}

/** Issue a new batch of N serial codes for a city. */
export async function issueCodeBatch(input: {
  cityId: string;
  prefix: string;
  quantity: number;
  note?: string;
}): Promise<ServerActionResult<{ batchId: string }>> {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  const gate = await authorizeCodeWrite('agreement_code.issue', input.cityId);
  if ('error' in gate) return { data: null, error: gate.error };

  const prefix = input.prefix.trim().toUpperCase();
  if (!prefix || !/^[A-Z]{2,6}$/.test(prefix)) {
    return err('VALIDATION_ERROR', 'Prefix must be 2-6 uppercase letters.');
  }
  if (!Number.isInteger(input.quantity) || input.quantity < 1 || input.quantity > 500) {
    return err('VALIDATION_ERROR', 'Quantity must be between 1 and 500.');
  }

  const city = await prisma.city.findUnique({ where: { id: input.cityId }, select: { id: true } });
  if (!city) return err('NOT_FOUND', 'City not found.');

  try {
    const batchId = await prisma.$transaction(async (tx) => {
      const batch = await tx.agreementCodeBatch.create({
        data: {
          city_id: input.cityId,
          prefix,
          quantity: input.quantity,
          issued_by_id: gate.actor.id,
          note: input.note?.trim() || null,
        },
      });

      // Serial format: <PREFIX>-<YEAR>-<seq>, sequenced within this batch only
      // (uniqueness is enforced by the global serial_number unique index, so a
      // collision across batches/years just needs a fresh start point per batch).
      const year = new Date().getFullYear();
      const rows = Array.from({ length: input.quantity }, (_, i) => ({
        batch_id: batch.id,
        serial_number: `${prefix}-${year}-${String(i + 1).padStart(6, '0')}`,
      }));
      await tx.agreementCode.createMany({ data: rows });

      await tx.auditLog.create({
        data: {
          action: 'admin_override',
          entity_type: 'agreement_code_batch',
          entity_id: batch.id,
          actor_id: gate.actor.id,
          new_value: { city_id: input.cityId, prefix, quantity: input.quantity },
          note: `Issued ${input.quantity} Agreement Codes (prefix ${prefix})`,
        },
      });

      return batch.id;
    });

    revalidatePath('/admin/agreement-codes');
    return ok({ batchId });
  } catch (e) {
    console.error('[issueCodeBatch]', e);
    return err('INTERNAL', 'Failed to issue code batch.');
  }
}

/** Allocate a single issued code to a named custodian (advisor, SubCity/City Admin, premium broker). */
export async function allocateCode(codeId: string, actorProfileId: string): Promise<ServerActionResult<{ id: string }>> {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  const owning = await prisma.agreementCode.findUnique({ where: { id: codeId }, select: { batch: { select: { city_id: true } } } });
  if (!owning) return err('NOT_FOUND', 'Code not found.');
  const gate = await authorizeCodeWrite('agreement_code.allocate', owning.batch.city_id);
  if ('error' in gate) return { data: null, error: gate.error };

  const [code, allocatee] = await Promise.all([
    prisma.agreementCode.findUnique({ where: { id: codeId }, select: { id: true, status: true } }),
    prisma.profile.findUnique({
      where: { id: actorProfileId },
      select: { id: true, role: true, local_broker: { select: { tier: true } } },
    }),
  ]);
  if (!code) return err('NOT_FOUND', 'Code not found.');
  if (code.status !== 'issued') return err('CONFLICT', `Code is ${code.status}, not issued.`);
  if (!allocatee) return err('NOT_FOUND', 'Allocatee profile not found.');
  const isEligible =
    (CUSTODIAN_ROLES as readonly string[]).includes(allocatee.role) ||
    (allocatee.role === 'local_broker' && allocatee.local_broker?.tier === 'premium');
  if (!isEligible) {
    return err('VALIDATION_ERROR', 'Codes may only be allocated to an advisor, a SubCity Admin, a City Admin or a premium local_broker.');
  }

  try {
    await prisma.$transaction(async (tx) => {
      await mustTransition(transitionAgreementCode(tx, codeId, 'allocated_to_actor', 'issued'), 'transitionAgreementCode allocated');
      await tx.agreementCode.update({
        where: { id: codeId },
        data: { allocated_to_id: actorProfileId, allocated_at: new Date() },
      });
      await tx.auditLog.create({
        data: {
          action: 'admin_override',
          entity_type: 'agreement_code',
          entity_id: codeId,
          actor_id: gate.actor.id,
          new_value: { allocated_to_id: actorProfileId },
          note: `Code allocated to ${actorProfileId}`,
        },
      });
    });
    revalidatePath('/admin/agreement-codes');
    return ok({ id: codeId });
  } catch (e) {
    console.error('[allocateCode]', e);
    return err('INTERNAL', 'Failed to allocate code.');
  }
}

/** Void a code — administratively kills it; never consumable again. */
export async function voidCode(codeId: string, reason: string): Promise<ServerActionResult<{ id: string }>> {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  const owning = await prisma.agreementCode.findUnique({ where: { id: codeId }, select: { batch: { select: { city_id: true } } } });
  if (!owning) return err('NOT_FOUND', 'Code not found.');
  const gate = await authorizeCodeWrite('agreement_code.void', owning.batch.city_id);
  if ('error' in gate) return { data: null, error: gate.error };
  if (!reason?.trim()) return err('VALIDATION_ERROR', 'A void reason is required.');

  const code = await prisma.agreementCode.findUnique({ where: { id: codeId }, select: { status: true } });
  if (!code) return err('NOT_FOUND', 'Code not found.');
  if (code.status === 'consumed_on_deal') return err('CONFLICT', 'A consumed code cannot be voided.');
  // Voiding a code bound to an agreement would orphan the form's evidence (D10).
  if (code.status === 'bound_to_agreement') {
    return err('CONFLICT', 'A code bound to an agreement cannot be voided; resolve the agreement first.');
  }
  if (code.status === 'voided') return err('CONFLICT', 'Code is already voided.');

  try {
    await prisma.$transaction(async (tx) => {
      await mustTransition(transitionAgreementCode(tx, codeId, 'voided', code.status), 'transitionAgreementCode voided');
      await tx.agreementCode.update({
        where: { id: codeId },
        data: { voided_at: new Date(), voided_by_id: gate.actor.id, void_reason: reason.trim() },
      });
      await tx.auditLog.create({
        data: {
          action: 'admin_override',
          entity_type: 'agreement_code',
          entity_id: codeId,
          actor_id: gate.actor.id,
          new_value: { status: 'voided', reason: reason.trim() },
          note: `Code voided: ${reason.trim()}`,
        },
      });
    });
    revalidatePath('/admin/agreement-codes');
    return ok({ id: codeId });
  } catch (e) {
    console.error('[voidCode]', e);
    return err('INTERNAL', 'Failed to void code.');
  }
}

/** Full inventory list — powers the "issued N, consumed M, voided K, unaccounted" report. */
export async function listCodeInventory(filters?: { cityId?: string; batchId?: string; status?: AgreementCodeStatus }): Promise<ServerActionResult<AgreementCodeRow[]>> {
  const gate = await requireCodeAdmin();
  if ('error' in gate) return { data: null, error: gate.error };

  const where: Prisma.AgreementCodeWhereInput = {
    ...(filters?.batchId ? { batch_id: filters.batchId } : {}),
    ...(filters?.cityId ? { batch: { city_id: filters.cityId } } : {}),
    ...(filters?.status ? { status: filters.status } : {}),
  };

  const codes = await prisma.agreementCode.findMany({
    where,
    include: {
      allocated_to: { select: { id: true, full_name: true, role: true } },
      agreement: { select: { transaction_id: true } },
    },
    orderBy: { created_at: 'desc' },
    take: 500,
  });

  return ok(
    codes.map((c) => ({
      id: c.id,
      serial_number: c.serial_number,
      status: c.status,
      allocated_to: c.allocated_to,
      allocated_at: c.allocated_at,
      consumed_at: c.consumed_at,
      transaction_id: c.agreement?.transaction_id ?? null,
      voided_at: c.voided_at,
      void_reason: c.void_reason,
    })),
  );
}

/** Search eligible custodians (advisor, SubCity/City Admin, premium broker) for the allocate picker. */
export async function searchAllocatees(query: string): Promise<ServerActionResult<{ id: string; full_name: string; role: string; sublabel: string }[]>> {
  const gate = await requireCodeAdmin();
  if ('error' in gate) return { data: null, error: gate.error };
  if (!query.trim()) return ok([]);

  const rows = await prisma.profile.findMany({
    where: {
      full_name: { contains: query.trim(), mode: 'insensitive' },
      deleted_at: null,
      OR: [
        { role: { in: [...CUSTODIAN_ROLES] } },
        { role: 'local_broker', local_broker: { tier: 'premium' } },
      ],
    },
    select: { id: true, full_name: true, role: true, phone_number: true },
    take: 20,
  });

  return ok(rows.map((r) => ({ id: r.id, full_name: r.full_name, role: r.role, sublabel: r.phone_number ?? '—' })));
}

/** Batch-level summary — issued vs. consumed vs. voided vs. unaccounted-for. */
export async function listCodeBatches(): Promise<ServerActionResult<AgreementCodeBatchSummary[]>> {
  const gate = await requireCodeAdmin();
  if ('error' in gate) return { data: null, error: gate.error };

  const batches = await prisma.agreementCodeBatch.findMany({
    include: {
      city: { select: { name: true } },
      issued_by: { select: { full_name: true } },
      codes: { select: { status: true } },
    },
    orderBy: { issued_at: 'desc' },
  });

  return ok(
    batches.map((b) => ({
      id: b.id,
      city_id: b.city_id,
      city_name: b.city.name,
      prefix: b.prefix,
      quantity: b.quantity,
      issued_at: b.issued_at,
      issued_by: b.issued_by.full_name,
      note: b.note,
      counts: {
        issued: b.codes.filter((c) => c.status === 'issued').length,
        allocated: b.codes.filter((c) => c.status === 'allocated_to_actor').length,
        bound: b.codes.filter((c) => c.status === 'bound_to_agreement').length,
        consumed: b.codes.filter((c) => c.status === 'consumed_on_deal').length,
        voided: b.codes.filter((c) => c.status === 'voided').length,
      },
    })),
  );
}
