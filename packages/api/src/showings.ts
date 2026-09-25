'use server';
import { err, appError } from './errors';

import { prisma, Prisma } from '@Gezalink/database';
import { getMyProfile } from './profile';
import { getCurrentSystemConfig } from './system-config-core';
import { dispatchNotification, notifyInApp } from './notifications';
import { revalidatePath } from 'next/cache';
import { randomInt } from 'node:crypto';
import { assertActiveAssignment } from './session-security';

/** Mint a 6-digit numeric OTP for the showing handshake (§4.3), zero-padded. */
function _generateShowingCode(): string {
  return String(randomInt(0, 1_000_000)).padStart(6, '0');
}

const SHOWING_LIST_INCLUDE = {
  listing: { select: { title: true, price: true, sub_city: { select: { name: true } } } },
  client: { select: { full_name: true, phone_number: true } },
  assigned_subcity_admin: { select: { profile: { select: { full_name: true } } } },
} satisfies Prisma.ShowingRequestInclude;

type SerializedListing<T extends { price: Prisma.Decimal }> = Omit<T, 'price'> & { price: string };

export type ShowingListItem = Omit<
  Prisma.ShowingRequestGetPayload<{ include: typeof SHOWING_LIST_INCLUDE }>,
  'listing'
> & {
  listing: SerializedListing<Prisma.ShowingRequestGetPayload<{ include: typeof SHOWING_LIST_INCLUDE }>['listing']>;
};

/** Roles permitted to view the showings oversight screen (pr.web-portal §4.5–§4.9). */
const SHOWINGS_ROLES = ['subcity_admin', 'city_admin', 'super_admin', 'call_center_agent', 'advisor'] as const;

/**
 * Roles permitted to WRITE a showing (dispatch, confirm, OTP-verify, complete,
 * cancel, flag bypass) — deliberately narrower than SHOWINGS_ROLES.
 * docs/advisor/sep_25_implementationplan.md Phase 5, §2.7: an advisor who is
 * not physically present must never key the OTP or mark a showing complete —
 * "the spec gets this right... hold that line in the gate, not just the UI".
 * Same set SHOWINGS_ROLES held before advisor was added to it.
 */
const SHOWING_WRITE_ROLES = ['subcity_admin', 'city_admin', 'super_admin', 'call_center_agent'] as const;

/** Cities a call_center_agent is assigned to (mirrors contact-attempts.ts). Empty = sees nothing. */
async function callCenterCityIds(profileId: string): Promise<string[]> {
  const rows = await prisma.callCenterAssignment.findMany({ where: { profile_id: profileId }, select: { city_id: true } });
  return rows.map((r) => r.city_id);
}

export async function getShowings(filters?: { status?: string; subcityAdminId?: string }): Promise<{ data: ShowingListItem[] | null; error: ReturnType<typeof appError> | null }> {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    if (!SHOWINGS_ROLES.includes(actor.role as (typeof SHOWINGS_ROLES)[number])) {
      return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    }

    const where: Prisma.ShowingRequestWhereInput = {};

    if (actor.role === 'subcity_admin') {
      // SubCity admins only see showings assigned to them OR in their subcity
      const adminProfile = await prisma.subCityAdminProfile.findUnique({ where: { id: actor.id } });
      if (adminProfile) {
        where.OR = [
          { assigned_subcity_admin_id: actor.id },
          { sub_city_id: adminProfile.assigned_sub_city_id }, // denormalized (P0)
        ];
      }
    } else if (actor.role === 'city_admin') {
      // City admins see all showings in their city
      const actorProfile = await prisma.cityAdminProfile.findUnique({
        where: { id: actor.id },
        select: { assigned_city_id: true },
      });
      if (actorProfile) {
        // Denormalized city_id (P0) replaces the listing→sub_city join.
        where.city_id = actorProfile.assigned_city_id;
      }
      // If filtering by a specific subcity admin, add that filter
      if (filters?.subcityAdminId) {
        where.assigned_subcity_admin_id = filters.subcityAdminId;
      }
    } else if (actor.role === 'call_center_agent') {
      // Same per-agent city scoping as the ContactAttempt queue (§9) — an agent
      // with no assignments sees nothing rather than everything.
      const cityIds = await callCenterCityIds(actor.id);
      where.city_id = { in: cityIds };
    } else if (actor.role === 'super_admin') {
      // Super admins see everything, optional subcityAdminId filter
      if (filters?.subcityAdminId) {
        where.assigned_subcity_admin_id = filters.subcityAdminId;
      }
    } else if (actor.role === 'advisor') {
      // Read-only oversight of showings on the advisor's own cases (plan §2.7)
      // — never their own territory the way a rep's is; scoped through the lead.
      where.lead = { owning_advisor_id: actor.id };
    }

    if (filters?.status && filters.status !== '__all__') {
      where.status = filters.status as Prisma.ShowingRequestWhereInput['status'];
    }

    const showings = await prisma.showingRequest.findMany({
      where,
      include: SHOWING_LIST_INCLUDE,
      orderBy: { created_at: 'desc' },
    });

    const serialized: ShowingListItem[] = showings.map((s) => ({
      ...s,
      listing: {
        ...s.listing,
        price: s.listing.price.toString(),
      },
    }));

    return { data: serialized, error: null };
  } catch (e) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

const SHOWING_DETAIL_INCLUDE = {
  listing: {
    select: {
      title: true, price: true,
      sub_city: { select: { name: true, city: { select: { name: true } } } },
      owner: { select: { full_name: true, phone_number: true } },
    },
  },
  client: { select: { full_name: true, phone_number: true } },
  assigned_subcity_admin: { select: { profile: { select: { full_name: true } } } },
} satisfies Prisma.ShowingRequestInclude;

export type ShowingDetailItem = Omit<
  Prisma.ShowingRequestGetPayload<{ include: typeof SHOWING_DETAIL_INCLUDE }>,
  'listing'
> & {
  listing: SerializedListing<Prisma.ShowingRequestGetPayload<{ include: typeof SHOWING_DETAIL_INCLUDE }>['listing']>;
};

export async function getShowingDetail(showingId: string): Promise<{ data: ShowingDetailItem | null; error: ReturnType<typeof appError> | null }> {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    if (!SHOWINGS_ROLES.includes(actor.role as (typeof SHOWINGS_ROLES)[number])) {
      return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    }

    const showing = await prisma.showingRequest.findUnique({
      where: { id: showingId },
      include: SHOWING_DETAIL_INCLUDE,
    });

    if (!showing) return { data: null, error: appError('NOT_FOUND', 'Showing not found.') };

    // Scope checks — mirror getShowings so a role can't view a showing outside
    // its territory just by guessing an id.
    if (actor.role === 'subcity_admin') {
      const adminProfile = await prisma.subCityAdminProfile.findUnique({ where: { id: actor.id } });
      const inScope = showing.assigned_subcity_admin_id === actor.id || showing.sub_city_id === adminProfile?.assigned_sub_city_id;
      if (!inScope) return { data: null, error: appError('NOT_FOUND', 'Showing not found.') };
    } else if (actor.role === 'city_admin') {
      const actorProfile = await prisma.cityAdminProfile.findUnique({ where: { id: actor.id }, select: { assigned_city_id: true } });
      if (showing.city_id !== actorProfile?.assigned_city_id) return { data: null, error: appError('NOT_FOUND', 'Showing not found.') };
    } else if (actor.role === 'call_center_agent') {
      const cityIds = await callCenterCityIds(actor.id);
      if (!showing.city_id || !cityIds.includes(showing.city_id)) return { data: null, error: appError('NOT_FOUND', 'Showing not found.') };
    } else if (actor.role === 'advisor') {
      const lead = showing.lead_id
        ? await prisma.lead.findUnique({ where: { id: showing.lead_id }, select: { owning_advisor_id: true } })
        : null;
      if (!lead || lead.owning_advisor_id !== actor.id) return { data: null, error: appError('NOT_FOUND', 'Showing not found.') };
    }

    const serialized: ShowingDetailItem = {
      ...showing,
      listing: {
        ...showing.listing,
        price: showing.listing.price.toString(),
      },
    };

    return { data: serialized, error: null };
  } catch (e) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function dispatchShowing(showingId: string) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    if (!SHOWING_WRITE_ROLES.includes(actor.role as (typeof SHOWING_WRITE_ROLES)[number])) {
      return { data: null, error: appError('FORBIDDEN', 'Insufficient role') };
    }

    const active = await assertActiveAssignment();
    if (active.error) return { data: null, error: active.error };

    const showing = await prisma.showingRequest.findUnique({
      where: { id: showingId },
      include: {
        client: { select: { phone_number: true } },
        listing: { select: { title: true } },
      }
    });
    if (!showing) return { data: null, error: appError('NOT_FOUND', 'Showing not found') };

    if (showing.status !== 'requested') {
      return { data: null, error: appError('VALIDATION_ERROR', 'Only requested showings can be dispatched') };
    }

    if (showing.commission_claim_sent_at) {
      return { data: null, error: appError('VALIDATION_ERROR', 'Commission claim already sent') };
    }

    const assignedId = actor.role === 'subcity_admin' ? actor.id : showing.assigned_subcity_admin_id;

    // Mint the proof-of-showing OTP (§4.3): delivered to the client below and later read
    // back to the agent at the physical visit via verifyShowingCode.
    const code = _generateShowingCode();

    await prisma.$transaction(async (tx) => {
      await tx.showingRequest.update({
        where: { id: showingId },
        data: {
          status: 'dispatched',
          assigned_subcity_admin_id: assignedId,
          commission_claim_sent_at: new Date(),
          verification_code: code,
          code_generated_at: new Date(),
        }
      });

      await tx.auditLog.create({
        data: {
          action: 'status_change',
          entity_type: 'showing_request',
          entity_id: showingId,
          actor_id: actor.id,
          old_value: { status: showing.status } as any,
          // Never log the code itself — only that one was issued.
          new_value: { status: 'dispatched', verification_code_issued: true } as any,
        }
      });
    });

    // Deliver the code to the client over SMS (best-effort; NotificationLog + retry cron
    // owns delivery guarantees). Failure here must not roll back the dispatch. Skip
    // silently for phone-less clients (e.g. Google-registered) — the in-app notify below
    // still tells them to expect the code.
    if (showing.client.phone_number) {
      await dispatchNotification({
        channel: 'sms',
        template: 'showing_verification_code',
        recipient: showing.client.phone_number,
        recipient_id: showing.client_id,
        entity_type: 'showing_request',
        entity_id: showingId,
        vars: { listing_title: showing.listing.title, code },
      }).catch((e) => console.error('[dispatchShowing] code SMS failed', e));
    }

    // The tenant's "reply" in the mobile app: an agent is now handling the visit.
    // The OTP itself only travels over SMS — never persisted in the in-app feed.
    await notifyInApp({
      recipientId: showing.client_id,
      template: 'showing_dispatched',
      title: 'Your showing is being arranged',
      body: `An agent is coordinating your visit to "${showing.listing.title}". Check your SMS for the verification code.`,
      deepLink: '/applications',
      entityType: 'showing_request',
      entityId: showingId,
      payload: { listing_title: showing.listing.title },
    });

    revalidatePath('/admin/showings');
    revalidatePath(`/admin/showings/${showingId}`);
    return { data: { success: true }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

/**
 * Owner/agent-side confirmation (boolean). The client side is NOT confirmable here —
 * it goes through the OTP handshake in `verifyShowingCode` so client_confirmed always
 * carries proof the client physically showed up. A showing reaches `confirmed` only once
 * both this flag and the code-verified client flag are set.
 */
export async function confirmShowing(showingId: string, party: 'owner' = 'owner') {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    if (party !== 'owner') {
      return { data: null, error: appError('VALIDATION_ERROR', 'Client confirmation requires the showing verification code') };
    }
    if (!SHOWING_WRITE_ROLES.includes(actor.role as (typeof SHOWING_WRITE_ROLES)[number])) {
      return { data: null, error: appError('FORBIDDEN', 'Insufficient role') };
    }

    const active = await assertActiveAssignment();
    if (active.error) return { data: null, error: active.error };

    const showing = await prisma.showingRequest.findUnique({ where: { id: showingId } });
    if (!showing) return { data: null, error: appError('NOT_FOUND', 'Showing not found') };
    if (showing.status !== 'dispatched') return { data: null, error: appError('VALIDATION_ERROR', 'Showing must be dispatched to confirm') };

    const willBeConfirmed = showing.client_confirmed;

    await prisma.$transaction(async (tx) => {
      await tx.showingRequest.update({
        where: { id: showingId },
        data: {
          owner_confirmed: true,
          ...(willBeConfirmed ? { status: 'confirmed' } : {}),
        }
      });

      await tx.auditLog.create({
        data: {
          action: 'status_change',
          entity_type: 'showing_request',
          entity_id: showingId,
          actor_id: actor.id,
          old_value: { status: showing.status, owner_confirmed: showing.owner_confirmed } as any,
          new_value: { status: willBeConfirmed ? 'confirmed' : showing.status, owner_confirmed: true } as any,
        }
      });
    });

    revalidatePath('/admin/showings');
    revalidatePath(`/admin/showings/${showingId}`);
    return { data: { success: true }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

/**
 * OTP handshake (§4.3). The agent enters the 6-digit code the client received at dispatch.
 * A match is tamper-resistant proof the client physically attended, so it sets
 * client_confirmed=true and stamps code_verified_at. If the owner already confirmed, the
 * showing transitions to `confirmed` in the same atomic step.
 */
export async function verifyShowingCode(showingId: string, code: string) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    const entered = (code ?? '').trim();
    if (!/^\d{6}$/.test(entered)) {
      return { data: null, error: appError('VALIDATION_ERROR', 'Enter the 6-digit code from the client') };
    }
    if (!SHOWING_WRITE_ROLES.includes(actor.role as (typeof SHOWING_WRITE_ROLES)[number])) {
      return { data: null, error: appError('FORBIDDEN', 'Insufficient role') };
    }

    const active = await assertActiveAssignment();
    if (active.error) return { data: null, error: active.error };

    const showing = await prisma.showingRequest.findUnique({ where: { id: showingId } });
    if (!showing) return { data: null, error: appError('NOT_FOUND', 'Showing not found') };
    if (showing.status !== 'dispatched') {
      return { data: null, error: appError('VALIDATION_ERROR', 'Showing must be dispatched to verify') };
    }
    if (showing.client_confirmed) {
      // Idempotent: already verified.
      return { data: { success: true }, error: null };
    }
    if (!showing.verification_code) {
      return { data: null, error: appError('VALIDATION_ERROR', 'No verification code has been issued for this showing') };
    }
    if (entered !== showing.verification_code) {
      return { data: null, error: appError('VALIDATION_ERROR', 'Incorrect verification code') };
    }

    const willBeConfirmed = showing.owner_confirmed;

    await prisma.$transaction(async (tx) => {
      await tx.showingRequest.update({
        where: { id: showingId },
        data: {
          client_confirmed: true,
          code_verified_at: new Date(),
          last_client_interaction_at: new Date(),
          ...(willBeConfirmed ? { status: 'confirmed' } : {}),
        }
      });

      await tx.auditLog.create({
        data: {
          action: 'status_change',
          entity_type: 'showing_request',
          entity_id: showingId,
          actor_id: actor.id,
          old_value: { status: showing.status, client_confirmed: false } as any,
          new_value: { status: willBeConfirmed ? 'confirmed' : showing.status, client_confirmed: true, code_verified: true } as any,
        }
      });
    });

    revalidatePath('/admin/showings');
    revalidatePath(`/admin/showings/${showingId}`);
    return { data: { success: true }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function completeShowing(showingId: string) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    if (!SHOWING_WRITE_ROLES.includes(actor.role as (typeof SHOWING_WRITE_ROLES)[number])) {
      return { data: null, error: appError('FORBIDDEN', 'Insufficient role') };
    }

    const active = await assertActiveAssignment();
    if (active.error) return { data: null, error: active.error };

    const showing = await prisma.showingRequest.findUnique({ where: { id: showingId } });
    if (!showing) return { data: null, error: appError('NOT_FOUND', 'Showing not found') };
    if (showing.status !== 'confirmed') return { data: null, error: appError('VALIDATION_ERROR', 'Showing must be confirmed to complete') };

    await prisma.$transaction(async (tx) => {
      await tx.showingRequest.update({
        where: { id: showingId },
        data: { status: 'completed' }
      });

      await tx.auditLog.create({
        data: {
          action: 'status_change',
          entity_type: 'showing_request',
          entity_id: showingId,
          actor_id: actor.id,
          old_value: { status: showing.status } as any,
          new_value: { status: 'completed' } as any,
        }
      });
    });

    // §3 Path A (Phase 6): a showing that completes with NO offer on the lead has
    // no commission basis and no anti-leakage price on record. Prompt the tenant
    // (push + SMS) to submit one in-app. If they can't/don't, the call-center
    // agent creates it on their behalf (submitOfferOnBehalf). Best-effort and
    // post-commit — never blocks completion. Managed (high-value) flow only.
    await promptPostShowingOfferIfMissing(showingId, actor.id);

    revalidatePath('/admin/showings');
    revalidatePath(`/admin/showings/${showingId}`);
    return { data: { success: true }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

/**
 * §3 Path A mandatory-offer prompt. Called post-commit from completeShowing.
 * If the completed showing's lead has no live/accepted offer (and the tenant has
 * none on this listing), prompt the tenant to submit one. Managed (high-value)
 * listings only. File-local (not exported): 'use server' only exports actions.
 * Fully best-effort — swallows its own errors so it never breaks completion.
 */
async function promptPostShowingOfferIfMissing(showingId: string, actorId: string): Promise<void> {
  try {
    const showing = await prisma.showingRequest.findUnique({
      where: { id: showingId },
      select: {
        lead_id: true,
        client_id: true,
        client: { select: { phone_number: true } },
        listing: { select: { id: true, title: true, is_high_value: true } },
      },
    });
    if (!showing || !showing.lead_id || !showing.listing.is_high_value) return;

    // Already has a price on record? An offer attached to this lead, OR any live/
    // accepted offer this tenant holds on the listing. Either satisfies §3.
    const LIVE = ['awaiting_owner', 'awaiting_tenant', 'accepted', 'ghost'] as const;
    const existing = await prisma.offer.findFirst({
      where: {
        status: { in: [...LIVE] },
        OR: [
          { lead_id: showing.lead_id },
          { listing_id: showing.listing.id, tenant_id: showing.client_id },
        ],
      },
      select: { id: true },
    });
    if (existing) return;

    await notifyInApp({
      recipientId: showing.client_id,
      template: 'post_showing_offer_prompt',
      title: 'Send your offer',
      body: `How was the showing for "${showing.listing.title}"? If you're interested, send your offer in the app so we can proceed.`,
      deepLink: `/listing/${showing.listing.id}`,
      entityType: 'lead',
      entityId: showing.lead_id,
    });

    if (showing.client?.phone_number) {
      await dispatchNotification({
        template: 'post_showing_offer_prompt',
        channel: 'sms',
        recipient: showing.client.phone_number,
        vars: { listing_title: showing.listing.title },
        entity_type: 'lead',
        entity_id: showing.lead_id,
      });
    }

    await prisma.auditLog.create({
      data: {
        action: 'status_change',
        entity_type: 'lead',
        entity_id: showing.lead_id,
        actor_id: actorId,
        note: 'Post-showing offer prompt sent — showing completed with no offer on record (§3 Path A).',
      },
    });
  } catch (e) {
    console.error('[promptPostShowingOfferIfMissing]', e);
  }
}

export async function cancelShowing(showingId: string, note?: string) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    if (!SHOWING_WRITE_ROLES.includes(actor.role as (typeof SHOWING_WRITE_ROLES)[number])) {
      return { data: null, error: appError('FORBIDDEN', 'Insufficient role') };
    }

    const active = await assertActiveAssignment();
    if (active.error) return { data: null, error: active.error };

    const showing = await prisma.showingRequest.findUnique({ where: { id: showingId } });
    if (!showing) return { data: null, error: appError('NOT_FOUND', 'Showing not found') };

    await prisma.$transaction(async (tx) => {
      await tx.showingRequest.update({
        where: { id: showingId },
        data: { status: 'cancelled' }
      });

      await tx.auditLog.create({
        data: {
          action: 'status_change',
          entity_type: 'showing_request',
          entity_id: showingId,
          actor_id: actor.id,
          old_value: { status: showing.status } as any,
          new_value: { status: 'cancelled' } as any,
          note: note ? `Cancelled: ${note}` : 'Cancelled',
        }
      });
    });

    revalidatePath('/admin/showings');
    revalidatePath(`/admin/showings/${showingId}`);
    return { data: { success: true }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function flagBypass(showingId: string, note: string) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    if (!note?.trim()) return { data: null, error: appError('VALIDATION_ERROR', 'Bypass note is required') };
    if (!SHOWING_WRITE_ROLES.includes(actor.role as (typeof SHOWING_WRITE_ROLES)[number])) {
      return { data: null, error: appError('FORBIDDEN', 'Insufficient role') };
    }

    const active = await assertActiveAssignment();
    if (active.error) return { data: null, error: active.error };

    const showing = await prisma.showingRequest.findUnique({
      where: { id: showingId },
      include: { listing: true }
    });
    if (!showing) return { data: null, error: appError('NOT_FOUND', 'Showing not found') };

    const sysConfig = await getCurrentSystemConfig();
    const threshold = sysConfig?.anti_leakage_threshold_etb || 0;
    const platformCommissionRate = sysConfig ? new Prisma.Decimal(sysConfig.company_commission_percentage.toString()).dividedBy(100) : new Prisma.Decimal('0.20');

    await prisma.$transaction(async (tx) => {
      await tx.showingRequest.update({
        where: { id: showingId },
        data: {
          status: 'bypassed',
          is_suspicious_bypass: true,
          bypass_note: note,
        }
      });

      await tx.auditLog.create({
        data: {
          action: 'bypass_flagged',
          entity_type: 'showing_request',
          entity_id: showingId,
          actor_id: actor.id,
          note: `Bypass flagged: ${note}`,
        }
      });

      if (new Prisma.Decimal(showing.listing.price.toString()).greaterThanOrEqualTo(new Prisma.Decimal(threshold.toString()))) {
        const frozenAmount = new Prisma.Decimal(showing.listing.price.toString()).times(platformCommissionRate);
        const dispute = await tx.dispute.create({
          data: {
            showing_request_id: showingId,
            frozen_amount: frozenAmount,
            reason: `Automatic dispute created due to bypass flag. Note: ${note}`,
            status: 'pending'
          }
        });

        await tx.auditLog.create({
          data: {
            action: 'status_change',
            entity_type: 'dispute',
            entity_id: dispute.id,
            actor_id: actor.id,
            note: 'Dispute auto-created from bypass',
          }
        });

        await tx.transactionLedgerEntry.create({
          data: {
            transaction_id: showing.listing_transaction_id || undefined,
            recipient_id: showing.client_id,
            amount: frozenAmount,
            entry_type: 'dispute_hold',
            note: `Funds frozen for bypass dispute on showing ${showingId}`,
          }
        });
      }
    });

    revalidatePath('/admin/showings');
    revalidatePath(`/admin/showings/${showingId}`);
    return { data: { success: true }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function getCompletedShowings(listingId: string) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    const showings = await prisma.showingRequest.findMany({
      where: {
        listing_id: listingId,
        status: 'completed',
        listing_transaction_id: null,
      },
      include: {
        client: { select: { full_name: true } },
      },
      orderBy: { created_at: 'desc' }
    });

    return { data: showings, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ---------------------------------------------------------------------------
// Schedule a showing date (assigns a datetime to a showing request)
// ---------------------------------------------------------------------------
export async function scheduleShowing(showingId: string, scheduledAt: string) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    if (!['super_admin', 'city_admin', 'subcity_admin'].includes(actor.role)) {
      return { data: null, error: appError('FORBIDDEN', 'Insufficient role') };
    }

    const active = await assertActiveAssignment();
    if (active.error) return { data: null, error: active.error };

    const showing = await prisma.showingRequest.findUnique({ where: { id: showingId } });
    if (!showing) return { data: null, error: appError('NOT_FOUND', 'Showing not found') };

    const scheduledDate = new Date(scheduledAt);
    if (isNaN(scheduledDate.getTime())) {
      return { data: null, error: appError('VALIDATION_ERROR', 'Invalid date') };
    }

    await prisma.$transaction(async (tx) => {
      await tx.showingRequest.update({
        where: { id: showingId },
        data: { scheduled_at: scheduledDate },
      });
      await tx.auditLog.create({
        data: {
          action: 'listing_edit',
          entity_type: 'showing_request',
          entity_id: showingId,
          actor_id: actor.id,
          old_value: { scheduled_at: showing.scheduled_at } as any,
          new_value: { scheduled_at: scheduledDate } as any,
          note: `Showing scheduled for ${scheduledDate.toLocaleString()}`,
        },
      });
    });

    revalidatePath('/admin/showings');
    revalidatePath(`/admin/showings/${showingId}`);
    return { data: { success: true }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ---------------------------------------------------------------------------
// Assign a showing to a specific subcity admin (city_admin only)
// ---------------------------------------------------------------------------
export async function assignShowingToAdmin(showingId: string, subcityAdminId: string) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };
    if (!['super_admin', 'city_admin'].includes(actor.role)) {
      return { data: null, error: appError('FORBIDDEN', 'Only city_admin or super_admin can reassign showings') };
    }

    const active = await assertActiveAssignment();
    if (active.error) return { data: null, error: active.error };

    const showing = await prisma.showingRequest.findUnique({ where: { id: showingId } });
    if (!showing) return { data: null, error: appError('NOT_FOUND', 'Showing not found') };

    // Verify subcity admin belongs to the city admin's city if actor is city_admin
    if (actor.role === 'city_admin') {
      const actorProfile = await (prisma as any).cityAdminProfile.findUnique({ where: { id: actor.id } });
      const targetProfile = await prisma.subCityAdminProfile.findUnique({
        where: { id: subcityAdminId },
        include: { assigned_sub_city: true },
      });
      if (!actorProfile || !targetProfile || targetProfile.assigned_sub_city.city_id !== actorProfile.assigned_city_id) {
        return { data: null, error: appError('FORBIDDEN', 'That subcity admin is not in your city') };
      }
    }

    await prisma.$transaction(async (tx) => {
      await tx.showingRequest.update({
        where: { id: showingId },
        data: { assigned_subcity_admin_id: subcityAdminId },
      });
      await tx.auditLog.create({
        data: {
          action: 'admin_override',
          entity_type: 'showing_request',
          entity_id: showingId,
          actor_id: actor.id,
          old_value: { assigned_subcity_admin_id: showing.assigned_subcity_admin_id } as any,
          new_value: { assigned_subcity_admin_id: subcityAdminId } as any,
          note: 'Showing reassigned to subcity admin',
        },
      });
    });

    revalidatePath('/admin/showings');
    revalidatePath(`/admin/showings/${showingId}`);
    return { data: { success: true }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

// ---------------------------------------------------------------------------
// Get subcity admins for city admin's city (for assignment dropdown)
// ---------------------------------------------------------------------------
const SUBCITY_ADMIN_OPTION_SELECT = {
  id: true,
  is_active: true,
  assigned_sub_city: { select: { id: true, name: true, city: { select: { name: true } } } },
  profile: { select: { id: true, full_name: true, phone_number: true } },
} satisfies Prisma.SubCityAdminProfileSelect;

export type SubcityAdminOption = Prisma.SubCityAdminProfileGetPayload<{ select: typeof SUBCITY_ADMIN_OPTION_SELECT }>;

export async function getSubcityAdminsForCity(): Promise<{ data: SubcityAdminOption[] | null; error: ReturnType<typeof appError> | null }> {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    const where: Prisma.SubCityAdminProfileWhereInput = { is_active: true };

    if (actor.role === 'city_admin') {
      const actorProfile = await prisma.cityAdminProfile.findUnique({ where: { id: actor.id } });
      if (!actorProfile) return { data: [], error: null };
      where.assigned_sub_city = { city_id: actorProfile.assigned_city_id };
    } else if (actor.role !== 'super_admin') {
      return { data: null, error: appError('FORBIDDEN', 'Insufficient role') };
    }

    const admins = await prisma.subCityAdminProfile.findMany({
      where,
      select: SUBCITY_ADMIN_OPTION_SELECT,
      orderBy: { assigned_sub_city: { name: 'asc' } },
    });

    return { data: admins, error: null };
  } catch (e) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

