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
import { notifyInApp, dispatchNotification } from './notifications';
import { getCurrentSystemConfig } from './system-config-core';
import { validateAndConsumeAgreementCode, type AgreementCodeRejectReason } from './agreements';
import { AGREEMENT_CODE_REJECT_MESSAGES } from './agreements-core';
import { assertActiveAssignment } from './session-security';
import Decimal from 'decimal.js';

/** Thrown inside the close $transaction to abort + roll back on a bad Agreement Code. */
class AgreementCodeRejectedError extends Error {
  constructor(public reason: AgreementCodeRejectReason) {
    super(AGREEMENT_CODE_REJECT_MESSAGES[reason]);
  }
}

/**
 * Derived, read-only §8 variance signal: how far the closing price moved from
 * the accepted-offer amount, as a percentage (positive = closed above the offer).
 * Null when there's no accepted-offer figure to compare against. Purely
 * informational in Phase 1 — Phase 5 builds the supervisor-approval gate on top
 * of this; it gates nothing today.
 */
function computeVariancePct(
  acceptedOfferAmount: Prisma.Decimal | null,
  closingPrice: Prisma.Decimal,
): string | null {
  if (!acceptedOfferAmount) return null;
  const accepted = new Decimal(acceptedOfferAmount.toString());
  if (accepted.isZero()) return null;
  const closing = new Decimal(closingPrice.toString());
  return closing.minus(accepted).dividedBy(accepted).times(100).toDecimalPlaces(2).toString();
}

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
  /**
   * The Agreement Code serial from the physical signed paper (§9, Phase 2).
   * Required — closing without a valid, actor-allocated, unconsumed code
   * backing a photo_uploaded Agreement is rejected, not silently allowed.
   */
  agreementCode: string;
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

    const active = await assertActiveAssignment();
    if (active.error) return { data: null, error: active.error };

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
    if (!input.agreementCode?.trim()) return err('VALIDATION_ERROR', 'Agreement Code is required');

    // ── Load listing (outside tx — read only) ────────────────────────────────
    const listing = await prisma.listing.findUnique({
      where: { id: input.listingId },
      include: {
        listing_transaction: { select: { id: true } },
        sub_city: { include: { city: true } },
      },
    });

    if (!listing) return err('NOT_FOUND', 'Listing not found');

    // §6 (Phase 6): a managed on-platform deal reaches close while the listing is
    // `under_offer` (Tier 1 — an offer was accepted, showings in progress) or
    // `reserved` (Tier 2 — the tenant signed the paper). Both must be closeable;
    // the old `=== 'active'` guard is exactly what blocked closing an
    // on-platform-accepted offer through the portal (Phase 1's discovered blocker).
    // No reserved-specific check is needed: the agreement-code consumption below
    // (validateAndConsumeAgreementCode) ties the close to the actual signed
    // Agreement, and winner resolution excludes backup-queued rivals + uses the
    // exact lead↔offer link — so the reserve holder is what closes. Terminal
    // statuses (rented/sold/…) still reject, catching double submissions.
    const CLOSEABLE_STATUSES: ListingStatus[] = ['active', 'under_offer', 'reserved'];
    if (!CLOSEABLE_STATUSES.includes(listing.status)) {
      return {
        data: null,
        error: appError('CONFLICT', `This listing can't be closed (status '${listing.status}'). It may already be closed — double submissions are not allowed.`),
      };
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

    // ── Resolve the accepted Offer this deal closes (§1, §8) ─────────────────
    // Commission is deferred to verification, but the transaction must still
    // snapshot which Offer it closed and that offer's agreed amount.
    // §3 (Phase 6): when the close carries a Lead, resolution is EXACT — the
    // winning Offer is the accepted offer attached to that Lead (offers.lead_id,
    // set at acceptance / Path-A offer creation). This replaces the ambiguous
    // "exactly one accepted offer on the listing" heuristic, which a Tier-1
    // multi-accept listing could defeat.
    // Fallback (no leadId, or a lead that predates the bridge): the single
    // remaining non-backup accepted offer for the listing. Backup-queued offers
    // (§6 Phase 3) are excluded — a Tier-2 reserve suspends rivals, so the winner
    // is the one non-backup accepted offer. Per require-if-present, a close with
    // no unambiguous offer still succeeds but is audit-flagged
    // `closed_without_offer` rather than silently dropped. We NEVER fabricate an id.
    const leadLinkedOffer = input.leadId
      ? await prisma.offer.findFirst({
          where: { lead_id: input.leadId, status: 'accepted', backup_queued_at: null },
          orderBy: { updated_at: 'desc' },
          select: { id: true, current_amount: true, tenant: { select: { id: true, phone_number: true } } },
        })
      : null;
    const acceptedOffers = leadLinkedOffer
      ? [leadLinkedOffer]
      : await prisma.offer.findMany({
          where: { listing_id: input.listingId, status: 'accepted', backup_queued_at: null },
          select: { id: true, current_amount: true, tenant: { select: { id: true, phone_number: true } } },
        });
    const linkedOffer = acceptedOffers.length === 1 ? acceptedOffers[0] : null;

    // §10 tenant confirmation (Phase 5): mandatory only when a PREMIUM broker
    // closes (unmonitored, self-reporting the amount). A sub-city-admin-attended
    // close has a witness → not required. Non-broker / non-premium closes stay
    // `not_required` (the schema default).
    const isPremiumClose =
      actor.role === 'local_broker' &&
      (await prisma.localBrokerProfile.findUnique({ where: { id: actor.id }, select: { tier: true } }))?.tier === 'premium';
    const noOfferReason: string | null =
      acceptedOffers.length === 0 ? 'no_accepted_offer'
      : acceptedOffers.length > 1 ? 'ambiguous_accepted_offers'
      : null;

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
          // §1/§8 — link the accepted offer + snapshot its agreed amount (distinct
          // from closing_price, never overwritten). Null when no unambiguous
          // accepted offer resolved; the close is audit-flagged below.
          ...(linkedOffer
            ? { offer_id: linkedOffer.id, accepted_offer_amount: linkedOffer.current_amount }
            : {}),
          // §10 — premium-broker close routes through mandatory tenant confirmation.
          ...(isPremiumClose ? { tenant_confirmation_status: 'pending' as const } : {}),
        },
      });

      // ── Agreement Code validation + consumption (§9, Phase 2) ────────────────
      // Must happen inside this transaction: the code lookup, consumption, and
      // this ListingTransaction's existence must commit or roll back together.
      const codeResult = await validateAndConsumeAgreementCode(tx, actor.id, input.listingId, input.agreementCode);
      if (!codeResult.ok) throw new AgreementCodeRejectedError(codeResult.reason);
      await tx.agreement.update({
        where: { id: codeResult.agreementId },
        data: { transaction_id: transaction.id },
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

      // ── Commission is NOT materialized here (Phase 1, §9/§10) ────────────────
      // Ledger entries + PayoutRequest rows are deferred to financial
      // verification (verifyDeal, packages/api/src/finance.ts): they are created
      // only when DealVerificationStatus flips to `verified`. At close we merely
      // freeze the resolved rule + computed total_commission on the transaction
      // (above) as the immutable basis verifyDeal recomputes the split from. A
      // deal that is later `rejected` therefore never had any commission rows —
      // nothing to void. The broker performance-rating bump moves to verify too,
      // so an unverified/rejected close never inflates a broker's rating.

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
            offer_id: linkedOffer?.id ?? null,
            accepted_offer_amount: linkedOffer?.current_amount.toFixed(2) ?? null,
            // §1 invariant signal: true when no unambiguous accepted offer backed
            // this close (with the reason). Phase 8 will hard-require the offer.
            closed_without_offer: linkedOffer ? false : true,
            closed_without_offer_reason: noOfferReason,
            closing_price: closingPriceDec.toFixed(2),
            listing_source: listingSource,
            new_status: newStatus,
            commission_rule_id: rule.id,
            total_commission: split.total_commission.toFixed(2),
          } as Prisma.InputJsonValue,
          note: `Deal closed by ${actor.role}. Price: ETB ${closingPriceDec.toFixed(2)}`,
        },
      });

      // Commission-credit notification to the broker is deferred to verification
      // (finance.ts emits `commission_unpaid` when the payout rows are created).

      // 10 — Notify the City Finance team: a new deal awaits verification (Stage 9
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

    // §10 — best-effort tenant-confirmation prompt for a premium-broker close
    // (outside the close transaction: a provider hiccup must never roll back the
    // close). Reaches the tenant by SMS (offer tenant's number, or the buyer phone
    // captured on the form) and, when we know their profile, an in-app push. The
    // tenant confirms/reports mismatch via confirm_closing_amount; verifyDeal holds
    // commission until then.
    if (isPremiumClose) {
      const amount = closingPriceDec.toFixed(2);
      const vars = { listing_title: listing.title, amount };
      const phone = linkedOffer?.tenant.phone_number ?? input.buyerPhone ?? null;
      const tenantId = linkedOffer?.tenant.id ?? null;
      try {
        if (phone) {
          await dispatchNotification({
            template: 'tenant_confirm_amount', channel: 'sms', recipient: phone, vars,
            entity_type: 'listing_transaction', entity_id: result.transactionId,
          });
        }
        if (tenantId) {
          await dispatchNotification({
            template: 'tenant_confirm_amount', channel: 'in_app', recipient: tenantId, recipient_id: tenantId,
            vars, entity_type: 'listing_transaction', entity_id: result.transactionId,
            deep_link: `/offers/${linkedOffer?.id ?? ''}`,
          });
        }
      } catch (e) {
        console.error('[closeListingDeal] tenant-confirmation notify failed:', e);
      }
    }

    revalidatePath('/admin/listings');
    revalidatePath(`/admin/listings/${input.listingId}`);
    revalidatePath('/admin/payouts');
    if (input.leadId) {
      revalidatePath('/admin/leads');
      revalidatePath(`/admin/leads/${input.leadId}`);
      revalidatePath(`/admin/call-center/lead/${input.leadId}`);
    }
    return ok({ transactionId: result.transactionId });
  } catch (e: any) {
    if (e instanceof AgreementCodeRejectedError) {
      return { data: null, error: appError('VALIDATION_ERROR', e.message) };
    }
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
      accepted_offer_amount: t.accepted_offer_amount?.toString() ?? null,
      variance_pct: computeVariancePct(t.accepted_offer_amount, t.closing_price),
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
      accepted_offer_amount: tx.accepted_offer_amount?.toString() ?? null,
      variance_pct: computeVariancePct(tx.accepted_offer_amount, tx.closing_price),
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
