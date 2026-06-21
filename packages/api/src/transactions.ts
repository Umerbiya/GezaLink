'use server';
import { err, appError } from './errors';

import { prisma, Prisma } from '@kiraylink/database';
import { getMyProfile } from './profile';
import { revalidatePath } from 'next/cache';
import { computeCommissionSplit } from './commission';

export async function closeListingDeal(input: {
  listingId: string;
  closingPrice: number;
  closedAt: Date;
  showingRequestId?: string;
  leaseStart?: Date;
  leaseEnd?: Date;
}) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    const listing = await prisma.listing.findUnique({
      where: { id: input.listingId },
      include: {
        listing_transaction: true,
        local_broker: true,
      }
    });

    if (!listing) return { data: null, error: appError('NOT_FOUND', 'Listing not found.') };

    if (listing.status !== 'active') {
      return { data: null, error: appError('VALIDATION_ERROR', 'Only active listings can be closed.') };
    }

    if (listing.listing_transaction) {
      return { data: null, error: appError('CONFLICT', 'Listing transaction already exists.') };
    }

    if (input.showingRequestId) {
      const showing = await prisma.showingRequest.findUnique({ where: { id: input.showingRequestId } });
      if (!showing) return { data: null, error: appError('NOT_FOUND', 'Showing request not found.') };
      if (showing.status !== 'completed') return { data: null, error: appError('VALIDATION_ERROR', 'Attached showing request must be completed.') };
    }

    const commissionSetting = await prisma.commissionSetting.findUnique({
      where: { listing_source: listing.listing_source }
    });

    if (!commissionSetting) {
      return { data: null, error: appError('NOT_FOUND', 'Commission setting not found for listing source.') };
    }

    const sysConfig = await prisma.systemConfiguration.findUnique({ where: { id: 'GLOBAL_SETTINGS' } });
    const platformCommissionRate = sysConfig ? new Prisma.Decimal(sysConfig.company_commission_percentage.toString()).dividedBy(100) : new Prisma.Decimal('0.20');
    
    let commissionCalc;
    try {
      commissionCalc = computeCommissionSplit(input.closingPrice, commissionSetting, platformCommissionRate);
    } catch (err: any) {
      return { data: null, error: appError('COMMISSION_SPLIT_INVALID', 'Invalid commission split') };
    }

    const { amounts } = commissionCalc;

    // Find profiles for all actors to log ledger entries
    const superAdmin = await prisma.profile.findFirst({ where: { role: 'super_admin' } });
    // Assuming SubCity admin's supervisor city admin can be derived, or we get city admin of the subcity
    const subcity = await prisma.subCity.findUnique({ 
      where: { id: listing.sub_city_id },
      include: { city: true } 
    });
    
    // Attempt to find City Admin for this city
    const cityAdminProfile = subcity ? await prisma.cityAdminProfile.findFirst({ where: { assigned_city_id: subcity.city_id } }) : null;

    await prisma.$transaction(async (tx) => {
      // 4. Create ListingTransaction
      const transaction = await tx.listingTransaction.create({
        data: {
          listing_id: input.listingId,
          closing_price: input.closingPrice,
          closed_at: input.closedAt,
          executed_by_id: actor.id,
          listing_source: listing.listing_source,
        }
      });

      // 5. Create TransactionLedgerEntry & 6. Auto-create PayoutRequest
      if (amounts.broker.greaterThan(0) && listing.local_broker_id) {
        await tx.transactionLedgerEntry.create({
          data: {
            transaction_id: transaction.id,
            recipient_id: listing.local_broker_id,
            amount: amounts.broker,
            entry_type: 'commission_credit',
            note: 'Broker commission split'
          }
        });

        await tx.payoutRequest.create({
          data: {
            payee_id: listing.local_broker_id,
            transaction_id: transaction.id,
            amount: amounts.broker,
            status: 'pending',
            payout_type: 'broker',
          }
        });
      }

      if (amounts.subcity_admin.greaterThan(0)) {
        await tx.transactionLedgerEntry.create({
          data: {
            transaction_id: transaction.id,
            recipient_id: actor.id, // The executor gets the subcity share
            amount: amounts.subcity_admin,
            entry_type: 'commission_credit',
            note: 'SubCity Admin commission split'
          }
        });

        await tx.payoutRequest.create({
          data: {
            payee_id: actor.id,
            transaction_id: transaction.id,
            amount: amounts.subcity_admin,
            status: 'pending',
            payout_type: 'subcity_admin',
          }
        });
      }

      if (amounts.city_admin.greaterThan(0) && cityAdminProfile) {
        await tx.transactionLedgerEntry.create({
          data: {
            transaction_id: transaction.id,
            recipient_id: cityAdminProfile.id,
            amount: amounts.city_admin,
            entry_type: 'commission_credit',
            note: 'City Admin commission split'
          }
        });
      }

      if (amounts.company.greaterThan(0) && superAdmin) {
        await tx.transactionLedgerEntry.create({
          data: {
            transaction_id: transaction.id,
            recipient_id: superAdmin.id,
            amount: amounts.company,
            entry_type: 'commission_credit',
            note: 'Company commission split'
          }
        });
      }

      // 7. Update listing
      await tx.listing.update({
        where: { id: input.listingId },
        data: {
          status: 'closed',
          is_public: false,
        }
      });

      // 8. Update showing_request
      if (input.showingRequestId) {
        await tx.showingRequest.update({
          where: { id: input.showingRequestId },
          data: {
            listing_transaction_id: transaction.id,
          }
        });
      }

      // 9. If purpose=rent: create LeaseContract
      if (listing.purpose === 'rent' && input.leaseStart && input.leaseEnd) {
        // Renewal is 60 days before lease end
        const renewalDueAt = new Date(input.leaseEnd.getTime() - 60 * 24 * 60 * 60 * 1000);
        await tx.leaseContract.create({
          data: {
            listing_id: input.listingId,
            closing_subcity_admin_id: actor.id,
            lease_start: input.leaseStart,
            lease_end: input.leaseEnd,
            renewal_due_at: renewalDueAt,
          }
        });
      }

      // 10. Write AuditLog
      await tx.auditLog.create({
        data: {
          action: 'listing_closeout_committed',
          entity_type: 'listing',
          entity_id: input.listingId,
          actor_id: actor.id,
          new_value: { closing_price: input.closingPrice } as any,
        }
      });

      // Post-Close Broker Rating
      if (listing.local_broker_id && listing.local_broker) {
        const oldRating = new Prisma.Decimal(listing.local_broker.performance_rating.toString());
        let newRating = oldRating.times(0.8).plus(new Prisma.Decimal(5.0).times(0.2));
        if (newRating.greaterThan(5.0)) newRating = new Prisma.Decimal(5.0);
        
        await tx.localBrokerProfile.update({
          where: { id: listing.local_broker_id },
          data: {
            performance_rating: newRating
          }
        });

        await tx.auditLog.create({
          data: {
            action: 'admin_override',
            entity_type: 'local_broker_profile',
            entity_id: listing.local_broker_id,
            note: 'Automated deal close rating bump (20% weight of 5.0)'
          }
        });
      }

      // 11. Write NotificationLog
      if (amounts.broker.greaterThan(0) && listing.local_broker_id) {
        // Find broker profile to get phone
        const brokerProfile = await tx.profile.findUnique({ where: { id: listing.local_broker_id } });
        if (brokerProfile) {
          await tx.notificationLog.create({
            data: {
              recipient: brokerProfile.phone_number,
              channel: 'in_app',
              template: 'payout_approved',
              status: 'queued',
              payload: { transactionId: transaction.id, amount: amounts.broker } as any
            }
          });
        }
      }

      const adminProfile = await tx.profile.findUnique({ where: { id: actor.id } });
      if (amounts.subcity_admin.greaterThan(0) && adminProfile) {
        await tx.notificationLog.create({
          data: {
            recipient: adminProfile.phone_number,
            channel: 'in_app',
            template: 'payout_approved',
            status: 'queued',
            payload: { transactionId: transaction.id, amount: amounts.subcity_admin } as any
          }
        });
      }
    });

    revalidatePath('/dashboard/listings');
    revalidatePath(`/dashboard/listings/${input.listingId}`);
    return { data: { success: true }, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}

export async function getTransactions() {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return { data: null, error: appError('UNAUTHORIZED', 'Unauthorized') };

    // Super admin sees all, others might see based on their roles
    // For now, if you are a city_admin, see transactions in your city
    // if subcity_admin, see in your subcity
    let whereClause: Prisma.ListingTransactionWhereInput = {};

    if (actor.role === 'city_admin') {
      const cityAdmin = await prisma.cityAdminProfile.findUnique({ where: { id: actor.id } });
      if (cityAdmin) {
        const subcities = await prisma.subCity.findMany({ where: { city_id: cityAdmin.assigned_city_id } });
        const subcityIds = subcities.map(sc => sc.id);
        whereClause = {
          listing: { sub_city_id: { in: subcityIds } }
        };
      }
    } else if (actor.role === 'subcity_admin') {
      const subCityAdmin = await prisma.subCityAdminProfile.findUnique({ where: { id: actor.id } });
      if (subCityAdmin) {
        whereClause = {
          listing: { sub_city_id: subCityAdmin.assigned_sub_city_id }
        };
      }
    } else if (actor.role === 'super_admin') {
      whereClause = {};
    } else {
      // Local broker or tenant might only see their own listing transactions
      whereClause = {
        OR: [
          { listing: { owner_id: actor.id } },
          { listing: { local_broker_id: actor.id } },
          { executed_by_id: actor.id }
        ]
      };
    }

    const transactions = await prisma.listingTransaction.findMany({
      where: whereClause,
      include: {
        listing: {
          select: {
            title: true,
            property_type: true,
            purpose: true,
            local_broker: { select: { profile: { select: { full_name: true } } } },
            owner: { select: { full_name: true } }
          }
        },
        executed_by: {
          select: {
            full_name: true,
            role: true
          }
        }
      },
      orderBy: { closed_at: 'desc' },
      take: 200 // reasonable limit for now
    });

    const serialized = transactions.map(t => ({
      ...t,
      closing_price: t.closing_price.toString(),
    }));

    return { data: serialized, error: null };
  } catch (e: any) {
    console.error('[Error getTransactions]', e);
    return err('INTERNAL', 'Failed to fetch transactions');
  }
}

