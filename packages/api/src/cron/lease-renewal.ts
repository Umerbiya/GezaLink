import prisma from '@kiraylink/database/client';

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
  errors: number;
  timestamp: string;
}

export async function processLeaseRenewalCron(): Promise<LeaseRenewalResult> {
  const now = new Date();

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
          // Join the closed transaction for this listing (listing_id is @unique
          // on ListingTransaction, so at most one row exists)
          listing_transaction: {
            select: {
              showingRequests: {
                // Take only the first showing to identify the tenant
                take: 1,
                select: { client_id: true },
              },
            },
          },
        },
      },
    },
  });

  if (dueLeases.length === 0) {
    return { processed: 0, notified: 0, errors: 0, timestamp: now.toISOString() };
  }

  let notified = 0;
  let errors = 0;

  for (const lease of dueLeases) {
    try {
      // Resolve the tenant profile ID via the transaction → showing chain
      const tenantProfileId =
        lease.listing.listing_transaction?.showingRequests?.[0]?.client_id ?? null;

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
              deep_link: `/listings/${lease.listing.id}`,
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
              deep_link: `/dashboard/leases`,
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

      notified++;
    } catch (err) {
      console.error(`[cron/lease-renewal] Error processing lease ${lease.id}:`, err);
      errors++;
    }
  }

  console.log(
    `[cron/lease-renewal] processed=${dueLeases.length} notified=${notified} errors=${errors}`,
  );

  return {
    processed: dueLeases.length,
    notified,
    errors,
    timestamp: now.toISOString(),
  };
}
