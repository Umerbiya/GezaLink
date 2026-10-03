import type { Prisma, PrismaClient } from '@Gezalink/database';

/**
 * §3 Lister Verification Task (Phase 6) — shared creation helper. Kept in a
 * non-'use server' `-core` module (like system-config-core) so both a cron
 * (offer-expiry.ts, the ghost_ladder trigger) and a server action
 * (availability.ts, the availability_check trigger) can call it, and so it can
 * enlist in an existing transaction.
 *
 * Idempotent per listing: at most ONE open chase per listing at a time — a second
 * trigger while one is already open returns the existing task rather than piling
 * up duplicate work in the queue.
 */

/** The lister-chase window (mirrors the §4 ghost terminal-exit horizon). */
export const LISTER_VERIFICATION_SLA_DAYS = 5;

type Client = PrismaClient | Prisma.TransactionClient;

export interface CreateListerVerificationInput {
  listingId: string;
  trigger: 'ghost_ladder' | 'availability_check';
  offerId?: string | null;
  leadId?: string | null;
  /** The requirement this chase serves (workflow rewrite, Phase 2.5). Replaces `leadId`. */
  requirementId?: string | null;
}

export async function createListerVerificationTask(
  client: Client,
  input: CreateListerVerificationInput,
): Promise<{ id: string; created: boolean }> {
  // One open chase per listing — de-dupe across both triggers.
  const existing = await client.listerVerificationTask.findFirst({
    where: { listing_id: input.listingId, status: 'open' },
    select: { id: true },
  });
  if (existing) return { id: existing.id, created: false };

  const slaDueAt = new Date(Date.now() + LISTER_VERIFICATION_SLA_DAYS * 24 * 60 * 60 * 1000);
  const task = await client.listerVerificationTask.create({
    data: {
      listing_id: input.listingId,
      trigger: input.trigger,
      offer_id: input.offerId ?? null,
      lead_id: input.leadId ?? null,
      requirement_id: input.requirementId ?? null,
      sla_due_at: slaDueAt,
    },
    select: { id: true },
  });
  return { id: task.id, created: true };
}
