'use server';
import { err, appError, maybeErrorMessage } from './errors';

import { prisma, Prisma } from '@Gezalink/database';
import { getMyProfile } from './profile';
import { revalidatePath } from 'next/cache';
import Decimal from 'decimal.js';
import { blockedWriteError } from './write-guard';
import { authorizeCould, authorizeFor } from './domain/authorize';
import { validateInput } from './validate-input';
import { raiseDisputeSchema, resolveDisputeSchema } from '@Gezalink/core-sdk/validators';
import { callRpcAs } from './rpc-core';
import { domainAppError } from './domain/errors';
import { transitionPayout } from './status-transition';

/** The ledger credits a profile, so a refund to a customer with no account cannot be recorded. */
function customerProfileOf(d: { showing_request: { customer: { profile_id: string | null } } | null }): string {
  const id = d.showing_request?.customer.profile_id;
  if (!id) throw new Error('The customer has no account to credit');
  return id;
}

/** What each kind of dispute can end in. Money only moves for showing and payout disputes. */
const RESOLUTIONS_BY_SUBJECT = {
  showing: ['refunded_to_tenant', 'released_to_platform', 'split'],
  deal: ['no_action'],
  payout: ['payout_released', 'payout_rejected'],
} as const;

type Subject = { type: 'showing' | 'deal' | 'payout'; id: string; label: string; href: string };

/** A one-line description and an admin link for each dispute's subject, in two queries. */
async function describeSubjects(
  rows: Array<{ id: string; subject_type: 'showing' | 'deal' | 'payout'; subject_id: string }>,
): Promise<Map<string, Subject>> {
  const out = new Map<string, Subject>();
  const dealIds = rows.filter((r) => r.subject_type === 'deal').map((r) => r.subject_id);
  const payoutIds = rows.filter((r) => r.subject_type === 'payout').map((r) => r.subject_id);
  const [deals, payouts] = await Promise.all([
    dealIds.length
      ? prisma.listingTransaction.findMany({ where: { id: { in: dealIds } }, select: { id: true, listing: { select: { title: true } } } })
      : [],
    payoutIds.length
      ? prisma.payoutRequest.findMany({
          where: { id: { in: payoutIds } },
          select: { id: true, payout_type: true, transaction_id: true, payee: { select: { full_name: true } }, transaction: { select: { listing: { select: { title: true } } } } },
        })
      : [],
  ]);
  const dealById = new Map(deals.map((d) => [d.id, d]));
  const payoutById = new Map(payouts.map((p) => [p.id, p]));
  for (const r of rows) {
    if (r.subject_type === 'showing') {
      out.set(r.id, { type: 'showing', id: r.subject_id, label: 'Showing bypass', href: `/admin/showings/${r.subject_id}` });
    } else if (r.subject_type === 'deal') {
      const d = dealById.get(r.subject_id);
      out.set(r.id, { type: 'deal', id: r.subject_id, label: `Deal: ${d?.listing.title ?? r.subject_id.slice(0, 8)}`, href: `/admin/transactions/${r.subject_id}` });
    } else {
      const p = payoutById.get(r.subject_id);
      out.set(r.id, {
        type: 'payout',
        id: r.subject_id,
        label: p ? `Payout (${p.payout_type.replace(/_/g, ' ')}) to ${p.payee.full_name}: ${p.transaction.listing.title}` : `Payout ${r.subject_id.slice(0, 8)}`,
        href: p ? `/admin/transactions/${p.transaction_id}` : '/admin/payouts',
      });
    }
  }
  return out;
}

/**
 * Raise a dispute on a deal or a payout (P4.7). The SQL `raise_dispute` is the one writer: it
 * decides who may (super admin, the city's admin and finance, the payee), puts a payout on hold
 * with a `dispute_hold` ledger entry, and writes the audit row. This wrapper only checks the
 * capability and maps the raised code.
 */
export async function raiseDispute(input: { subjectType: 'deal' | 'payout'; subjectId: string; reason: string }) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const auth = await authorizeCould('dispute.raise');
    if (auth.error) return { data: null, error: auth.error };

    const parsed = validateInput(raiseDisputeSchema, input);
    if (parsed.error) return { data: null, error: parsed.error };
    input = parsed.data;

    const res = await callRpcAs<{ id: string; subject_type: string; frozen_amount: string | null }>(
      { id: auth.data.id },
      'raise_dispute',
      { p_subject_type: input.subjectType, p_subject_id: { value: input.subjectId, cast: 'uuid' }, p_reason: input.reason },
    );
    if (res.error) {
      if (/^[a-z][a-z0-9_]{2,63}$/.test(res.error.message)) return { data: null, error: domainAppError(res.error.message) };
      console.error('[raiseDispute]', res.error.message);
      return err('INTERNAL', 'Failed to raise the dispute.');
    }
    revalidatePath('/admin/disputes');
    revalidatePath('/admin/payouts');
    revalidatePath('/admin/transactions');
    return { data: res.data!, error: null };
  } catch (e: unknown) {
    console.error('[raiseDispute]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function getDisputes(filters?: { status?: string }) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor || !['city_admin', 'super_admin'].includes(actor.role)) {
      return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    }

    let whereClause: any = {};
    if (filters?.status && filters.status !== '__all__') {
      whereClause.status = filters.status;
    }

    if (actor.role === 'city_admin') {
      const cityAdmin = await prisma.cityAdminProfile.findUnique({ where: { id: actor.id } });
      // `city_id` is on every dispute (backfilled, and set when raised), so one filter covers
      // showing, deal and payout disputes. No city assignment sees nothing, not everything.
      whereClause.city_id = cityAdmin?.assigned_city_id ?? '00000000-0000-0000-0000-000000000000';
    }

    const disputes = await prisma.dispute.findMany({
      where: whereClause,
      include: {
        showing_request: {
          select: {
            id: true,
            status: true,
            customer: { select: { full_name: true } },
            listing: { select: { title: true } }
          }
        }
      },
      orderBy: { created_at: 'desc' }
    });

    const subjects = await describeSubjects(disputes);
    const serialized = disputes.map(d => ({
      ...d,
      frozen_amount: d.frozen_amount?.toString() ?? null,
      subject: subjects.get(d.id)!,
    }));

    return { data: serialized, error: null };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function getDisputeDetail(disputeId: string) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor || !['city_admin', 'super_admin'].includes(actor.role)) {
      return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    }

    const dispute = await prisma.dispute.findUnique({
      where: { id: disputeId },
      include: {
        showing_request: {
          include: {
            customer: true,
            listing: { include: { sub_city: true, local_broker: true } }
          }
        }
      }
    });

    if (!dispute) return { data: null, error: appError('NOT_FOUND', 'Dispute not found') };
    if (actor.role === 'city_admin') {
      const cityAdmin = await prisma.cityAdminProfile.findUnique({ where: { id: actor.id } });
      if (!cityAdmin || (dispute.city_id && dispute.city_id !== cityAdmin.assigned_city_id)) {
        return { data: null, error: appError('NOT_FOUND', 'Dispute not found') };
      }
    }
    const subject = (await describeSubjects([dispute])).get(dispute.id)!;

    const logs = await prisma.auditLog.findMany({
      where: {
        entity_type: 'dispute',
        entity_id: disputeId
      },
      orderBy: { created_at: 'desc' }
    });

    const actorIds = Array.from(new Set(logs.map(l => l.actor_id).filter(Boolean))) as string[];
    const actors = await prisma.profile.findMany({
      where: { id: { in: actorIds } },
      select: { id: true, full_name: true }
    });
    const actorMap = Object.fromEntries(actors.map(a => [a.id, a]));

    const serializedLogs = logs.map(log => ({
      ...log,
      actor: log.actor_id ? actorMap[log.actor_id] : { full_name: 'System' }
    }));

    return {
      data: {
        ...dispute,
        frozen_amount: dispute.frozen_amount?.toString() ?? null,
        subject,
        resolutions: RESOLUTIONS_BY_SUBJECT[dispute.subject_type],
        logs: serializedLogs
      },
      error: null
    };
  } catch (e: unknown) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function resolveDispute(disputeId: string, resolution: string, note: string, splits?: { tenant?: number, platform?: number }) {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  try {
    const auth = await authorizeFor('dispute.resolve');
    if (auth.error) return { data: null, error: auth.error };
    const actor = auth.data;

    const parsed = validateInput(resolveDisputeSchema, { disputeId, resolution, note, splits });
    if (parsed.error) return { data: null, error: parsed.error };
    note = parsed.data.note;
    // Money stays a two-decimal string through validation; the ledger code below takes numbers.
    splits = parsed.data.splits && {
      tenant: parsed.data.splits.tenant === undefined ? undefined : Number(parsed.data.splits.tenant),
      platform: parsed.data.splits.platform === undefined ? undefined : Number(parsed.data.splits.platform),
    };

    await prisma.$transaction(async (tx) => {
      const dispute = await tx.dispute.findUnique({ where: { id: disputeId }, include: { showing_request: { include: { listing: true, customer: true } } } });
      if (!dispute) throw new Error('Dispute not found');

      // Reject unknown resolutions BEFORE touching the row. Without this, an invalid value would
      // still set dispute.status but match none of the release branches below — silently leaving
      // the frozen funds locked forever. What is valid depends on what the dispute is about.
      const valid: readonly string[] = RESOLUTIONS_BY_SUBJECT[dispute.subject_type];
      if (!valid.includes(resolution)) {
        throw new Error(`VALIDATION: Invalid resolution '${resolution}' for a ${dispute.subject_type} dispute. Must be one of: ${valid.join(', ')}`);
      }

      if (actor.role === 'subcity_admin') {
        // A SubCity Admin resolves only showing disputes inside their sub-city.
        const subcityAdmin = await tx.subCityAdminProfile.findUnique({ where: { id: actor.id } });
        if (
          dispute.subject_type !== 'showing' || !dispute.showing_request ||
          !subcityAdmin || dispute.showing_request.listing.sub_city_id !== subcityAdmin.assigned_sub_city_id
        ) {
          throw new Error('Unauthorized: You can only resolve disputes for listings in your assigned sub-city');
        }
      } else if (actor.role === 'city_admin') {
        const cityAdmin = await tx.cityAdminProfile.findUnique({ where: { id: actor.id } });
        if (!cityAdmin || (dispute.city_id && dispute.city_id !== cityAdmin.assigned_city_id)) {
          throw new Error('Unauthorized: You can only resolve disputes in your assigned city');
        }
      }

      if (dispute.status !== 'pending') throw new Error('DISPUTE_ALREADY_RESOLVED');

      const frozenAmount = dispute.frozen_amount;

      // Money conservation: a split must release EXACTLY the frozen amount — no more, no less —
      // so the sum of dispute_release entries reconciles against the dispute_hold.
      if (resolution === 'split') {
        const tenantAmt = new Decimal(splits?.tenant ?? 0);
        const platformAmt = new Decimal(splits?.platform ?? 0);
        const frozen = new Decimal(frozenAmount!.toString());
        if (tenantAmt.lessThan(0) || platformAmt.lessThan(0)) {
          throw new Error('SPLIT_INVALID: split amounts must be non-negative');
        }
        if (!tenantAmt.plus(platformAmt).equals(frozen)) {
          throw new Error(
            `SPLIT_MISMATCH: tenant + platform (${tenantAmt.plus(platformAmt).toFixed(2)}) must equal the frozen amount (${frozen.toFixed(2)})`,
          );
        }
      }

      await tx.dispute.update({
        where: { id: disputeId },
        data: {
          status: resolution as any,
          resolution_note: note,
          resolved_by_id: actor.id,
          resolved_at: new Date()
        }
      });

      if (dispute.subject_type === 'payout') {
        // Lift the hold either way (a dispute_release back to the payee cancels the dispute_hold),
        // then, for a rejection, reject the payout. The hold trigger only blocks moving a payout
        // FORWARD while pending, and the dispute is no longer pending at this point.
        const payout = await tx.payoutRequest.findUniqueOrThrow({
          where: { id: dispute.subject_id },
          select: { id: true, payee_id: true, transaction_id: true, status: true },
        });
        await tx.transactionLedgerEntry.create({
          data: {
            transaction_id: payout.transaction_id,
            recipient_id: payout.payee_id,
            amount: frozenAmount!,
            entry_type: 'dispute_release',
            note: `Payout hold lifted (${resolution}). Dispute ID: ${dispute.id}`,
          },
        });
        if (resolution === 'payout_rejected' && payout.status !== 'rejected' && payout.status !== 'settled') {
          await transitionPayout(tx, payout.id, 'rejected');
          await tx.payoutRequest.update({
            where: { id: payout.id },
            data: { resolved_by_id: actor.id, resolved_at: new Date() },
          });
        }
      } else if (dispute.subject_type === 'showing') {
        if (resolution === 'refunded_to_tenant') {
          await tx.transactionLedgerEntry.create({
            data: {
              transaction_id: dispute.showing_request?.listing_transaction_id || undefined,
              recipient_id: customerProfileOf(dispute),
              amount: frozenAmount!,
              entry_type: 'dispute_release',
              note: `Refund to tenant. Dispute ID: ${dispute.id}`,
            }
          });
        } else if (resolution === 'released_to_platform') {
          await tx.transactionLedgerEntry.create({
            data: {
              transaction_id: dispute.showing_request?.listing_transaction_id || undefined,
              recipient_id: actor.id,
              amount: frozenAmount!,
              entry_type: 'dispute_release',
              note: `Released to platform. Dispute ID: ${dispute.id}`,
            }
          });
        } else if (resolution === 'split' && splits) {
          if (splits.tenant && splits.tenant > 0) {
            await tx.transactionLedgerEntry.create({
              data: {
                transaction_id: dispute.showing_request?.listing_transaction_id || undefined,
                recipient_id: customerProfileOf(dispute),
                amount: splits.tenant,
                entry_type: 'dispute_release',
                note: `Split refund to tenant. Dispute ID: ${dispute.id}`,
              }
            });
          }
          if (splits.platform && splits.platform > 0) {
            await tx.transactionLedgerEntry.create({
              data: {
                transaction_id: dispute.showing_request?.listing_transaction_id || undefined,
                recipient_id: actor.id,
                amount: splits.platform,
                entry_type: 'dispute_release',
                note: `Split release to platform. Dispute ID: ${dispute.id}`,
              }
            });
          }
        }
      }
      // A deal dispute freezes nothing, so there is nothing to release: the note is the outcome.

      await tx.auditLog.create({
        data: {
          action: 'dispute_resolved',
          entity_type: 'dispute',
          entity_id: disputeId,
          actor_id: actor.id,
          note: `Resolved as ${resolution}. Note: ${note}`,
          new_value: { status: resolution, note, splits }
        }
      });
    });

    revalidatePath('/admin/disputes');
    revalidatePath(`/admin/disputes/${disputeId}`);
    return { data: { success: true }, error: null };
  } catch (e: unknown) {
    console.error('[resolveDispute]', e);
    const msg: string = maybeErrorMessage(e) ?? '';
    if (msg === 'Dispute not found') return err('NOT_FOUND', 'Dispute not found');
    if (msg === 'DISPUTE_ALREADY_RESOLVED') return { data: null, error: appError('CONFLICT', 'Dispute is already resolved') };
    if (msg.startsWith('Unauthorized')) return { data: null, error: appError('FORBIDDEN', msg) };
    if (msg.startsWith('SPLIT_MISMATCH') || msg.startsWith('SPLIT_INVALID') || msg.startsWith('VALIDATION:')) {
      return { data: null, error: appError('VALIDATION_ERROR', msg.replace(/^VALIDATION: /, '')) };
    }
    return err('INTERNAL', 'An unexpected error occurred');
  }
}
