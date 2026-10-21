'use server';

/**
 * Deals: closing (a thin wrapper over SQL) and the transaction read models.
 *
 * The close itself is `close_broker_deal_v2`, the one implementation shared with
 * partner-app (docs/oct_19/implementation_plan.md P1.3, migration
 * 20261019120000_deal_close_single_sql). It authorizes the designated closer (or
 * super_admin support), validates, consumes the agreement code, freezes the
 * commission basis, moves the listing to rented/sold, links the showing, creates
 * the lease and notifies finance, all in one transaction. This file never
 * re-implements any of that.
 *
 * All ETB amounts use decimal.js, never native JS number arithmetic.
 */

import { err, ok } from './errors';
import { prisma, Prisma } from '@Gezalink/database';
import { getMyProfile } from './profile';
import { revalidatePath } from 'next/cache';
import { dispatchNotification } from './notify-core';
import { domainAppError } from './domain/errors';
import { callRpc } from './rpc';
import { DEAL_CLOSE_MESSAGES } from './deal-close-messages';
import { assertActiveAssignment } from './session-security';
import Decimal from 'decimal.js';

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

/** A plain calendar date from the form becomes an ISO string SQL can cast. */
const iso = (d?: Date) => (d ? d.toISOString() : undefined);

/**
 * The designated closer closes the deal for an ACCEPTED OFFER (D10). Everything
 * is decided by `close_broker_deal_v2`; this only shapes the payload, maps the
 * raised code to portal copy, and sends the tenant-confirmation SMS afterwards.
 *
 * Does NOT fulfill the requirement: finance verification does (finance.ts).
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
  /** The Agreement Code serial from the physical signed paper; must equal the bound code. */
  agreementCode: string;
}) {
  try {
    const active = await assertActiveAssignment();
    if (active.error) return { data: null, error: active.error };

    const payload = {
      closing_price: input.closingPrice?.trim(),
      closed_at: iso(input.closedAt),
      contract_type: input.contractType,
      buyer_name: input.buyerName,
      buyer_phone: input.buyerPhone,
      seller_name: input.sellerName,
      seller_phone: input.sellerPhone,
      payment_channel: input.paymentChannel,
      payment_account_id: input.paymentAccountId,
      payment_reference: input.paymentReference,
      remarks: input.remarks,
      agreement_code: input.agreementCode,
      showing_request_id: input.showingRequestId,
      lease_start: iso(input.leaseStart),
      lease_end: iso(input.leaseEnd),
      documents: input.documents ?? [],
    };

    const { data, error } = await callRpc<{ transaction_id: string; tenant_confirmation_required: boolean }>(
      'close_broker_deal_v2',
      [
        { value: input.offerId, cast: 'uuid' },
        { value: JSON.stringify(payload), cast: 'jsonb' },
      ],
    );
    if (error || !data) {
      const code = error?.message ?? 'unknown';
      if (!DEAL_CLOSE_MESSAGES[code] && code !== 'unauthenticated') {
        console.error('[closeListingDeal] close_broker_deal_v2 failed:', error);
        return err('INTERNAL', 'An unexpected error occurred while closing the deal');
      }
      return { data: null, error: domainAppError(code, DEAL_CLOSE_MESSAGES[code] ?? code) };
    }

    // §10: a premium-broker close also prompts the tenant by SMS. Outside the close
    // transaction on purpose: a provider hiccup must never roll back the close.
    if (data.tenant_confirmation_required) {
      await sendTenantConfirmationSms(data.transaction_id, input.buyerPhone);
    }

    revalidatePath('/admin/listings');
    revalidatePath('/admin/payouts');
    revalidatePath('/admin/finance/verifications');
    return ok({ transactionId: data.transaction_id });
  } catch (e) {
    console.error('[closeListingDeal]', e);
    return err('INTERNAL', 'An unexpected error occurred while closing the deal');
  }
}

/**
 * The closer fixes a deal finance sent back and resubmits it (P3.1). All of it is
 * `resubmit_broker_deal`: authorization (designated closer, whoever closed it, or a
 * super_admin for support), validation, the price/commission recompute, the tenant
 * re-confirmation and the audit row. Every field is optional; absent keeps the current value.
 */
export async function resubmitDeal(input: {
  dealId: string;
  /** Decimal string, as for the close. */
  closingPrice?: string;
  paymentChannel?: 'bank_transfer' | 'telebirr' | 'chapa' | 'cash' | 'wallet';
  paymentAccountId?: string;
  paymentReference?: string;
  buyerName?: string;
  buyerPhone?: string;
  sellerName?: string;
  sellerPhone?: string;
  remarks?: string;
  documents?: string[];
  leaseStart?: Date;
  leaseEnd?: Date;
}) {
  try {
    const active = await assertActiveAssignment();
    if (active.error) return { data: null, error: active.error };

    const payload = {
      closing_price: input.closingPrice?.trim(),
      payment_channel: input.paymentChannel,
      payment_account_id: input.paymentAccountId,
      payment_reference: input.paymentReference,
      buyer_name: input.buyerName,
      buyer_phone: input.buyerPhone,
      seller_name: input.sellerName,
      seller_phone: input.sellerPhone,
      remarks: input.remarks,
      documents: input.documents ?? [],
      lease_start: iso(input.leaseStart),
      lease_end: iso(input.leaseEnd),
    };

    const { data, error } = await callRpc<{ transaction_id: string; tenant_confirmation_required: boolean }>(
      'resubmit_broker_deal',
      [
        { value: input.dealId, cast: 'uuid' },
        { value: JSON.stringify(payload), cast: 'jsonb' },
      ],
    );
    if (error || !data) {
      const code = error?.message ?? 'unknown';
      if (!DEAL_CLOSE_MESSAGES[code] && code !== 'unauthenticated') {
        console.error('[resubmitDeal] resubmit_broker_deal failed:', error);
        return err('INTERNAL', 'An unexpected error occurred while resubmitting the deal');
      }
      return { data: null, error: domainAppError(code, DEAL_CLOSE_MESSAGES[code] ?? code) };
    }

    if (data.tenant_confirmation_required) await sendTenantConfirmationSms(data.transaction_id, input.buyerPhone);

    revalidatePath('/admin/finance/verifications');
    revalidatePath('/admin/transactions');
    return ok({ transactionId: data.transaction_id });
  } catch (e) {
    console.error('[resubmitDeal]', e);
    return err('INTERNAL', 'An unexpected error occurred while resubmitting the deal');
  }
}

/**
 * Formally end a deal finance sent back (P3.1): the closer, the City Admin of the listing's
 * city or a super_admin, with a mandatory reason. `abandon_deal` reverses the close in one
 * transaction: offer fell_through, listing reopened, backup offers moved up, code voided.
 */
export async function abandonDeal(dealId: string, reason: string) {
  try {
    const active = await assertActiveAssignment();
    if (active.error) return { data: null, error: active.error };
    if (!reason?.trim()) return err('VALIDATION_ERROR', 'A reason is required.');

    const { data, error } = await callRpc<{ transaction_id: string; listing_reopened: boolean }>('abandon_deal', [
      { value: dealId, cast: 'uuid' },
      { value: reason.trim(), cast: 'text' },
    ]);
    if (error || !data) {
      const code = error?.message ?? 'unknown';
      if (!DEAL_CLOSE_MESSAGES[code] && code !== 'unauthenticated') {
        console.error('[abandonDeal] abandon_deal failed:', error);
        return err('INTERNAL', 'An unexpected error occurred while abandoning the deal');
      }
      return { data: null, error: domainAppError(code, DEAL_CLOSE_MESSAGES[code] ?? code) };
    }

    revalidatePath('/admin/listings');
    revalidatePath('/admin/finance/verifications');
    revalidatePath('/admin/transactions');
    return ok({ transactionId: data.transaction_id, listingReopened: data.listing_reopened });
  } catch (e) {
    console.error('[abandonDeal]', e);
    return err('INTERNAL', 'An unexpected error occurred while abandoning the deal');
  }
}

/** Best effort: the in-app prompt was written by the SQL close; this adds the SMS. */
async function sendTenantConfirmationSms(transactionId: string, fallbackPhone?: string) {
  try {
    const t = await prisma.listingTransaction.findUnique({
      where: { id: transactionId },
      select: {
        closing_price: true,
        listing: { select: { title: true } },
        offer: { select: { customer: { select: { profile: { select: { phone_number: true } } } } } },
      },
    });
    const phone = t?.offer?.customer.profile?.phone_number ?? fallbackPhone ?? null;
    if (!t || !phone) return;
    await dispatchNotification({
      template: 'tenant_confirm_amount',
      channel: 'sms',
      recipient: phone,
      vars: { listing_title: t.listing.title, amount: new Decimal(t.closing_price.toString()).toFixed(2) },
      entity_type: 'listing_transaction',
      entity_id: transactionId,
    });
  } catch (e) {
    console.error('[closeListingDeal] tenant-confirmation SMS failed:', e);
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
      // Brokers / owners / intake_agents see their own listing transactions only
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
  } catch (e: unknown) {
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
  } catch (e: unknown) {
    console.error('[getTransaction]', e);
    return err('INTERNAL', 'Failed to fetch transaction');
  }
}
