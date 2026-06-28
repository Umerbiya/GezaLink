'use server';

import { prisma } from '@kiraylink/database';
import { getServerSession } from '../auth';
import { logger } from '../logger';

// ============================================================================
// HISTORICAL ADOPTION SYNC  (§2.6.5)
// ============================================================================
//
// Called once, immediately after a guest tenant authenticates for the first
// time (on the OTP verify page, just before redirecting back).
//
// Scans ShowingRequest rows for any whose linked Lead has a matching
// prospect_contact (phone) and populates ShowingRequest.client_id with the
// newly authenticated Profile.id, retroactively claiming platform credit for
// all past interactions.
//
// Also backfills Lead.authenticated_prospect_id for any matching guest leads
// (leads where it is currently NULL and the phone matches) so those leads
// now surface in the tenant's authenticated dashboard.
//
// Idempotent: rows that already have client_id / authenticated_prospect_id set
// are skipped via the WHERE filter.
//
// Failure is non-fatal — the user is redirected regardless. Errors are
// logged to Sentry via the logger so they surface in monitoring.
// ============================================================================

export interface AdoptionSyncResult {
  showingRequestsLinked: number;
  leadsLinked: number;
}

export async function runHistoricalAdoptionSync(): Promise<AdoptionSyncResult> {
  const { data: { user }, error: sessionError } = await getServerSession();

  if (sessionError || !user) {
    return { showingRequestsLinked: 0, leadsLinked: 0 };
  }

  const profile = await prisma.profile.findUnique({
    where: { id: user.id },
    select: { id: true, phone_number: true },
  });

  if (!profile?.phone_number) {
    return { showingRequestsLinked: 0, leadsLinked: 0 };
  }

  try {
    // ── 1. Backfill Lead.authenticated_prospect_id ────────────────────────
    // Matches on prospect_contact (phone) for leads that have no authenticated
    // prospect linked yet.
    const leadUpdate = await prisma.lead.updateMany({
      where: {
        prospect_contact: profile.phone_number,
        authenticated_prospect_id: null,
      },
      data: {
        authenticated_prospect_id: profile.id,
      },
    });

    // ── 2. Backfill ShowingRequest.client_id ─────────────────────────────
    // ShowingRequest.client_id is non-nullable in the schema — always set at
    // creation. For showings originating from a guest lead, the client_id was
    // populated with a placeholder (the SubCity Admin ID) at creation time.
    // We now replace it with the real tenant's Profile.id on rows whose
    // lead_id points to a matching guest lead and client_id != profile.id.
    //
    // Path: ShowingRequest.lead_id → Lead.prospect_contact = phone
    const matchingLeads = await prisma.lead.findMany({
      where: {
        prospect_contact: profile.phone_number,
      },
      select: { id: true },
    });

    let showingRequestsLinked = 0;

    if (matchingLeads.length > 0) {
      const leadIds = matchingLeads.map((l) => l.id);

      const showingUpdate = await prisma.showingRequest.updateMany({
        where: {
          lead_id: { in: leadIds },
          // Only update rows not already pointing to this profile
          client_id: { not: profile.id },
        },
        data: {
          client_id: profile.id,
        },
      });

      showingRequestsLinked = showingUpdate.count;
    }

    logger.info({
      action: 'historicalAdoptionSync',
      profile_id: profile.id,
      leads_linked: leadUpdate.count,
      showing_requests_linked: showingRequestsLinked,
    });

    return {
      showingRequestsLinked,
      leadsLinked: leadUpdate.count,
    };
  } catch (err: any) {
    // Non-fatal — log but do not throw so the caller can still redirect
    logger.error({
      action: 'historicalAdoptionSync',
      error_type: err.name,
      stack_truncated: err.stack?.slice(0, 500),
    });
    return { showingRequestsLinked: 0, leadsLinked: 0 };
  }
}
