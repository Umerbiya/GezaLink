'use server';

/**
 * Commission & Invoice Lifecycle — Phase 1: Deal Submission
 *
 * Every function here wraps its DB mutations in a Prisma $transaction.
 * Every transition writes an AuditLog entry.
 * All ETB amounts use decimal.js — never native JS number arithmetic.
 */

import { err, ok, appError } from './errors';
import { prisma, Prisma } from '@Gezalink/database';
import { type ListingStatus, type ContractType } from '@Gezalink/database';
import { getMyProfile } from './profile';
import { revalidatePath } from 'next/cache';
import { computeCommissionFromRule } from './commission';
import { getEffectiveCommissionRule } from './commission-rules';
import { resolveDealCloser } from './assignment';
import { notifyInApp } from './notifications';
import { getCurrentSystemConfig } from './system-config-core';
import Decimal from 'decimal.js';

// ── Helpers ──────────────────────────────────────────────────────────────────

/**
 * Listing sources that have no broker payee.
 * When one of these sources closes a deal, we must NOT create a broker
 * PayoutRequest row, regardless of CommissionSetting.broker_share_percentage.
 */
const NO_BROKER_SOURCES = new Set([
  'owner_self_listed',
  'subcity_admin_sourced',
]);

// ── Phase 1 — Deal Submission ─────────────────────────────────────────────────

/**
 * SubCity Admin closes a deal for a listing.
 *
 * State machine:
 *   Listing.status = 'active' → 'rented' | 'sold'
 *   PayoutRequest.status (all) → 'pending'
 *
 * Atomic — everything lives in a single $transaction.
 */
export async function closeListingDeal(input: {
  listingId: string;
  /** Pass as a string from your form to avoid float precision loss. */
  closingPrice: string;
  closedAt?: Date;
  showingRequestId?: string;
  leaseStart?: Date;
  leaseEnd?: Date;
  // ── Field Deal-Closure form details (pr-subcity §5). All optional so the
  //    existing desktop close flow is unaffected. Persisted on the transaction. ──
  contractType?: 'rental' | 'sale';
  buyerName?: string;
  buyerPhone?: string;
  sellerName?: string;
  sellerPhone?: string;
  paymentChannel?: 'bank_transfer' | 'telebirr' | 'chapa' | 'cash' | 'wallet';
  /** The specific company bank/wallet account confirmed with the buyer/seller. */
  paymentAccountId?: string;
  paymentReference?: string;
  remarks?: string;
  /** Supporting-document storage keys (signed agreement / receipt). */
  documents?: string[];
  /**
   * The Lead this deal concludes (Stage 8 negotiation was manual/off-platform;
   * this is the moment it's recorded as won). Closing transitions the lead to
   * `converted`. Optional — a deal may be closed without ever having a Lead.
   */
  leadId?: string;
}) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return err('UNAUTHORIZED', 'Unauthorized');

    // Stage 9 — the closer is whoever currently holds closure rights for this
    // listing via the assignment cascade (Premium Broker → SubCity Admin → City
    // Admin fallback). super_admin may always close for support.
    if (!['subcity_admin', 'city_admin', 'local_broker', 'super_admin'].includes(actor.role)) {
      return err('FORBIDDEN', 'You are not permitted to close deals');
    }

    // ── Validate closing price ───────────────────────────────────────────────
    const closingPriceDec = new Decimal(input.closingPrice);
    if (closingPriceDec.lte(0)) {
      return err('VALIDATION_ERROR', 'Closing price must be greater than zero');
    }

    // ── Required Deal-Closure Form fields (Stage 9) — the rep records the
    //    factual details; all are mandatory except Remarks & documents. ────────
    if (!input.buyerName?.trim()) return err('VALIDATION_ERROR', 'Buyer / Tenant name is required');
    if (!input.buyerPhone?.trim()) return err('VALIDATION_ERROR', 'Buyer / Tenant phone is required');
    if (!input.sellerName?.trim()) return err('VALIDATION_ERROR', 'Seller / Owner name is required');
    if (!input.sellerPhone?.trim()) return err('VALIDATION_ERROR', 'Seller / Owner phone is required');
    if (!input.paymentChannel) return err('VALIDATION_ERROR', 'Payment method is required');
    if (!input.paymentReference?.trim()) return err('VALIDATION_ERROR', 'Payment transaction reference is required');

    // ── Load listing (outside tx — read only) ────────────────────────────────
    const listing = await prisma.listing.findUnique({
      where: { id: input.listingId },
      include: {
        listing_transaction: { select: { id: true } },
        local_broker: { select: { id: true, profile: { select: { phone_number: true, full_name: true } } } },
        sub_city: { include: { city: true } },
      },
    });

    if (!listing) return err('NOT_FOUND', 'Listing not found');

    if (listing.status !== 'active') {
      throw new Error(`Listing must be 'active' to close. Current status is '${listing.status}'. Double submissions are not allowed.`);
    }

    if (listing.listing_transaction) {
      return { data: null, error: appError('TRANSACTION_EXISTS', 'A transaction already exists for this listing') };
    }

    // Authorize the closer via the assignment cascade. super_admin bypasses.
    if (actor.role !== 'super_admin') {
      const closer = await resolveDealCloser(input.listingId);
      if (closer.escalate) {
        return { data: null, error: appError('FORBIDDEN', 'No eligible closer for this listing — escalate to Super Admin.') };
      }
      if (closer.assignee.profileId !== actor.id) {
        return { data: null, error: appError('FORBIDDEN', 'You are not the assigned closer for this deal.') };
      }
    }

    if (input.showingRequestId) {
      const showing = await prisma.showingRequest.findUnique({
        where: { id: input.showingRequestId },
        select: { status: true },
      });
      if (!showing) return err('NOT_FOUND', 'Showing request not found');
      if (showing.status !== 'completed') {
        return err('VALIDATION_ERROR', 'Attached showing request must be in completed status');
      }
    }

    if (input.leadId) {
      const lead = await prisma.lead.findUnique({ where: { id: input.leadId }, select: { listing_id: true } });
      if (!lead) return err('NOT_FOUND', 'Lead not found');
      if (lead.listing_id !== input.listingId) {
        return err('VALIDATION_ERROR', "The lead's listing doesn't match the listing being closed");
      }
    }

    // ── Resolve + freeze the versioned commission rule (P7) ─────────────────
    // Replaces the legacy source-based CommissionSetting. The rule effective at
    // close time is frozen on the transaction so later edits to rules never
    // retroactively change a closed deal's math.
    const listingSource = listing.listing_source;
    const closedAt = input.closedAt ?? new Date();
    const cityId = listing.sub_city.city_id;

    // Contract type drives the rule lookup; derive from the listing purpose when
    // the closure form didn't specify it.
    const contractType: ContractType =
      input.contractType ?? (listing.purpose === 'rent' ? 'rental' : 'sale');

    // ── Validate the selected company payment account (if any) ──────────────
    // Only bank_transfer/wallet map to a kind; skip the check for cash and for
    // legacy telebirr/chapa values (pre-dating this feature).
    if (input.paymentAccountId) {
      const expectedKind = input.paymentChannel === 'bank_transfer' ? 'bank' : input.paymentChannel === 'wallet' ? 'wallet' : null;
      const account = await prisma.companyPaymentAccount.findUnique({
        where: { id: input.paymentAccountId },
        select: { is_active: true, city_id: true, kind: true },
      });
      if (!account || !account.is_active || account.city_id !== cityId) {
        return err('VALIDATION_ERROR', 'Selected payment account is not valid for this listing.');
      }
      if (expectedKind && account.kind !== expectedKind) {
        return err('VALIDATION_ERROR', 'Selected payment account does not match the payment method.');
      }
    }

    const { data: rule, error: ruleError } = await getEffectiveCommissionRule(
      cityId,
      contractType,
      listingSource,
      closedAt,
    );
    if (ruleError || !rule) {
      return {
        data: null,
        error: appError('NOT_FOUND', `No effective commission rule for ${contractType} / ${listingSource}`),
      };
    }

    // Compute the split from the frozen rule (total% of price → total commission,
    // then split by fractions summing to 1.0000). Validate BEFORE the tx.
    let split: ReturnType<typeof computeCommissionFromRule>;
    try {
      split = computeCommissionFromRule(closingPriceDec, rule);
    } catch {
      return {
        data: null,
        error: appError('COMMISSION_SPLIT_INVALID', 'Commission split fractions do not sum to 1.0000'),
      };
    }

    const brokerPctLabel = new Decimal(rule.broker_pct).times(100).toFixed(2);
    const subcityPctLabel = new Decimal(rule.subcity_pct).times(100).toFixed(2);
    const cityPctLabel = new Decimal(rule.city_pct).times(100).toFixed(2);
    const companyPctLabel = new Decimal(rule.company_pct).times(100).toFixed(2);

    // ── Resolve payee profile IDs by the listing's geography (outside tx) ─────
    // Commission shares are role-based and tied to the LISTING (its broker /
    // sub-city / city), not to whoever executed the close. This keeps the split
    // correct when a Premium Broker or City-Admin fallback closes the deal.
    const subCityAdminProfile =
      (await prisma.subCityAdminProfile.findFirst({
        where: { assigned_sub_city_id: listing.sub_city_id, assignment_status: 'active' },
        orderBy: { created_at: 'asc' },
        select: { id: true },
      })) ??
      (await prisma.subCityAdminProfile.findFirst({
        where: { assigned_sub_city_id: listing.sub_city_id },
        orderBy: { created_at: 'asc' },
        select: { id: true },
      }));

    const cityAdminProfile =
      (await prisma.cityAdminProfile.findFirst({
        where: { assigned_city_id: cityId, assignment_status: 'active' },
        orderBy: { created_at: 'asc' },
        select: { id: true },
      })) ??
      (await prisma.cityAdminProfile.findFirst({
        where: { assigned_city_id: cityId },
        orderBy: { created_at: 'asc' },
        select: { id: true },
      }));

    const superAdmin = await prisma.profile.findFirst({
      where: { role: 'super_admin' },
      select: { id: true, phone_number: true },
    });

    // City Finance team to notify that a deal awaits verification (Stage 9 → 10).
    const financeTeam = await prisma.cityFinanceProfile.findMany({
      where: { assigned_city_id: cityId, assignment_status: 'active' },
      select: { id: true },
    });

    const newStatus: ListingStatus = listing.purpose === 'rent' ? 'rented' : 'sold';

    // FOMO close-out window (§5.5): a closed listing stays public until this
    // expiry, then fomo-closeout flips it non-public. Driven by the runtime
    // SystemConfiguration knob (default 5 days) rather than a hard-coded value,
    // so ops can tune it without a deploy.
    const config = await getCurrentSystemConfig();
    const fomoDays = config.fomo_duration_days ?? 5;
    const expiresAt = new Date();
    expiresAt.setDate(expiresAt.getDate() + fomoDays);

    // ── Atomic transaction ───────────────────────────────────────────────────
    const result = await prisma.$transaction(async (tx) => {
      // 1 — Create ListingTransaction (snapshot listing_source at close time)
      const transaction = await tx.listingTransaction.create({
        data: {
          listing_id: input.listingId,
          closing_price: closingPriceDec.toFixed(2),
          closed_at: closedAt,
          executed_by_id: actor.id,
          listing_source: listingSource,   // immutable copy — per spec
          // Freeze the resolved commission rule + computed total (read-only).
          commission_rule_id: rule.id,
          total_commission: split.total_commission.toFixed(2),
          // Field Deal-Closure details (verification_status defaults to
          // pending_financial_verification).
          contract_type: contractType,
          ...(input.buyerName ? { buyer_name: input.buyerName } : {}),
          ...(input.buyerPhone ? { buyer_phone: input.buyerPhone } : {}),
          ...(input.sellerName ? { seller_name: input.sellerName } : {}),
          ...(input.sellerPhone ? { seller_phone: input.sellerPhone } : {}),
          ...(input.paymentChannel ? { payment_channel: input.paymentChannel } : {}),
          ...(input.paymentAccountId ? { payment_account_id: input.paymentAccountId } : {}),
          ...(input.paymentReference ? { payment_reference: input.paymentReference } : {}),
          ...(input.remarks ? { remarks: input.remarks } : {}),
          ...(input.leadId ? { lead_id: input.leadId } : {}),
        },
      });

      // Stage 8 negotiation was manual/off-platform — closing the deal is the
      // moment the lead is actually won.
      if (input.leadId) {
        await tx.lead.update({ where: { id: input.leadId }, data: { status: 'converted' } });
      }

      // Supporting documents → LegalDocument rows (best-fit doc_type per contract).
      if (input.documents?.length) {
        const docType = input.contractType === 'sale' ? 'title_deed' : 'lease_agreement';
        for (const key of input.documents) {
          await tx.legalDocument.create({
            data: {
              doc_type: docType,
              listing_id: input.listingId,
              storage_url: key,
              uploaded_by_id: actor.id,
            },
          });
        }
      }

      const hasBroker =
        !NO_BROKER_SOURCES.has(listingSource) &&
        !!listing.local_broker_id &&
        split.amounts.broker.greaterThan(0);

      // 2 — Broker: ledger entry + PayoutRequest (only if applicable)
      if (hasBroker) {
        await tx.transactionLedgerEntry.create({
          data: {
            transaction_id: transaction.id,
            recipient_id: listing.local_broker_id!,
            amount: split.amounts.broker.toFixed(2),
            entry_type: 'commission_credit',
            note: `Broker share (${brokerPctLabel}% of ETB ${split.total_commission.toFixed(2)} total commission)`,
          },
        });

        await tx.payoutRequest.create({
          data: {
            transaction_id: transaction.id,
            payee_id: listing.local_broker_id!,
            amount: split.amounts.broker.toFixed(2),
            payout_type: 'broker',
            status: 'pending',
          },
        });

        // Update Broker Performance Rating (capped at 5.00)
        const brokerProfile = await tx.localBrokerProfile.findUnique({
          where: { id: listing.local_broker_id! },
          select: { performance_rating: true },
        });
        if (brokerProfile) {
          const currentRating = parseFloat(brokerProfile.performance_rating.toString());
          const newRating = Math.min(5.00, currentRating + 0.1);
          await tx.localBrokerProfile.update({
            where: { id: listing.local_broker_id! },
            data: { performance_rating: new Prisma.Decimal(newRating.toFixed(2)) },
          });
        }
      }

      // 3 — SubCity Admin: ledger entry + PayoutRequest (payee = the listing's
      //     sub-city admin, resolved by geography — not necessarily the executor)
      if (split.amounts.subcity_admin.greaterThan(0) && subCityAdminProfile) {
        await tx.transactionLedgerEntry.create({
          data: {
            transaction_id: transaction.id,
            recipient_id: subCityAdminProfile.id,
            amount: split.amounts.subcity_admin.toFixed(2),
            entry_type: 'commission_credit',
            note: `SubCity Admin share (${subcityPctLabel}% of ETB ${split.total_commission.toFixed(2)} total commission)`,
          },
        });

        await tx.payoutRequest.create({
          data: {
            transaction_id: transaction.id,
            payee_id: subCityAdminProfile.id,
            amount: split.amounts.subcity_admin.toFixed(2),
            payout_type: 'subcity_admin',
            status: 'pending',
          },
        });
      }

      // 4 — City Admin: ledger entry + PayoutRequest
      if (split.amounts.city_admin.greaterThan(0) && cityAdminProfile) {
        await tx.transactionLedgerEntry.create({
          data: {
            transaction_id: transaction.id,
            recipient_id: cityAdminProfile.id,
            amount: split.amounts.city_admin.toFixed(2),
            entry_type: 'commission_credit',
            note: `City Admin share (${cityPctLabel}% of ETB ${split.total_commission.toFixed(2)} total commission)`,
          },
        });

        await tx.payoutRequest.create({
          data: {
            transaction_id: transaction.id,
            payee_id: cityAdminProfile.id,
            amount: split.amounts.city_admin.toFixed(2),
            payout_type: 'city_admin',
            status: 'pending',
          },
        });
      }

      // 5 — Company: ledger entry + PayoutRequest
      if (split.amounts.company.greaterThan(0) && superAdmin) {
        await tx.transactionLedgerEntry.create({
          data: {
            transaction_id: transaction.id,
            recipient_id: superAdmin.id,
            amount: split.amounts.company.toFixed(2),
            entry_type: 'commission_credit',
            note: `Company share (${companyPctLabel}% of ETB ${split.total_commission.toFixed(2)} total commission)`,
          },
        });

        await tx.payoutRequest.create({
          data: {
            transaction_id: transaction.id,
            payee_id: superAdmin.id,
            amount: split.amounts.company.toFixed(2),
            payout_type: 'company',
            status: 'pending',
          },
        });
      }

      // 6 — Transition Listing status (rented | sold per spec §1.7)
      await tx.listing.update({
        where: { id: input.listingId },
        data: {
          status: newStatus,
          is_public: true,
          expires_at: expiresAt,
        },
      });

      // 7 — Link showing request if provided
      if (input.showingRequestId) {
        await tx.showingRequest.update({
          where: { id: input.showingRequestId },
          data: { listing_transaction_id: transaction.id },
        });
      }

      // 8 — Create LeaseContract for rental deals
      if (listing.purpose === 'rent' && input.leaseStart && input.leaseEnd) {
        const renewalDueAt = new Date(
          input.leaseEnd.getTime() - 60 * 24 * 60 * 60 * 1000,
        );
        await tx.leaseContract.create({
          data: {
            listing_id: input.listingId,
            closing_subcity_admin_id: actor.id,
            lease_start: input.leaseStart,
            lease_end: input.leaseEnd,
            renewal_due_at: renewalDueAt,
          },
        });
      }

      // 9 — AuditLog (mandatory per spec §5)
      await tx.auditLog.create({
        data: {
          action: 'listing_closeout_committed',
          entity_type: 'listing_transaction',
          entity_id: transaction.id,
          actor_id: actor.id,
          new_value: {
            listing_id: input.listingId,
            lead_id: input.leadId ?? null,
            closing_price: closingPriceDec.toFixed(2),
            listing_source: listingSource,
            new_status: newStatus,
            has_broker: hasBroker,
            commission_rule_id: rule.id,
            total_commission: split.total_commission.toFixed(2),
          } as Prisma.InputJsonValue,
          note: `Deal closed by ${actor.role}. Price: ETB ${closingPriceDec.toFixed(2)}`,
        },
      });

      // 10 — Notify broker (queued, non-blocking)
      if (hasBroker && listing.local_broker?.profile?.phone_number) {
        await tx.notificationLog.create({
          data: {
            recipient: listing.local_broker.profile.phone_number,
            channel: 'in_app',
            template: 'commission_credit',
            status: 'queued',
            entity_type: 'listing_transaction',
            entity_id: transaction.id,
            payload: {
              amount: split.amounts.broker.toFixed(2),
              listing_id: input.listingId,
              transaction_id: transaction.id,
            } as Prisma.InputJsonValue,
          },
        });
      }

      // 11 — Notify the City Finance team: a new deal awaits verification (Stage 9
      //      → 10). In-app only (finance staff are portal/web users).
      for (const fin of financeTeam) {
        await notifyInApp(
          {
            recipientId: fin.id,
            template: 'deal_pending_verification',
            title: 'Deal awaiting financial verification',
            body: `A deal closed for ETB ${closingPriceDec.toFixed(2)} is pending your verification.`,
            deepLink: '/dashboard/finance/verifications',
            entityType: 'listing_transaction',
            entityId: transaction.id,
            push: false,
          },
          tx,
        );
      }

      return { transactionId: transaction.id };
    });

    revalidatePath('/dashboard/listings');
    revalidatePath(`/dashboard/listings/${input.listingId}`);
    revalidatePath('/dashboard/payouts');
    if (input.leadId) {
      revalidatePath('/dashboard/leads');
      revalidatePath(`/dashboard/leads/${input.leadId}`);
      revalidatePath(`/dashboard/call-center/lead/${input.leadId}`);
    }
    return ok({ transactionId: result.transactionId });
  } catch (e: any) {
    console.error('[closeListingDeal]', e);
    return err('INTERNAL', 'An unexpected error occurred while closing the deal');
  }
}

// ── Read: Transactions ────────────────────────────────────────────────────────

export async function getTransactions(filters?: { listingId?: string; sub_city_id?: string }) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return err('UNAUTHORIZED', 'Unauthorized');

    let whereClause: Prisma.ListingTransactionWhereInput = {};

    if (filters?.listingId) {
      whereClause.listing_id = filters.listingId;
    }

    if (actor.role === 'city_admin') {
      // Denormalized city_id (P0) replaces the sub-city fan-out join.
      const cityAdmin = await prisma.cityAdminProfile.findUnique({ where: { id: actor.id } });
      whereClause = { ...whereClause, city_id: cityAdmin?.assigned_city_id ?? { in: [] as string[] } };
    } else if (actor.role === 'city_finance') {
      // City Finance sees all transactions in their assigned city (§5.5).
      const cityFinance = await prisma.cityFinanceProfile.findUnique({ where: { id: actor.id } });
      whereClause = { ...whereClause, city_id: cityFinance?.assigned_city_id ?? { in: [] as string[] } };
    } else if (actor.role === 'subcity_admin') {
      const subCityAdmin = await prisma.subCityAdminProfile.findUnique({ where: { id: actor.id } });
      if (subCityAdmin) {
        whereClause = { ...whereClause, sub_city_id: subCityAdmin.assigned_sub_city_id };
      }
    } else if (actor.role !== 'super_admin') {
      // Brokers / owners / call_center_agents see their own listing transactions only
      whereClause = {
        ...whereClause,
        OR: [
          { listing: { owner_id: actor.id } },
          { listing: { local_broker_id: actor.id } },
          { executed_by_id: actor.id },
        ],
      };
    }

    // Optional sub-city narrowing for admins who can see across sub-cities.
    // SubCity Admins are already hard-scoped above, so the filter is a no-op for them.
    if (filters?.sub_city_id && ['super_admin', 'city_admin', 'city_finance'].includes(actor.role)) {
      whereClause.sub_city_id = filters.sub_city_id;
    }

    const transactions = await prisma.listingTransaction.findMany({
      where: whereClause,
      include: {
        listing: {
          select: {
            id: true,
            title: true,
            property_type: true,
            purpose: true,
            status: true,
            sub_city: { select: { name: true } },
            local_broker: { select: { profile: { select: { full_name: true } } } },
            owner: { select: { full_name: true } },
          },
        },
        executed_by: { select: { full_name: true, role: true } },
        payout_requests: {
          select: {
            id: true,
            payout_type: true,
            status: true,
            amount: true,
            payee: { select: { full_name: true, role: true } }
          },
        },
        payments: {
          select: { id: true, status: true, amount: true, confirmed_at: true },
        },
      },
      orderBy: { closed_at: 'desc' },
      take: 200,
    });

    const serialized = transactions.map((t) => ({
      ...t,
      closing_price: t.closing_price.toString(),
      total_commission: t.total_commission?.toString() ?? null,
      payout_requests: t.payout_requests.map((p) => ({
        ...p,
        amount: p.amount.toString(),
      })),
      payments: t.payments.map((p) => ({
        ...p,
        amount: p.amount.toString(),
      })),
    }));

    return ok(serialized);
  } catch (e: any) {
    console.error('[getTransactions]', e);
    return err('INTERNAL', 'Failed to fetch transactions');
  }
}

export async function getTransaction(transactionId: string) {
  try {
    const { data: actor } = await getMyProfile();
    if (!actor) return err('UNAUTHORIZED', 'Unauthorized');

    const tx = await prisma.listingTransaction.findUnique({
      where: { id: transactionId },
      include: {
        listing: {
          select: {
            title: true,
            property_type: true,
            purpose: true,
            status: true,
            sub_city: { select: { name: true, city: { select: { name: true } } } },
            owner: { select: { full_name: true } },
            local_broker: { select: { profile: { select: { full_name: true } } } },
          },
        },
        executed_by: { select: { full_name: true, role: true } },
        payout_requests: {
          include: { payee: { select: { full_name: true, role: true } } },
          orderBy: { created_at: 'asc' },
        },
        ledger_entries: {
          include: { recipient: { select: { full_name: true, role: true } } },
          orderBy: { created_at: 'asc' },
        },
        payments: { orderBy: { created_at: 'desc' } },
        // Stage 10 — issued at verification; the rep can print it from the
        // transaction's pages once City Finance verifies the deal.
        invoice: {
          select: {
            invoice_number: true,
            status: true,
            issued_at: true,
            issued_by: { select: { full_name: true } },
          },
        },
      },
    });

    if (!tx) return err('NOT_FOUND', 'Transaction not found');

    const serialized = {
      ...tx,
      closing_price: tx.closing_price.toString(),
      total_commission: tx.total_commission?.toString() ?? null,
      payout_requests: tx.payout_requests.map((p) => ({
        ...p,
        amount: p.amount.toString(),
      })),
      ledger_entries: tx.ledger_entries.map((e) => ({
        ...e,
        amount: e.amount.toString(),
      })),
      payments: tx.payments.map((p) => ({
        ...p,
        amount: p.amount.toString(),
      })),
    };

    return ok(serialized);
  } catch (e: any) {
    console.error('[getTransaction]', e);
    return err('INTERNAL', 'Failed to fetch transaction');
  }
}
