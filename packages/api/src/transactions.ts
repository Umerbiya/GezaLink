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
import { validateAndConsumeAgreementCode, type AgreementCodeRejectReason } from './domain/deals';
import { domainAppError } from './domain/errors';
import { can } from './domain/permissions';
import { loadActor } from './domain/actor';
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
 * The designated closer closes the deal for an ACCEPTED OFFER (workflow Phase 2.8,
 * decision D10): the offer is explicit, the listing is derived from it, and the
 * agreement is the one captured against that offer.
 *
 * State machine:
 *   Listing.status = 'active' | 'under_offer' | 'reserved' → 'rented' | 'sold'
 *
 * Does NOT fulfill the requirement: finance verification does (finance.ts), in its
 * own transaction. A deal finance rejects must leave the customer's search live.
 *
 * Atomic — everything lives in a single $transaction.
 */
export async function closeListingDeal(input: {
  /** The accepted offer this deal closes. */
  offerId: string;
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
   * The Agreement Code serial from the physical signed paper (§9, D10). Required:
   * it must be the code BOUND to this offer's photographed agreement when the form
   * was photographed (`code_mismatch` otherwise). The closer need not be the
   * agreement's `filled_by_id`.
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

    // ── Load the offer and its listing (outside tx — read only) ──────────────
    const offer = await prisma.offer.findUnique({
      where: { id: input.offerId },
      select: {
        id: true, listing_id: true, status_v2: true, backup_queued_at: true, current_amount: true,
        tenant: { select: { id: true, phone_number: true } },
        customer: { select: { profile_id: true } },
      },
    });
    if (!offer) return err('NOT_FOUND', 'Offer not found');

    const listing = await prisma.listing.findUnique({
      where: { id: offer.listing_id },
      include: {
        sub_city: { include: { city: true } },
      },
    });
    if (!listing) return err('NOT_FOUND', 'Listing not found');
    const listingId = listing.id;

    // Authorize the closer FIRST (D10, D4): a caller who may not close learns
    // nothing about the offer's state. The closer is whoever currently holds
    // closure rights for this listing via the assignment cascade (Premium Broker →
    // SubCity Admin → City Admin fallback); super_admin may close for support; an
    // advisor never closes. The permission matrix's `deal.close` row decides.
    const matrixActor = await loadActor(actor.id);
    if (!matrixActor) return err('UNAUTHORIZED', 'Unauthorized');
    const closer = await resolveDealCloser(listingId);
    const designatedCloserId = closer.escalate ? null : closer.assignee.profileId;
    if (!can(matrixActor, 'deal.close', { designatedCloserId })) {
      const message = closer.escalate && actor.role !== 'super_admin'
        ? 'No eligible closer for this listing — escalate to Super Admin.'
        : 'You are not the assigned closer for this deal.';
      return { data: null, error: appError('FORBIDDEN', message) };
    }

    // The offer must be the accepted, non-backup one (§6: a Tier-2 reserve
    // suspends rivals, so a backup-queued offer is not what closes).
    if (offer.status_v2 !== 'accepted' || offer.backup_queued_at) {
      return { data: null, error: domainAppError('offer_not_accepted', 'This offer is not an accepted offer on its listing.') };
    }

    // §6 (Phase 6): a managed on-platform deal reaches close while the listing is
    // `under_offer` (Tier 1) or `reserved` (Tier 2 — the tenant signed the paper).
    // Terminal statuses (rented/sold/…) still reject, catching double submissions.
    const CLOSEABLE_STATUSES: ListingStatus[] = ['active', 'under_offer', 'reserved'];
    if (!CLOSEABLE_STATUSES.includes(listing.status)) {
      return {
        data: null,
        error: appError('CONFLICT', `This listing can't be closed (status '${listing.status}'). It may already be closed — double submissions are not allowed.`),
      };
    }

    // One deal per OFFER. A listing may have had earlier deals (relisted).
    const existingDeal = await prisma.listingTransaction.findUnique({
      where: { offer_id: offer.id },
      select: { id: true },
    });
    if (existingDeal) {
      return { data: null, error: appError('TRANSACTION_EXISTS', 'A transaction already exists for this offer (deal_exists)') };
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

    // The accepted offer this deal closes (§1, §8) is explicit now: its id and agreed
    // amount are snapshotted on the transaction (the amount is distinct from
    // closing_price and never overwritten).
    const linkedOffer = offer;

    // §10 tenant confirmation (Phase 5): mandatory only when a PREMIUM broker
    // closes (unmonitored, self-reporting the amount). A sub-city-admin-attended
    // close has a witness → not required. Non-broker / non-premium closes stay
    // `not_required` (the schema default).
    const isPremiumClose =
      actor.role === 'local_broker' &&
      (await prisma.localBrokerProfile.findUnique({ where: { id: actor.id }, select: { tier: true } }))?.tier === 'premium';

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
          listing_id: listingId,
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
          // §1/§8 — the accepted offer this deal closes + its agreed amount (distinct
          // from closing_price, never overwritten).
          offer_id: linkedOffer.id,
          accepted_offer_amount: linkedOffer.current_amount,
          // §10 — premium-broker close routes through mandatory tenant confirmation.
          ...(isPremiumClose ? { tenant_confirmation_status: 'pending' as const } : {}),
        },
      });

      // ── Agreement Code validation + consumption (§9, Phase 2) ────────────────
      // Must happen inside this transaction: the code lookup, consumption, and
      // this ListingTransaction's existence must commit or roll back together.
      const codeResult = await validateAndConsumeAgreementCode(tx, actor.id, offer.id, input.agreementCode);
      if (!codeResult.ok) throw new AgreementCodeRejectedError(codeResult.reason);
      await tx.agreement.update({
        where: { id: codeResult.agreementId },
        data: { transaction_id: transaction.id },
      });

      // Supporting documents → LegalDocument rows (best-fit doc_type per contract).
      if (input.documents?.length) {
        const docType = input.contractType === 'sale' ? 'title_deed' : 'lease_agreement';
        for (const key of input.documents) {
          await tx.legalDocument.create({
            data: {
              doc_type: docType,
              listing_id: listingId,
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
        where: { id: listingId },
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
            listing_id: listingId,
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
            listing_id: listingId,
            offer_id: linkedOffer.id,
            accepted_offer_amount: linkedOffer.current_amount.toFixed(2),
            agreement_id: codeResult.agreementId,
            agreement_code_bound_at_close: codeResult.boundAtClose,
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
      const phone = linkedOffer.tenant.phone_number ?? input.buyerPhone ?? null;
      // The offer's customer, by their registered profile.
      const tenantId = linkedOffer.customer?.profile_id ?? linkedOffer.tenant.id;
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
            deep_link: `/offers/${linkedOffer.id}`,
          });
        }
      } catch (e) {
        console.error('[closeListingDeal] tenant-confirmation notify failed:', e);
      }
    }

    revalidatePath('/admin/listings');
    revalidatePath(`/admin/listings/${listingId}`);
    revalidatePath('/admin/payouts');
    return ok({ transactionId: result.transactionId });
  } catch (e: any) {
    if (e instanceof AgreementCodeRejectedError) {
      return { data: null, error: domainAppError(e.reason, e.message) };
    }
    console.error('[closeListingDeal]', e);
    return err('INTERNAL', 'An unexpected error occurred while closing the deal');
  }
}

export interface AcceptedOfferRow {
  id: string;
  amount: string;
  customerName: string | null;
  /** A Tier-2 reserve suspended this offer; it is not what closes. */
  backup: boolean;
  /** Whether a photographed agreement is waiting on it. */
  agreementReady: boolean;
}

/**
 * The accepted offers on a listing — what the close page offers the closer to
 * choose from, since a deal closes one offer (Phase 2.8). Backup-queued offers are
 * listed but flagged; `closeListingDeal` refuses them. Stage 3.5 replaces the
 * page that calls this with the full picker.
 */
export async function getAcceptedOffersForListing(listingId: string): Promise<{ data: AcceptedOfferRow[] | null; error: ReturnType<typeof appError> | null }> {
  const { data: actor } = await getMyProfile();
  if (!actor) return err('UNAUTHORIZED', 'Unauthorized');
  if (!['subcity_admin', 'city_admin', 'local_broker', 'super_admin'].includes(actor.role)) {
    return err('FORBIDDEN', 'You are not permitted to close deals');
  }
  const offers = await prisma.offer.findMany({
    where: { listing_id: listingId, status_v2: 'accepted' },
    orderBy: { updated_at: 'desc' },
    select: {
      id: true, current_amount: true, backup_queued_at: true,
      customer: { select: { full_name: true } },
      agreements: { where: { status: 'photo_uploaded', transaction_id: null }, select: { id: true }, take: 1 },
    },
  });
  return ok(
    offers.map((o) => ({
      id: o.id,
      amount: o.current_amount.toString(),
      customerName: o.customer?.full_name ?? null,
      backup: o.backup_queued_at !== null,
      agreementReady: o.agreements.length > 0,
    })),
  );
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
