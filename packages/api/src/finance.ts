'use server';

import { prisma, type Prisma, type PaymentChannel } from '@Gezalink/database';
import { revalidatePath } from 'next/cache';
import Decimal from 'decimal.js';

import { appError, ok, err, type ServerActionResult } from './errors';
import { getMyProfile } from './profile';
import { resolveStorageHref } from './storage';
import { requireRecentReauth } from './session-security';
import { notifyInApp } from './notifications';
import { computeCommissionFromRule } from './commission';
import { integrityHoldReason } from './deal-integrity';
import { getSystemSettings } from './system-settings';
import { fulfillRequirementForDeal } from './domain/deals';
import { domainAppError } from './domain/errors';
import { extractPgMessage } from './rpc-error';
import { blockedWriteError } from './write-guard';
import { authorizeRole } from './domain/authorize';
import { validateInput } from './validate-input';
import {
  requestAdjustmentSchema,
  approveVarianceExceptionSchema,
  submitCommissionPaymentSchema,
  confirmCommissionPaidSchema,
} from '@Gezalink/core-sdk/validators';
import { mustTransition, rejectOpenPayouts, transitionAgreement, transitionDeal, transitionPayout } from './status-transition';

/**
 * Listing sources with no broker payee — no broker PayoutRequest is created for
 * these regardless of the rule's broker share. Mirrors the same set that used to
 * live in transactions.ts (commission materialization moved here in Phase 1).
 */
const NO_BROKER_SOURCES = new Set<string>(['owner_self_listed', 'subcity_admin_sourced']);

/**
 * City Finance — Pending Financial Verification + Verify/Reject (pr.web-portal
 * §5.1–5.2, Stages 10). Deal closure (Stage 9) already created the
 * ListingTransaction (verification_status = pending_financial_verification), its
 * ledger entries and pending (UNPAID) PayoutRequests. Verification flips it to
 * `verified`, generates the Invoice, and notifies. Immutable + audit-heavy:
 * corrections are compensating rows (P13), never edits.
 *
 * Verify/Reject are City Finance only and require an in-session password re-entry
 * (§6.7). The queue is readable by City Finance + City Admin (oversight, §2.8) +
 * Super Admin.
 *
 * ── The finance boundary (workflow Phase 2.8) ───────────────────────────────
 * GezaLink finance is unchanged: the commission split, ledger, payouts and
 * invoice are materialized here, and only here, when a deal is verified.
 *
 * Two things sit on that boundary and nowhere else:
 *  - **The ERPNext sync point is `materializeVerifiedTransaction`.** When ERPNext
 *    lands it enqueues to `job_outbox` from there, inside the same transaction
 *    (a separate project; nothing is enqueued today).
 *  - **Verifying a deal fulfills the requirement it served**, in that same
 *    transaction (`fulfillRequirementForDeal` -> `_transition_requirement`), which
 *    runs the terminal cascade: the requirement's other open offers are
 *    withdrawn and its open showings cancelled. Closing a deal does not; a deal
 *    finance has not verified has not fulfilled anything. `requestDealCorrection` leaves the
 *    requirement alone: it stays live, and nothing needs reopening.
 */

type Scope = { cityId: string | null } | { error: ReturnType<typeof appError> };

async function resolveFinanceScope(): Promise<Scope> {
  const { data: actor } = await getMyProfile();
  if (!actor) return { error: appError('UNAUTHORIZED', 'You are not signed in.') };
  if (actor.role === 'super_admin') return { cityId: null };
  if (actor.role === 'city_finance') {
    const cf = await prisma.cityFinanceProfile.findUnique({ where: { id: actor.id }, select: { assigned_city_id: true } });
    return cf ? { cityId: cf.assigned_city_id } : { error: appError('NOT_FOUND', 'No city assignment.') };
  }
  if (actor.role === 'city_admin') {
    const ca = await prisma.cityAdminProfile.findUnique({ where: { id: actor.id }, select: { assigned_city_id: true } });
    // city_admin without a city profile — return a distinct code so the page
    // can redirect/hide the feature rather than show a raw error.
    return ca ? { cityId: ca.assigned_city_id } : { error: appError('NO_CITY_ASSIGNMENT', 'No city assignment.') };
  }
  return { error: appError('FORBIDDEN', 'Finance access only.') };
}

function cityWhere(cityId: string | null): Prisma.ListingTransactionWhereInput {
  return cityId ? { listing: { sub_city: { city_id: cityId } } } : {};
}

export interface VerificationRow {
  id: string;
  listing: string;
  closer: string;
  closing_price: string;
  contract_type: string | null;
  payment_channel: string | null;
  payment_reference: string | null;
  closed_at: Date;
  aging_hours: number;
}

export type VerificationAgingBucket = 'fresh' | 'watching' | 'overdue';

/** closed_at cutoffs backing both the aging filter and the stat tile counts — keep in sync. */
function agingWhere(bucket: VerificationAgingBucket | undefined, now: Date): Prisma.ListingTransactionWhereInput {
  const h24 = new Date(now.getTime() - 24 * 3_600_000);
  const h72 = new Date(now.getTime() - 72 * 3_600_000);
  if (bucket === 'fresh') return { closed_at: { gte: h24 } };
  if (bucket === 'watching') return { closed_at: { lt: h24, gte: h72 } };
  if (bucket === 'overdue') return { closed_at: { lt: h72 } };
  return {};
}

export interface VerificationStats {
  total: number;
  fresh: number;
  watching: number;
  overdue: number;
}

export async function getVerificationStats(): Promise<ServerActionResult<VerificationStats>> {
  const scope = await resolveFinanceScope();
  if ('error' in scope) return { data: null, error: scope.error };

  const now = new Date();
  const base: Prisma.ListingTransactionWhereInput = { verification_status: 'pending_financial_verification', ...cityWhere(scope.cityId) };
  const [total, fresh, watching, overdue] = await Promise.all([
    prisma.listingTransaction.count({ where: base }),
    prisma.listingTransaction.count({ where: { ...base, ...agingWhere('fresh', now) } }),
    prisma.listingTransaction.count({ where: { ...base, ...agingWhere('watching', now) } }),
    prisma.listingTransaction.count({ where: { ...base, ...agingWhere('overdue', now) } }),
  ]);

  return ok({ total, fresh, watching, overdue });
}

export async function getPendingVerifications(filters?: {
  search?: string;
  aging?: VerificationAgingBucket;
  page?: number;
  pageSize?: number;
}): Promise<{ data: VerificationRow[] | null; total: number; error: ReturnType<typeof appError> | null }> {
  const scope = await resolveFinanceScope();
  if ('error' in scope) return { data: null, total: 0, error: scope.error };

  const page = Math.max(1, filters?.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, filters?.pageSize ?? 20));
  const now = new Date();

  const where: Prisma.ListingTransactionWhereInput = {
    verification_status: 'pending_financial_verification',
    ...cityWhere(scope.cityId),
    ...agingWhere(filters?.aging, now),
    ...(filters?.search?.trim()
      ? {
          OR: [
            { listing: { title: { contains: filters.search.trim(), mode: 'insensitive' } } },
            { executed_by: { full_name: { contains: filters.search.trim(), mode: 'insensitive' } } },
          ],
        }
      : {}),
  };

  const [rows, total] = await Promise.all([
    prisma.listingTransaction.findMany({
      where,
      orderBy: [{ closed_at: 'asc' }, { id: 'asc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true, closing_price: true, contract_type: true, payment_channel: true, payment_reference: true, closed_at: true,
        listing: { select: { title: true } },
        executed_by: { select: { full_name: true } },
      },
    }),
    prisma.listingTransaction.count({ where }),
  ]);

  const nowMs = now.getTime();
  const data = rows.map((t) => ({
    id: t.id,
    listing: t.listing.title,
    closer: t.executed_by.full_name,
    closing_price: t.closing_price.toString(),
    contract_type: t.contract_type,
    payment_channel: t.payment_channel,
    payment_reference: t.payment_reference,
    closed_at: t.closed_at,
    aging_hours: Math.floor((nowMs - t.closed_at.getTime()) / 3_600_000),
  }));

  return { data, total, error: null };
}

export interface VerificationDetail extends VerificationRow {
  buyer_name: string | null;
  buyer_phone: string | null;
  seller_name: string | null;
  seller_phone: string | null;
  remarks: string | null;
  verification_status: string;
  total_commission: string | null;
  distribution: { recipient: string; type: string; amount: string }[];
  documents: { id: string; doc_type: string; storage_url: string; href: string | null; created_at: Date }[];
  invoice_number: string | null;
  // Phase 3, Objective 0 — which path produced `verified`, and why (manual
  // override only). Null until verified. Surfaced here so a manual override is
  // never invisible in the deal's own detail view, not just in audit_logs.
  verified_via: string | null;
  manual_override_reason: string | null;
  // §10 commission-integrity (Phase 5). `integrity_hold` is the human reason this
  // deal is blocked from verifying without a city-admin+ variance approval (null =
  // clear). Surfaced so the held state is visible in the detail view, not just an
  // opaque verify failure. The variance_* fields carry the clearance once granted.
  accepted_offer_amount: string | null;
  /** P4.4: (closing - agreed on paper) / agreed * 100; null without an agreement. */
  agreed_amount_variance_pct: string | null;
  tenant_confirmation_status: string;
  integrity_hold: string | null;
  variance_approved_at: Date | null;
  variance_approved_by: string | null;
  variance_approval_reason: string | null;
}

export async function getVerificationDetail(transactionId: string): Promise<ServerActionResult<VerificationDetail>> {
  const scope = await resolveFinanceScope();
  if ('error' in scope) return { data: null, error: scope.error };

  const t = await prisma.listingTransaction.findFirst({
    where: { id: transactionId, ...cityWhere(scope.cityId) },
    select: {
      id: true, closing_price: true, contract_type: true, payment_channel: true, payment_reference: true, closed_at: true,
      buyer_name: true, buyer_phone: true, seller_name: true, seller_phone: true,
      remarks: true, verification_status: true, total_commission: true, listing_id: true,
      verified_via: true, manual_override_reason: true,
      accepted_offer_amount: true, tenant_confirmation_status: true, agreed_amount_variance_pct: true,
      variance_approved_at: true, variance_approval_reason: true,
      listing: { select: { title: true } },
      executed_by: { select: { full_name: true } },
      variance_approved_by: { select: { full_name: true } },
      payout_requests: { select: { amount: true, payout_type: true, payee: { select: { full_name: true } } } },
      invoice: { select: { invoice_number: true } },
    },
  });
  if (!t) return err('NOT_FOUND', 'Deal not found.');

  const documentRows = await prisma.legalDocument.findMany({
    where: { listing_id: t.listing_id },
    orderBy: { created_at: 'desc' },
    select: { id: true, doc_type: true, storage_url: true, created_at: true },
  });
  const documents = await Promise.all(
    documentRows.map(async (d) => ({ ...d, href: await resolveStorageHref(d.storage_url) })),
  );

  return ok({
    id: t.id,
    listing: t.listing.title,
    closer: t.executed_by.full_name,
    closing_price: t.closing_price.toString(),
    contract_type: t.contract_type,
    payment_channel: t.payment_channel,
    payment_reference: t.payment_reference,
    closed_at: t.closed_at,
    aging_hours: Math.floor((Date.now() - t.closed_at.getTime()) / 3_600_000),
    buyer_name: t.buyer_name,
    buyer_phone: t.buyer_phone,
    seller_name: t.seller_name,
    seller_phone: t.seller_phone,
    remarks: t.remarks,
    verification_status: t.verification_status,
    total_commission: t.total_commission?.toString() ?? null,
    distribution: t.payout_requests.map((p) => ({ recipient: p.payee.full_name, type: p.payout_type, amount: p.amount.toString() })),
    documents,
    invoice_number: t.invoice?.invoice_number ?? null,
    verified_via: t.verified_via,
    manual_override_reason: t.manual_override_reason,
    accepted_offer_amount: t.accepted_offer_amount?.toString() ?? null,
    tenant_confirmation_status: t.tenant_confirmation_status,
    agreed_amount_variance_pct: t.agreed_amount_variance_pct?.toString() ?? null,
    integrity_hold: integrityHoldReason(
      {
        closing_price: t.closing_price,
        accepted_offer_amount: t.accepted_offer_amount,
        tenant_confirmation_status: t.tenant_confirmation_status,
        agreed_amount_variance_pct: t.agreed_amount_variance_pct,
      },
      (await getSystemSettings()).variance_tolerance_pct,
    ),
    variance_approved_at: t.variance_approved_at,
    variance_approved_by: t.variance_approved_by?.full_name ?? null,
    variance_approval_reason: t.variance_approval_reason,
  });
}

/** Generate a per-city invoice number: INV-<cityPrefix>-<YYYYMM>-<seq>. */
async function nextInvoiceNumber(tx: Prisma.TransactionClient, cityId: string | null): Promise<string> {
  const prefix = (cityId ?? 'GLOBAL').replace(/-/g, '').slice(0, 6).toUpperCase();
  const now = new Date();
  const ym = `${now.getFullYear()}${String(now.getMonth() + 1).padStart(2, '0')}`;
  const count = await tx.invoice.count({ where: { invoice_number: { startsWith: `INV-${prefix}-${ym}-` } } });
  return `INV-${prefix}-${ym}-${String(count + 1).padStart(4, '0')}`;
}

/**
 * Verify Payment (Stage 10, §5.2). City Finance only + password re-entry. Flips
 * the deal to `verified`, generates the Invoice, and notifies the closer/broker
 * (commission unpaid) — the pending PayoutRequests created at close are the
 * unpaid records settled in P12.
 */
export async function verifyDeal(transactionId: string): Promise<ServerActionResult<{ invoiceNumber: string }>> {
  const auth = await authorizeRole('finance.verify');
  if (auth.error) return { data: null, error: auth.error };

  const scope = await resolveFinanceScope();
  if ('error' in scope) return { data: null, error: scope.error };

  const reauth = await requireRecentReauth();
  if (reauth.error) return { data: null, error: reauth.error };

  const { data: actor } = await getMyProfile();
  if (!actor) return err('UNAUTHORIZED', 'You are not signed in.');

  const t = await prisma.listingTransaction.findFirst({
    where: { id: transactionId, ...cityWhere(scope.cityId) },
    select: {
      id: true, verification_status: true,
      closing_price: true, accepted_offer_amount: true,
      tenant_confirmation_status: true, variance_approved_at: true, agreed_amount_variance_pct: true,
      agreement: { select: { id: true, status: true } },
    },
  });
  if (!t) return err('NOT_FOUND', 'Deal not found.');
  if (t.verification_status !== 'pending_financial_verification') {
    return { data: null, error: appError('CONFLICT', 'This deal is not pending verification.') };
  }

  // ── Agreement evidence gate (§9, Phase 2) ───────────────────────────────────
  // This is the merged gate: DealVerificationStatus is not retired, but it can no
  // longer reach `verified` without the paper evidence chain (code consumed, both
  // signatures, photo) being complete. City Finance's single Verify action now
  // reviews both the paper and the payment details together — see the schema
  // comment on DealVerificationStatus for the full rationale. Every existing
  // reader of verification_status keeps its current meaning unchanged.
  //
  // A transaction with NO reachable Agreement (pre-Phase-2 legacy rows, or
  // disputed/lost paperwork) is NOT unblockable here — that's what
  // verifyDealManualOverride (Phase 3, Objective 0) exists for, as a separate,
  // narrower, audited super_admin action. This function never bypasses the gate.
  if (!t.agreement) {
    return { data: null, error: appError('CONFLICT', 'No Agreement is linked to this deal — cannot verify without the signed-paper evidence chain. A super_admin may use the manual override if the Agreement is legitimately unreachable.') };
  }
  if (t.agreement.status !== 'photo_uploaded') {
    return { data: null, error: appError('CONFLICT', `Agreement is '${t.agreement.status}', not yet 'photo_uploaded' — cannot verify.`) };
  }

  // ── §10 commission-integrity gate (Phase 5) ─────────────────────────────────
  // The single choke point: a premium-broker close with an unresolved tenant
  // confirmation, or a >10%-below-accepted variance, cannot materialize commission
  // until a city-admin+ supervisor clears it (approveVarianceException stamps
  // variance_approved_at). This routes such deals to approval — it does not block
  // them outright (legitimate post-showing reductions happen).
  const settings = await getSystemSettings();
  const hold = integrityHoldReason(t, settings.variance_tolerance_pct);
  if (hold && !t.variance_approved_at) {
    return {
      data: null,
      error: appError('VARIANCE_APPROVAL_REQUIRED', `${hold} — this deal needs a City Admin variance approval before commission can be verified.`),
    };
  }

  return materializeVerifiedTransaction({
    transactionId,
    actor,
    cityIdForInvoice: scope.cityId,
    verifiedVia: 'agreement',
    agreementId: t.agreement.id,
  });
}

/**
 * §10 supervisor approval that clears a commission-integrity hold (variance band
 * or unresolved premium-broker tenant confirmation) so City Finance can then
 * verify the deal. Restricted to city_admin / super_admin — deliberately a level
 * ABOVE the sub-city admin, since premium-broker variance exceptions are exactly
 * the deals with no witness and the approver should sit above the broker
 * relationship. Records the decision on the transaction (like verified_via /
 * manual override — never silent) with a mandatory reason. Does NOT itself
 * materialize commission; City Finance re-runs verifyDeal afterward.
 */
export async function approveVarianceException(transactionId: string, reason: string): Promise<ServerActionResult<{ id: string }>> {
  const auth = await authorizeRole('variance.approve');
  if (auth.error) return { data: null, error: auth.error };

  const { data: actor } = await getMyProfile();
  if (!actor) return err('UNAUTHORIZED', 'You are not signed in.');
  const parsed = validateInput(approveVarianceExceptionSchema, { transactionId, reason });
  if (parsed.error) return { data: null, error: parsed.error };
  reason = parsed.data.reason;

  const reauth = await requireRecentReauth();
  if (reauth.error) return { data: null, error: reauth.error };

  const t = await prisma.listingTransaction.findUnique({
    where: { id: transactionId },
    select: {
      id: true, verification_status: true, variance_approved_at: true,
      closing_price: true, accepted_offer_amount: true, agreed_amount_variance_pct: true,
      agreement: { select: { agreed_amount: true } },
    },
  });
  if (!t) return err('NOT_FOUND', 'Deal not found.');
  if (t.verification_status !== 'pending_financial_verification') {
    return { data: null, error: appError('CONFLICT', 'This deal is not pending verification.') };
  }
  if (t.variance_approved_at) {
    return { data: null, error: appError('CONFLICT', 'This deal already has a variance approval.') };
  }

  try {
    await prisma.$transaction(async (tx) => {
      await tx.listingTransaction.update({
        where: { id: transactionId },
        data: {
          variance_approved_by_id: actor.id,
          variance_approved_at: new Date(),
          variance_approval_reason: reason.trim(),
        },
      });
      await tx.auditLog.create({
        data: {
          action: 'variance_exception_approved',
          entity_type: 'listing_transaction',
          entity_id: transactionId,
          actor_id: actor.id,
          // P4.4: the audit row carries both figures the approval was granted against.
          new_value: {
            closing_price: t.closing_price.toString(),
            agreed_amount: t.agreement?.agreed_amount?.toString() ?? null,
            agreed_amount_variance_pct: t.agreed_amount_variance_pct?.toString() ?? null,
            accepted_offer_amount: t.accepted_offer_amount?.toString() ?? null,
            tolerance_pct: (await getSystemSettings()).variance_tolerance_pct,
          },
          note: `Variance / tenant-confirmation integrity hold cleared: ${reason.trim()}`,
        },
      });
    });
    revalidatePath('/admin/finance');
    return ok({ id: transactionId });
  } catch (e) {
    console.error('[approveVarianceException]', e);
    return err('INTERNAL', 'Failed to approve the variance exception.');
  }
}

/**
 * The narrow, audited super_admin escape hatch (Phase 3, Objective 0). Fixes a
 * gap Phase 2 introduced: a transaction whose Agreement is null — or otherwise
 * legitimately unreachable through the standard flow (pre-Phase-2 legacy rows,
 * disputed/lost paperwork) — could never reach `verified` under the normal
 * gate, permanently stranding commission that's rightfully owed.
 *
 * This is NOT a general bypass button: it does not touch or relax the
 * Agreement.photo_uploaded precondition on `verifyDeal` above, it is a
 * separate action for the disjoint case where that path is structurally
 * unreachable. Restricted to super_admin (the role `verifyDeal` locks OUT via
 * `canVerify: false`), requires a mandatory reason, is logged under a
 * DISTINCT AuditAction (`deal_verified_manual_override`, never `deal_verified`),
 * and stamps `verified_via = 'manual_override'` on the transaction so no
 * report/metric — especially Phase 5's premium-integrity/variance tracking —
 * can mistake it for an agreement-verified close.
 */
export async function verifyDealManualOverride(transactionId: string, reason: string): Promise<ServerActionResult<{ invoiceNumber: string }>> {
  const auth = await authorizeRole('deal.manual_override');
  if (auth.error) return { data: null, error: auth.error };

  const { data: actor } = await getMyProfile();
  if (!actor) return err('UNAUTHORIZED', 'You are not signed in.');
  if (!reason?.trim()) {
    return err('VALIDATION_ERROR', 'A justification is required to manually verify a deal.');
  }

  const reauth = await requireRecentReauth();
  if (reauth.error) return { data: null, error: reauth.error };

  const t = await prisma.listingTransaction.findUnique({
    where: { id: transactionId },
    select: { id: true, verification_status: true, city_id: true },
  });
  if (!t) return err('NOT_FOUND', 'Deal not found.');
  if (t.verification_status !== 'pending_financial_verification') {
    return { data: null, error: appError('CONFLICT', 'This deal is not pending verification.') };
  }

  return materializeVerifiedTransaction({
    transactionId,
    actor,
    // super_admin is city-unscoped; fall back to the transaction's own
    // denormalized city for invoice-number prefixing (never GLOBAL when the
    // deal's city is known).
    cityIdForInvoice: t.city_id,
    verifiedVia: 'manual_override',
    manualOverrideReason: reason.trim(),
  });
}

/**
 * Shared materialization core for both verification paths (Phase 1 commission
 * deferral + Phase 3 Objective 0). Recomputes the commission split from the
 * rule frozen at close, resolves payees by the listing's geography, and
 * atomically: flips verification_status → verified (+ verified_via), flips the
 * linked Agreement → verified (agreement path only), generates the Invoice,
 * creates ledger/payout rows, and writes ONE audit log row tagged with the
 * correct action for the path taken. Callers have already done their own
 * role/precondition checks — this never re-derives authorization.
 */
type FinanceActor = NonNullable<Awaited<ReturnType<typeof getMyProfile>>['data']>;

async function materializeVerifiedTransaction(params: {
  transactionId: string;
  actor: FinanceActor;
  cityIdForInvoice: string | null;
  verifiedVia: 'agreement' | 'manual_override';
  agreementId?: string;
  manualOverrideReason?: string;
}): Promise<ServerActionResult<{ invoiceNumber: string }>> {
  const { transactionId, actor, cityIdForInvoice, verifiedVia, agreementId, manualOverrideReason } = params;

  const t = await prisma.listingTransaction.findUniqueOrThrow({
    where: { id: transactionId },
    select: {
      closing_price: true, listing_source: true, commission_rule_id: true,
      city_id: true, sub_city_id: true,
      listing: { select: { sub_city_id: true, local_broker_id: true } },
    },
  });

  if (!t.commission_rule_id) {
    return { data: null, error: appError('CONFLICT', 'Deal has no frozen commission rule; cannot verify.') };
  }
  const rule = await prisma.commissionRule.findUnique({ where: { id: t.commission_rule_id } });
  if (!rule) return { data: null, error: appError('NOT_FOUND', 'Frozen commission rule not found.') };

  let split: ReturnType<typeof computeCommissionFromRule>;
  try {
    split = computeCommissionFromRule(t.closing_price, rule);
  } catch {
    return { data: null, error: appError('COMMISSION_SPLIT_INVALID', 'Commission split fractions do not sum to 1.0000') };
  }

  // Payees resolved by the LISTING's geography (denormalized on the txn), active
  // party preferred — same rule the close used before this moved to verification.
  const subCityId = t.sub_city_id ?? t.listing.sub_city_id;
  const subCityAdminProfile = subCityId
    ? ((await prisma.subCityAdminProfile.findFirst({
        where: { assigned_sub_city_id: subCityId, profile: { staff_assignments: { some: { role: 'subcity_admin', status: 'active' } } } },
        orderBy: { created_at: 'asc' }, select: { id: true },
      })) ??
      (await prisma.subCityAdminProfile.findFirst({
        where: { assigned_sub_city_id: subCityId },
        orderBy: { created_at: 'asc' }, select: { id: true },
      })))
    : null;
  const cityAdminProfile = t.city_id
    ? ((await prisma.cityAdminProfile.findFirst({
        where: { assigned_city_id: t.city_id, profile: { staff_assignments: { some: { role: 'city_admin', status: 'active' } } } },
        orderBy: { created_at: 'asc' }, select: { id: true },
      })) ??
      (await prisma.cityAdminProfile.findFirst({
        where: { assigned_city_id: t.city_id },
        orderBy: { created_at: 'asc' }, select: { id: true },
      })))
    : null;
  const superAdmin = await prisma.profile.findFirst({ where: { role: 'super_admin' }, select: { id: true } });

  const hasBroker =
    !NO_BROKER_SOURCES.has(t.listing_source) &&
    !!t.listing.local_broker_id &&
    split.amounts.broker.greaterThan(0);

  const pct = (frac: Decimal.Value) => new Decimal(frac.toString()).times(100).toFixed(2);
  const brokerPctLabel = pct(rule.broker_pct);
  const subcityPctLabel = pct(rule.subcity_pct);
  const cityPctLabel = pct(rule.city_pct);
  const companyPctLabel = pct(rule.company_pct);

  try {
    const invoiceNumber = await prisma.$transaction(async (tx) => {
      const now = new Date();

      await mustTransition(transitionDeal(tx, transactionId, 'verified', 'pending_financial_verification'), 'transitionDeal verified');
      await tx.listingTransaction.update({
        where: { id: transactionId },
        data: {
          verified_by_id: actor.id,
          verified_at: now,
          verified_via: verifiedVia,
          ...(verifiedVia === 'manual_override' ? { manual_override_reason: manualOverrideReason } : {}),
        },
      });

      // Merged gate (§9, Phase 2): the Agreement reaches its own terminal
      // `verified` state atomically with the transaction's — one action, two
      // records flipped together, never independently reachable. Skipped
      // entirely for the manual-override path, whose whole reason for existing
      // is that no usable Agreement exists.
      if (verifiedVia === 'agreement' && agreementId) {
        await mustTransition(transitionAgreement(tx, agreementId, 'verified', 'photo_uploaded'), 'transitionAgreement verified');
        await tx.agreement.update({
          where: { id: agreementId },
          data: { verified_at: now, verified_by_id: actor.id },
        });
        await tx.agreementEvent.create({
          data: { agreement_id: agreementId, actor_id: actor.id, actor_role: actor.role, type: 'verified', occurred_at: now },
        });
      }

      const number = await nextInvoiceNumber(tx, cityIdForInvoice);
      await tx.invoice.create({
        data: { invoice_number: number, transaction_id: transactionId, status: 'active', issued_by_id: actor.id },
      });

      // ── Materialize commission (deferred from close) ─────────────────────────
      // Broker & SubCity → PayoutRequest(pending) (Unpaid, settled in Stage 11).
      // City & Company are internal receipts → PayoutRequest(settled) plus a
      // compensating payout_debit so the ledger nets to zero immediately.
      const notifyPayees: string[] = [];

      // 1 — Broker
      if (hasBroker) {
        await tx.transactionLedgerEntry.create({
          data: {
            transaction_id: transactionId, recipient_id: t.listing.local_broker_id!,
            amount: split.amounts.broker.toFixed(2), entry_type: 'commission_credit',
            note: `Broker share (${brokerPctLabel}% of ETB ${split.total_commission.toFixed(2)} total commission)`,
          },
        });
        await tx.payoutRequest.create({
          data: {
            transaction_id: transactionId, payee_id: t.listing.local_broker_id!,
            amount: split.amounts.broker.toFixed(2), payout_type: 'broker', status: 'pending',
          },
        });
        notifyPayees.push(t.listing.local_broker_id!);

        // Broker Performance Rating bump (capped at 5.00) — deferred from close so
        // an unverified/rejected close never inflates a broker's rating.
        const brokerProfile = await tx.localBrokerProfile.findUnique({
          where: { id: t.listing.local_broker_id! }, select: { performance_rating: true },
        });
        if (brokerProfile) {
          const newRating = Math.min(5.0, parseFloat(brokerProfile.performance_rating.toString()) + 0.1);
          await tx.localBrokerProfile.update({
            where: { id: t.listing.local_broker_id! },
            data: { performance_rating: newRating.toFixed(2) },
          });
        }
      }

      // 2 — SubCity Admin
      if (split.amounts.subcity_admin.greaterThan(0) && subCityAdminProfile) {
        await tx.transactionLedgerEntry.create({
          data: {
            transaction_id: transactionId, recipient_id: subCityAdminProfile.id,
            amount: split.amounts.subcity_admin.toFixed(2), entry_type: 'commission_credit',
            note: `SubCity Admin share (${subcityPctLabel}% of ETB ${split.total_commission.toFixed(2)} total commission)`,
          },
        });
        await tx.payoutRequest.create({
          data: {
            transaction_id: transactionId, payee_id: subCityAdminProfile.id,
            amount: split.amounts.subcity_admin.toFixed(2), payout_type: 'subcity_admin', status: 'pending',
          },
        });
        notifyPayees.push(subCityAdminProfile.id);
      }

      // 3 — City Admin (internal receipt: settled + compensating payout_debit)
      if (split.amounts.city_admin.greaterThan(0) && cityAdminProfile) {
        await tx.transactionLedgerEntry.create({
          data: {
            transaction_id: transactionId, recipient_id: cityAdminProfile.id,
            amount: split.amounts.city_admin.toFixed(2), entry_type: 'commission_credit',
            note: `City Admin share (${cityPctLabel}% of ETB ${split.total_commission.toFixed(2)} total commission)`,
          },
        });
        await tx.payoutRequest.create({
          data: {
            transaction_id: transactionId, payee_id: cityAdminProfile.id,
            amount: split.amounts.city_admin.toFixed(2), payout_type: 'city_admin',
            status: 'settled', resolved_by_id: actor.id, resolved_at: now,
          },
        });
        await tx.transactionLedgerEntry.create({
          data: {
            transaction_id: transactionId, recipient_id: cityAdminProfile.id,
            amount: split.amounts.city_admin.toFixed(2), entry_type: 'payout_debit',
            note: 'City share received (internal, auto-settled at verification)',
          },
        });
      }

      // 4 — Company (internal receipt: settled + compensating payout_debit)
      if (split.amounts.company.greaterThan(0) && superAdmin) {
        await tx.transactionLedgerEntry.create({
          data: {
            transaction_id: transactionId, recipient_id: superAdmin.id,
            amount: split.amounts.company.toFixed(2), entry_type: 'commission_credit',
            note: `Company share (${companyPctLabel}% of ETB ${split.total_commission.toFixed(2)} total commission)`,
          },
        });
        await tx.payoutRequest.create({
          data: {
            transaction_id: transactionId, payee_id: superAdmin.id,
            amount: split.amounts.company.toFixed(2), payout_type: 'company',
            status: 'settled', resolved_by_id: actor.id, resolved_at: now,
          },
        });
        await tx.transactionLedgerEntry.create({
          data: {
            transaction_id: transactionId, recipient_id: superAdmin.id,
            amount: split.amounts.company.toFixed(2), entry_type: 'payout_debit',
            note: 'Company share received (internal, auto-settled at verification)',
          },
        });
      }

      // Distinct AuditAction per path (Phase 3, Objective 0) — a manual
      // override must never look like a standard agreement-verified event in
      // any audit-log query or report.
      await tx.auditLog.create({
        data: {
          action: verifiedVia === 'agreement' ? 'deal_verified' : 'deal_verified_manual_override',
          entity_type: 'listing_transaction', entity_id: transactionId, actor_id: actor.id,
          new_value: {
            invoice_number: number,
            total_commission: split.total_commission.toFixed(2),
            commission_materialized_at_verification: true,
            has_broker: hasBroker,
            unpaid_payouts: notifyPayees.length,
            verified_via: verifiedVia,
            ...(verifiedVia === 'manual_override' ? { manual_override_reason: manualOverrideReason } : {}),
          },
          note: verifiedVia === 'agreement'
            ? 'Deal verified; invoice issued; commission materialized; City & Company shares received'
            : `Deal manually verified by super_admin override — Agreement unreachable through the standard flow. Reason: ${manualOverrideReason}`,
        },
      });

      // The requirement this deal served is fulfilled with the deal verified or
      // not at all; the cascade raises (and rolls everything back) on a showing
      // still in progress.
      await fulfillRequirementForDeal(tx, transactionId, actor.id);

      return { number, notifyPayees };
    }, { timeout: 20_000 });

    // Notify commission recipients (broker + subcity) that a payout is now due.
    // Done outside the DB transaction: notifyInApp's push step makes an external
    // HTTP call (Expo push API), which was blowing Prisma's 5s interactive
    // transaction timeout (P2028) and surfacing as "Failed to verify the deal."
    for (const payeeId of invoiceNumber.notifyPayees) {
      await notifyInApp({
        recipientId: payeeId,
        template: 'commission_unpaid',
        title: 'Commission pending payout',
        body: 'A verified deal has an unpaid commission awaiting settlement.',
        deepLink: '/admin/finance/my-ledger',
        entityType: 'listing_transaction',
        entityId: transactionId,
      });
    }

    revalidatePath('/admin/finance/verifications');
    return ok({ invoiceNumber: invoiceNumber.number });
  } catch (e) {
    // A refusal raised in SQL by the requirement cascade (showing_in_progress, …)
    // keeps its bare wire code; anything else is a real failure.
    const raw = extractPgMessage(e);
    if (/^[a-z][a-z0-9_]{2,63}$/.test(raw)) return { data: null, error: domainAppError(raw, raw) };
    console.error('[materializeVerifiedTransaction]', e);
    return err('INTERNAL', 'Failed to verify the deal.');
  }
}

/**
 * Send a deal back to its closer for correction (§5.2, P3.1). City Finance only.
 *
 * The deal stays in the same row (`offer_id` is UNIQUE) as `correction_requested`; the closer
 * fixes it with `resubmitDeal` (SQL `resubmit_broker_deal`) or the deal is formally ended with
 * `abandonDeal` (SQL `abandon_deal`). Nothing is rejected for good any more: `rejected` has no
 * transition left. The listing is untouched here; abandonment is what reopens it.
 */
export async function requestDealCorrection(transactionId: string, reason: string): Promise<ServerActionResult<{ id: string }>> {
  const auth = await authorizeRole('finance.reject');
  if (auth.error) return { data: null, error: auth.error };

  const scope = await resolveFinanceScope();
  if ('error' in scope) return { data: null, error: scope.error };
  if (!reason?.trim()) return err('VALIDATION_ERROR', 'A reason is required.');

  const { data: actor } = await getMyProfile();
  if (!actor) return err('UNAUTHORIZED', 'You are not signed in.');

  const t = await prisma.listingTransaction.findFirst({
    where: { id: transactionId, ...cityWhere(scope.cityId) },
    select: { id: true, verification_status: true, executed_by_id: true },
  });
  if (!t) return err('NOT_FOUND', 'Deal not found.');
  if (t.verification_status !== 'pending_financial_verification') {
    return { data: null, error: appError('CONFLICT', 'This deal is not pending verification.') };
  }

  try {
    await prisma.$transaction(async (tx) => {
      await mustTransition(
        transitionDeal(tx, transactionId, 'correction_requested', 'pending_financial_verification'),
        'transitionDeal correction_requested',
      );
      await tx.listingTransaction.update({
        where: { id: transactionId },
        data: { correction_reason: reason.trim(), correction_requested_at: new Date(), correction_requested_by_id: actor.id },
      });
      // Commission rows are created at verification, not close, so a deal sent back here
      // normally has NONE; this is a defensive no-op that also cleans up any rows left by a
      // pre-Phase-1 close. Settled rows are immutable and untouched.
      await rejectOpenPayouts(tx, transactionId);
      await notifyInApp(
        {
          recipientId: t.executed_by_id,
          template: 'deal_correction_requested',
          title: 'Deal needs correction',
          body: `Finance sent your deal closure back for correction: ${reason.trim()}`,
          deepLink: `/admin/transactions/${transactionId}`,
          entityType: 'listing_transaction',
          entityId: transactionId,
        },
        tx,
      );
      await tx.auditLog.create({
        data: { action: 'verification_rejected', entity_type: 'listing_transaction', entity_id: transactionId, actor_id: actor.id, new_value: { reason: reason.trim(), status: 'correction_requested' }, note: `Correction requested: ${reason.trim()}` },
      });
    });
    revalidatePath('/admin/finance/verifications');
    revalidatePath('/admin/transactions');
    return ok({ id: transactionId });
  } catch (e) {
    console.error('[requestDealCorrection]', e);
    return err('INTERNAL', 'Failed to request a correction.');
  }
}

// ============================================================================
// COMMISSION SETTLEMENT — two-step (pr.web-portal §5.3, Stage 11)
// ============================================================================
//
// City Finance settles the UNPAID commissions created at deal close. Two steps
// per commission: Submit Payment (→ payment_submitted, with a mandatory payment
// reference) then Confirm Paid (→ settled). Both require in-session password
// re-entry. Each transition is recorded in the append-only audit log
// (commission_payment_submitted / commission_paid). City Admin gets read-only
// oversight via the city-scoped Commissions report (§2.8) — it cannot settle.

export interface CommissionRow {
  id: string;
  recipient: string;
  recipient_type: string;
  amount: string;
  status: string;
  payment_channel: string | null;
  payment_reference: string | null;
  payment_date: Date | null;
}

const SETTLEABLE_TYPES = ['broker', 'subcity_admin'] as const;

export async function getCommissionQueue(filters?: {
  payout_type?: string;
  status?: string;
  cursor?: string;
}): Promise<{ data: CommissionRow[] | null; nextCursor: string | null; error: ReturnType<typeof appError> | null }> {
  const scope = await resolveFinanceScope();
  if ('error' in scope) return { data: null, nextCursor: null, error: scope.error };

  const PAGE = 50;
  const rows = await prisma.payoutRequest.findMany({
    where: {
      payout_type: filters?.payout_type
        ? (filters.payout_type as Prisma.PayoutRequestWhereInput['payout_type'])
        : { in: [...SETTLEABLE_TYPES] },
      status: filters?.status
        ? (filters.status as Prisma.PayoutRequestWhereInput['status'])
        : { in: ['pending', 'payment_submitted'] },
      transaction: { verification_status: 'verified', ...cityWhere(scope.cityId) },
    },
    orderBy: [{ created_at: 'asc' }, { id: 'asc' }],
    take: PAGE,
    ...(filters?.cursor ? { cursor: { id: filters.cursor }, skip: 1 } : {}),
    select: {
      id: true, amount: true, status: true, payout_type: true, payment_channel: true,
      payment_reference: true, payment_date: true, payee: { select: { full_name: true } },
    },
  });

  const data = rows.map((p) => ({
    id: p.id,
    recipient: p.payee.full_name,
    recipient_type: p.payout_type,
    amount: p.amount.toString(),
    status: p.status,
    payment_channel: p.payment_channel,
    payment_reference: p.payment_reference,
    payment_date: p.payment_date,
  }));

  return { data, nextCursor: rows.length === PAGE ? rows[rows.length - 1].id : null, error: null };
}

export interface SubmitPaymentInput {
  payment_channel: PaymentChannel;
  payment_reference: string;
  payment_date: string; // ISO date
  remarks?: string;
}

/** Step 1 — Submit Payment (UNPAID → PAYMENT_SUBMITTED). City Finance + reauth. */
export async function submitCommissionPayment(payoutId: string, input: SubmitPaymentInput): Promise<ServerActionResult<{ id: string }>> {
  const auth = await authorizeRole('finance.settle');
  if (auth.error) return { data: null, error: auth.error };

  const scope = await resolveFinanceScope();
  if ('error' in scope) return { data: null, error: scope.error };

  const parsed = validateInput(submitCommissionPaymentSchema, { payoutId, ...input });
  if (parsed.error) return { data: null, error: parsed.error };
  const date = new Date(parsed.data.payment_date);
  const { payment_channel, payment_reference } = parsed.data;

  const reauth = await requireRecentReauth();
  if (reauth.error) return { data: null, error: reauth.error };
  const { data: actor } = await getMyProfile();
  if (!actor) return err('UNAUTHORIZED', 'You are not signed in.');

  const payout = await prisma.payoutRequest.findFirst({
    where: { id: payoutId, transaction: cityWhere(scope.cityId) },
    select: { id: true, status: true, amount: true, payee_id: true, payout_type: true },
  });
  if (!payout) return err('NOT_FOUND', 'Commission not found.');
  if (payout.status !== 'pending') return { data: null, error: appError('CONFLICT', 'This commission is not awaiting payment.') };

  const remarks = parsed.data.remarks || null;

  try {
    await prisma.$transaction(async (tx) => {
      await mustTransition(transitionPayout(tx, payoutId, 'payment_submitted', 'pending'), 'transitionPayout payment_submitted');
      await tx.payoutRequest.update({
        where: { id: payoutId },
        data: { payment_channel, payment_reference, payment_date: date, remarks },
      });
      await tx.auditLog.create({
        data: {
          action: 'commission_payment_submitted',
          entity_type: 'payout_request',
          entity_id: payoutId,
          actor_id: actor.id,
          new_value: { amount: payout.amount.toString(), recipient_type: payout.payout_type, payment_channel, payment_reference, payment_date: date.toISOString(), remarks },
          note: 'Commission payment submitted',
        },
      });
      await notifyInApp(
        { recipientId: payout.payee_id, template: 'commission_payment_submitted', title: 'Commission payment submitted', body: 'Your commission payment has been submitted and is pending confirmation.', deepLink: '/admin/finance/my-ledger', entityType: 'payout_request', entityId: payoutId },
        tx,
      );
    });
    revalidatePath('/admin/finance/commissions');
    return ok({ id: payoutId });
  } catch (e) {
    console.error('[submitCommissionPayment]', e);
    return err('INTERNAL', 'Failed to submit the payment.');
  }
}

/** Step 2 — Confirm Paid (PAYMENT_SUBMITTED → SETTLED). City Finance + reauth. Immutable after. */
export async function confirmCommissionPaid(payoutId: string): Promise<ServerActionResult<{ id: string }>> {
  const auth = await authorizeRole('finance.settle');
  if (auth.error) return { data: null, error: auth.error };

  const scope = await resolveFinanceScope();
  if ('error' in scope) return { data: null, error: scope.error };

  const parsed = validateInput(confirmCommissionPaidSchema, { payoutId });
  if (parsed.error) return { data: null, error: parsed.error };

  const reauth = await requireRecentReauth();
  if (reauth.error) return { data: null, error: reauth.error };
  const { data: actor } = await getMyProfile();
  if (!actor) return err('UNAUTHORIZED', 'You are not signed in.');

  const payout = await prisma.payoutRequest.findFirst({
    where: { id: payoutId, transaction: cityWhere(scope.cityId) },
    select: {
      id: true, status: true, amount: true, payee_id: true, payout_type: true,
      payment_channel: true, payment_reference: true, payment_date: true, remarks: true,
      payee: { select: { full_name: true } },
    },
  });
  if (!payout) return err('NOT_FOUND', 'Commission not found.');
  if (payout.status !== 'payment_submitted') return { data: null, error: appError('CONFLICT', 'This commission is not in a submitted state.') };
  // A commission may never be marked paid without a recorded payment reference (spec §11).
  if (!payout.payment_reference?.trim()) {
    return { data: null, error: appError('VALIDATION_ERROR', 'A payment transaction reference must be recorded before confirming payment.') };
  }

  const paidAt = new Date();

  try {
    await prisma.$transaction(async (tx) => {
      await mustTransition(transitionPayout(tx, payoutId, 'settled', 'payment_submitted'), 'transitionPayout settled');
      await tx.payoutRequest.update({ where: { id: payoutId }, data: { resolved_by_id: actor.id, resolved_at: paidAt } });
      await tx.transactionLedgerEntry.create({
        data: { transaction_id: null, recipient_id: payout.payee_id, amount: payout.amount, entry_type: 'payout_debit', note: `Commission paid (ref ${payout.payment_reference ?? '—'})` },
      });
      // Permanent, immutable audit trail (spec §11): full payment snapshot.
      await tx.auditLog.create({
        data: {
          action: 'commission_paid', entity_type: 'payout_request', entity_id: payoutId, actor_id: actor.id,
          new_value: {
            amount_paid: payout.amount.toString(),
            recipient_type: payout.payout_type,
            recipient: payout.payee.full_name,
            recipient_id: payout.payee_id,
            payment_method: payout.payment_channel,
            payment_reference: payout.payment_reference,
            payment_date: payout.payment_date?.toISOString() ?? null,
            remarks: payout.remarks,
            paid_by_id: actor.id,
            confirmed_at: paidAt.toISOString(),
          },
          note: 'Commission confirmed paid',
        },
      });
      await notifyInApp(
        { recipientId: payout.payee_id, template: 'commission_paid', title: 'Commission paid', body: 'Your commission has been paid.', deepLink: '/admin/finance/my-ledger', entityType: 'payout_request', entityId: payoutId },
        tx,
      );
    });
    revalidatePath('/admin/finance/commissions');
    return ok({ id: payoutId });
  } catch (e) {
    console.error('[confirmCommissionPaid]', e);
    return err('INTERNAL', 'Failed to confirm payment.');
  }
}

// ============================================================================
// ADJUSTMENTS & REVERSALS — dual-approval (pr.web-portal §5.5)
// ============================================================================
//
// Corrections never edit existing rows. A City Finance member REQUESTS an
// adjustment (signed correction to one commission) or a reversal (undo a deal);
// a Super Admin APPROVES it (requester ≠ approver, both password-re-entered). On
// approval, COMPENSATING TransactionLedgerEntry rows are written and the original
// entries stay intact.

export interface AdjustmentRow {
  id: string;
  transaction_id: string;
  listing: string;
  kind: string;
  amount: string | null;
  reason: string;
  status: string;
  requested_by_id: string;
  requested_by_name: string;
  created_at: Date;
}

export interface AdjustmentStats {
  total: number;
  pending: number;
  approved: number;
  rejected: number;
}

export async function getAdjustmentStats(): Promise<ServerActionResult<AdjustmentStats>> {
  const scope = await resolveFinanceScope();
  if ('error' in scope) return { data: null, error: scope.error };

  const base: Prisma.LedgerAdjustmentWhereInput = { transaction: cityWhere(scope.cityId) };
  const [total, pending, approved, rejected] = await Promise.all([
    prisma.ledgerAdjustment.count({ where: base }),
    prisma.ledgerAdjustment.count({ where: { ...base, status: 'pending' } }),
    prisma.ledgerAdjustment.count({ where: { ...base, status: 'approved' } }),
    prisma.ledgerAdjustment.count({ where: { ...base, status: 'rejected' } }),
  ]);

  return ok({ total, pending, approved, rejected });
}

export async function getAdjustments(filters?: {
  search?: string;
  status?: string;
  kind?: string;
  page?: number;
  pageSize?: number;
}): Promise<{ data: AdjustmentRow[] | null; total: number; error: ReturnType<typeof appError> | null }> {
  const scope = await resolveFinanceScope();
  if ('error' in scope) return { data: null, total: 0, error: scope.error };

  const page = Math.max(1, filters?.page ?? 1);
  const pageSize = Math.min(100, Math.max(1, filters?.pageSize ?? 20));

  const where: Prisma.LedgerAdjustmentWhereInput = {
    ...(filters?.status ? { status: filters.status as Prisma.LedgerAdjustmentWhereInput['status'] } : {}),
    ...(filters?.kind ? { kind: filters.kind as Prisma.LedgerAdjustmentWhereInput['kind'] } : {}),
    transaction: {
      ...cityWhere(scope.cityId),
      ...(filters?.search?.trim() ? { listing: { title: { contains: filters.search.trim(), mode: 'insensitive' } } } : {}),
    },
  };

  const [rows, total] = await Promise.all([
    prisma.ledgerAdjustment.findMany({
      where,
      orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
      skip: (page - 1) * pageSize,
      take: pageSize,
      select: {
        id: true, transaction_id: true, kind: true, amount: true, reason: true, status: true, requested_by_id: true, created_at: true,
        transaction: { select: { listing: { select: { title: true } } } },
      },
    }),
    prisma.ledgerAdjustment.count({ where }),
  ]);

  const requesterIds = [...new Set(rows.map((a) => a.requested_by_id))];
  const requesters = requesterIds.length
    ? await prisma.profile.findMany({ where: { id: { in: requesterIds } }, select: { id: true, full_name: true } })
    : [];
  const requesterNames = new Map(requesters.map((p) => [p.id, p.full_name]));

  const data = rows.map((a) => ({
    id: a.id,
    transaction_id: a.transaction_id,
    listing: a.transaction.listing.title,
    kind: a.kind,
    amount: a.amount?.toString() ?? null,
    reason: a.reason,
    status: a.status,
    requested_by_id: a.requested_by_id,
    requested_by_name: requesterNames.get(a.requested_by_id) ?? 'Unknown',
    created_at: a.created_at,
  }));

  return { data, total, error: null };
}

export async function requestAdjustment(transactionId: string, input: { amount: string; recipient_id?: string; reason: string }): Promise<ServerActionResult<{ id: string }>> {
  const auth = await authorizeRole('finance.adjust');
  if (auth.error) return { data: null, error: auth.error };

  const scope = await resolveFinanceScope();
  if ('error' in scope) return { data: null, error: scope.error };

  const parsed = validateInput(requestAdjustmentSchema, { transactionId, ...input });
  if (parsed.error) return { data: null, error: parsed.error };
  const { amount, reason: adjustmentReason } = parsed.data;

  const reauth = await requireRecentReauth();
  if (reauth.error) return { data: null, error: reauth.error };
  const { data: actor } = await getMyProfile();
  if (!actor) return err('UNAUTHORIZED', 'You are not signed in.');

  const t = await prisma.listingTransaction.findFirst({ where: { id: transactionId, ...cityWhere(scope.cityId) }, select: { id: true } });
  if (!t) return err('NOT_FOUND', 'Deal not found.');

  const row = await prisma.ledgerAdjustment.create({
    data: { transaction_id: transactionId, kind: 'adjustment', amount, recipient_id: input.recipient_id ?? null, reason: adjustmentReason, requested_by_id: actor.id },
    select: { id: true },
  });
  await prisma.auditLog.create({ data: { action: 'admin_override', entity_type: 'ledger_adjustment', entity_id: row.id, actor_id: actor.id, new_value: { kind: 'adjustment', amount, transaction_id: transactionId }, note: 'Adjustment requested' } });
  revalidatePath('/admin/finance/adjustments');
  return ok(row);
}

export async function requestReversal(transactionId: string, reason: string): Promise<ServerActionResult<{ id: string }>> {
  const auth = await authorizeRole('finance.adjust');
  if (auth.error) return { data: null, error: auth.error };

  const scope = await resolveFinanceScope();
  if ('error' in scope) return { data: null, error: scope.error };
  if (!reason?.trim()) return err('VALIDATION_ERROR', 'A reason is required.');

  const reauth = await requireRecentReauth();
  if (reauth.error) return { data: null, error: reauth.error };
  const { data: actor } = await getMyProfile();
  if (!actor) return err('UNAUTHORIZED', 'You are not signed in.');

  const t = await prisma.listingTransaction.findFirst({ where: { id: transactionId, ...cityWhere(scope.cityId) }, select: { id: true } });
  if (!t) return err('NOT_FOUND', 'Deal not found.');

  const row = await prisma.ledgerAdjustment.create({
    data: { transaction_id: transactionId, kind: 'reversal', reason: reason.trim(), requested_by_id: actor.id },
    select: { id: true },
  });
  await prisma.auditLog.create({ data: { action: 'admin_override', entity_type: 'ledger_adjustment', entity_id: row.id, actor_id: actor.id, new_value: { kind: 'reversal', transaction_id: transactionId }, note: 'Reversal requested' } });
  revalidatePath('/admin/finance/adjustments');
  return ok(row);
}

/**
 * Approve an adjustment/reversal (Super Admin only, ≠ requester, password re-entry).
 * Writes compensating ledger entries; originals are untouched (append-only).
 */
export async function approveAdjustment(adjustmentId: string): Promise<ServerActionResult<{ id: string }>> {
  const auth = await authorizeRole('adjustment.decide');
  if (auth.error) return { data: null, error: auth.error };

  const { data: actor } = await getMyProfile();
  if (!actor) return err('UNAUTHORIZED', 'You are not signed in.');

  const reauth = await requireRecentReauth();
  if (reauth.error) return { data: null, error: reauth.error };

  const adj = await prisma.ledgerAdjustment.findUnique({
    where: { id: adjustmentId },
    select: { id: true, status: true, kind: true, amount: true, recipient_id: true, transaction_id: true, requested_by_id: true },
  });
  if (!adj) return err('NOT_FOUND', 'Correction not found.');
  if (adj.status !== 'pending') return { data: null, error: appError('CONFLICT', 'This correction is no longer pending.') };
  if (adj.requested_by_id === actor.id) return err('PAYOUT_SELF_APPROVAL', 'You cannot approve your own request.');

  try {
    await prisma.$transaction(async (tx) => {
      if (adj.kind === 'adjustment') {
        if (!adj.recipient_id || !adj.amount) throw new Error('BAD_ADJUSTMENT');
        await tx.transactionLedgerEntry.create({
          data: { transaction_id: adj.transaction_id, recipient_id: adj.recipient_id, amount: adj.amount, entry_type: 'adjustment', note: 'Approved adjustment' },
        });
      } else {
        // Reversal — compensate each original commission_credit with a negating entry.
        const credits = await tx.transactionLedgerEntry.findMany({
          where: { transaction_id: adj.transaction_id, entry_type: 'commission_credit' },
          select: { recipient_id: true, amount: true },
        });
        for (const c of credits) {
          await tx.transactionLedgerEntry.create({
            data: { transaction_id: adj.transaction_id, recipient_id: c.recipient_id, amount: c.amount.negated(), entry_type: 'adjustment', note: 'Reversal — compensating entry' },
          });
        }
        // Void any non-settled payouts for this deal.
        await rejectOpenPayouts(tx, adj.transaction_id);
      }

      await tx.ledgerAdjustment.update({ where: { id: adjustmentId }, data: { status: 'approved', approved_by_id: actor.id, resolved_at: new Date() } });
      await tx.auditLog.create({ data: { action: 'admin_override', entity_type: 'ledger_adjustment', entity_id: adjustmentId, actor_id: actor.id, new_value: { status: 'approved', kind: adj.kind }, note: `${adj.kind} approved — compensating ledger written` } });
    });
    revalidatePath('/admin/finance/adjustments');
    return ok({ id: adjustmentId });
  } catch (e) {
    console.error('[approveAdjustment]', e);
    return err('INTERNAL', 'Failed to approve the correction.');
  }
}

export async function rejectAdjustment(adjustmentId: string, reason: string): Promise<ServerActionResult<{ id: string }>> {
  const auth = await authorizeRole('adjustment.decide');
  if (auth.error) return { data: null, error: auth.error };

  const { data: actor } = await getMyProfile();
  if (!actor) return err('UNAUTHORIZED', 'You are not signed in.');
  if (!reason?.trim()) return err('VALIDATION_ERROR', 'A reason is required.');

  const adj = await prisma.ledgerAdjustment.findUnique({ where: { id: adjustmentId }, select: { status: true } });
  if (!adj) return err('NOT_FOUND', 'Correction not found.');
  if (adj.status !== 'pending') return { data: null, error: appError('CONFLICT', 'This correction is no longer pending.') };

  await prisma.ledgerAdjustment.update({ where: { id: adjustmentId }, data: { status: 'rejected', approved_by_id: actor.id, resolved_at: new Date() } });
  await prisma.auditLog.create({ data: { action: 'admin_override', entity_type: 'ledger_adjustment', entity_id: adjustmentId, actor_id: actor.id, new_value: { status: 'rejected', reason: reason.trim() }, note: `Correction rejected: ${reason.trim()}` } });
  revalidatePath('/admin/finance/adjustments');
  return ok({ id: adjustmentId });
}

// ============================================================================
// BANK-STATEMENT RECONCILIATION (pr.web-portal §5.6)
// ============================================================================
//
// City Finance imports a bank statement (CSV, parsed client-side) and the system
// reconciles it against the recorded commission-payment references. Read-only
// analysis — it never mutates records; discrepancies are resolved via the
// adjustment/reversal flow (§5.5).

export interface BankEntry { reference: string; amount: string; date?: string }

export interface ReconciliationResult {
  matched: { reference: string; recipient: string; amount: string }[];
  amountMismatches: { reference: string; recipient: string; bank_amount: string; system_amount: string }[];
  unmatchedBank: { reference: string; amount: string }[];
  unmatchedSystem: { reference: string; recipient: string; amount: string; status: string }[];
  summary: { bank_count: number; matched_count: number; bank_total: string; matched_total: string };
}

export async function reconcileBankStatement(entries: BankEntry[]): Promise<ServerActionResult<ReconciliationResult>> {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  const scope = await resolveFinanceScope();
  if ('error' in scope) return { data: null, error: scope.error };
  const Decimal = (await import('decimal.js')).default;

  // Normalize + dedupe bank references.
  const bank = entries
    .map((e) => ({ reference: (e.reference ?? '').trim(), amount: (e.amount ?? '').trim() }))
    .filter((e) => e.reference && e.amount);
  const bankByRef = new Map(bank.map((e) => [e.reference, e]));

  // System payments that carry a reference in this city.
  const payouts = await prisma.payoutRequest.findMany({
    where: { payment_reference: { not: null }, status: { in: ['payment_submitted', 'settled'] }, transaction: cityWhere(scope.cityId) },
    select: { payment_reference: true, amount: true, status: true, payee: { select: { full_name: true } } },
  });
  const sysByRef = new Map(payouts.map((p) => [p.payment_reference!, p]));

  const matched: ReconciliationResult['matched'] = [];
  const amountMismatches: ReconciliationResult['amountMismatches'] = [];
  const unmatchedBank: ReconciliationResult['unmatchedBank'] = [];
  let matchedTotal = new Decimal(0);
  let bankTotal = new Decimal(0);

  for (const e of bank) {
    let amt: InstanceType<typeof Decimal>;
    try { amt = new Decimal(e.amount.replace(/[, ]/g, '')); } catch { unmatchedBank.push(e); continue; }
    bankTotal = bankTotal.plus(amt);

    const sys = sysByRef.get(e.reference);
    if (!sys) { unmatchedBank.push({ reference: e.reference, amount: amt.toFixed(2) }); continue; }
    if (amt.equals(new Decimal(sys.amount.toString()))) {
      matched.push({ reference: e.reference, recipient: sys.payee.full_name, amount: amt.toFixed(2) });
      matchedTotal = matchedTotal.plus(amt);
    } else {
      amountMismatches.push({ reference: e.reference, recipient: sys.payee.full_name, bank_amount: amt.toFixed(2), system_amount: sys.amount.toString() });
    }
  }

  const unmatchedSystem = payouts
    .filter((p) => !bankByRef.has(p.payment_reference!))
    .map((p) => ({ reference: p.payment_reference!, recipient: p.payee.full_name, amount: p.amount.toString(), status: p.status }));

  return ok({
    matched,
    amountMismatches,
    unmatchedBank,
    unmatchedSystem,
    summary: { bank_count: bank.length, matched_count: matched.length, bank_total: bankTotal.toFixed(2), matched_total: matchedTotal.toFixed(2) },
  });
}
