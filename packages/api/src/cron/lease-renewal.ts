import prisma from '@Gezalink/database/client';
import { sendExpoPush } from '../push';

// ============================================================================
// LEASE RENEWAL REMINDER CRON SERVICE
// ============================================================================
//
// From 02_schema.md §6:
//   Trigger: LeaseContract.renewal_due_at <= NOW() AND renewal_status = 'upcoming'
//   Action:  Notify tenant + SubCity Admin, set renewal_status = 'notified'
//
// TENANT RESOLUTION PATH (verified against schema.prisma):
//   LeaseContract.listing_id
//     → ListingTransaction (listing_id is @unique — one transaction per listing)
//       → ShowingRequest[] (the showing(s) linked to this transaction)
//         → ShowingRequest.client_id  ← this is the tenant's Profile.id
//
// We take the FIRST showing request linked to the transaction as the canonical
// tenant reference. If no ShowingRequest exists (e.g. owner-direct deal), no
// tenant notification is sent — only the SubCity Admin is notified.
//
// SUBCITY ADMIN:
//   LeaseContract.closing_subcity_admin_id — direct FK to SubCityAdminProfile.id,
//   which is itself a Profile.id (one-to-one). We notify this profile directly.
//
// Advisory lock ID: 2003
// Schedule: daily at 03:00 UTC  ("0 3 * * *")

export interface LeaseRenewalResult {
  processed: number;
  notified: number;
  lapsed: number;
  errors: number;
  timestamp: string;
}

export async function processLeaseRenewalCron(): Promise<LeaseRenewalResult> {
  const now = new Date();

  // ── Step 0: lapse expired, un-renewed leases (§2.7.1) ─────────────────────
  // Completes the upcoming → notified → renewed/lapsed lifecycle: a lease whose
  // term has ended without a renewal (still 'upcoming' or 'notified') becomes
  // 'lapsed'. Runs BEFORE the notify pass so an already-expired lease isn't sent
  // a pointless renewal reminder in the same run (the notify query keys on
  // 'upcoming', which this step has already moved to 'lapsed').
  const lapsedBatch = await prisma.leaseContract.updateMany({
    where: {
      lease_end: { lt: now },
      renewal_status: { notIn: ['renewed', 'lapsed'] },
    },
    data: { renewal_status: 'lapsed' },
  });

  // Fetch due leases and eagerly join the data needed for tenant resolution
  const dueLeases = await prisma.leaseContract.findMany({
    where: {
      renewal_due_at: { lte: now },
      renewal_status: 'upcoming',
    },
    select: {
      id: true,
      closing_subcity_admin_id: true,
      listing: {
        select: {
          id: true,
          title: true,
          // Join the listing's latest closed transaction (a relisted listing can
          // have several since Phase 2.8)
          listing_transaction: {
            orderBy: { closed_at: 'desc' },
            take: 1,
            select: {
              showingRequests: {
                // Take only the first showing to identify the tenant
                take: 1,
                select: { customer: { select: { profile_id: true } } },
              },
            },
          },
        },
      },
    },
  });

  if (dueLeases.length === 0) {
    return { processed: 0, notified: 0, lapsed: lapsedBatch.count, errors: 0, timestamp: now.toISOString() };
  }

  let notified = 0;
  let errors = 0;

  for (const lease of dueLeases) {
    try {
      // Resolve the tenant profile ID via the transaction → showing chain
      const tenantProfileId =
        lease.listing.listing_transaction[0]?.showingRequests?.[0]?.customer?.profile_id ?? null;

      await prisma.$transaction(async (tx) => {
        // Stamp the lease as notified FIRST — if notification inserts fail the
        // whole tx rolls back and the next cron run retries this lease.
        await tx.leaseContract.update({
          where: { id: lease.id },
          data: {
            renewal_status: 'notified',
            renewal_notified_at: now,
          },
        });

        // ── Notify the tenant (if resolvable) ──────────────────────────────
        if (tenantProfileId) {
          await tx.inAppNotification.create({
            data: {
              recipient_id: tenantProfileId,
              template_id: 'lease_renewal_reminder',
              title: 'Lease Renewal Reminder',
              body: `Your lease for "${lease.listing.title}" is due for renewal. Please contact your agent to proceed.`,
              deep_link: `/listing/${lease.listing.id}`,
              is_read: false,
              payload: {
                type: 'lease_renewal_reminder',
                lease_id: lease.id,
                listing_id: lease.listing.id,
              },
            },
          });
        }

        // ── Notify the SubCity Admin ────────────────────────────────────────
        if (lease.closing_subcity_admin_id) {
          await tx.inAppNotification.create({
            data: {
              recipient_id: lease.closing_subcity_admin_id,
              template_id: 'lease_renewal_reminder',
              title: 'Lease Renewal Due',
              body: `A lease for "${lease.listing.title}" is now due for renewal. Follow up with the tenant.`,
              deep_link: '/admin/lease-contracts',
              is_read: false,
              payload: {
                type: 'lease_renewal_reminder',
                lease_id: lease.id,
                listing_id: lease.listing.id,
                tenant_profile_id: tenantProfileId,
              },
            },
          });
        }
      });

      // Mirror the in-app rows to Expo push (best-effort, post-commit). The
      // tenant is the mobile audience; the SubCity Admin may also run the app.
      if (tenantProfileId) {
        await sendExpoPush([tenantProfileId], {
          title: 'Lease Renewal Reminder',
          body: `Your lease for "${lease.listing.title}" is due for renewal.`,
          data: { deepLink: `/listing/${lease.listing.id}`, template: 'lease_renewal_reminder' },
        });
      }

      notified++;
    } catch (err) {
      console.error(`[cron/lease-renewal] Error processing lease ${lease.id}:`, err);
      errors++;
    }
  }

  console.log(
    `[cron/lease-renewal] processed=${dueLeases.length} notified=${notified} lapsed=${lapsedBatch.count} errors=${errors}`,
  );

  return {
    processed: dueLeases.length,
    notified,
    lapsed: lapsedBatch.count,
    errors,
    timestamp: now.toISOString(),
  };
}
