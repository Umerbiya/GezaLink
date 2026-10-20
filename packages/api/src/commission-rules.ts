'use server';

import Decimal from 'decimal.js';
import {
  prisma,
  Prisma,
  type ContractType,
  type ListingSource,
  type CommissionRule as CommissionRuleRow,
} from '@Gezalink/database';
import { revalidatePath } from 'next/cache';

import { appError, ok, err, type ServerActionResult } from './errors';
import { getMyProfile } from './profile';
import { blockedWriteError } from './write-guard';
import { authorizeFor } from './domain/authorize';

/**
 * Versioned commission-rule administration (pr.web-portal §1.4).
 *
 * Rules are versioned by effective_from; editing a scope closes the current open
 * rule and inserts a new one, so a Deal can freeze the rule effective at its
 * close time. getEffectiveCommissionRule is the resolver the deal-close/verify
 * phases (P7/P11) use to pick + freeze the correct rule — the sole live source
 * for commission math (the legacy CommissionSetting model has been deleted).
 */

export interface CommissionRuleDTO {
  id: string;
  city_id: string | null;
  contract_type: ContractType;
  listing_source: ListingSource;
  total_commission_pct: string;
  company_pct: string;
  city_pct: string;
  subcity_pct: string;
  broker_pct: string;
  effective_from: Date;
  effective_to: Date | null;
  created_by_id: string;
  created_at: Date;
}

function serialize(r: CommissionRuleRow): CommissionRuleDTO {
  return {
    id: r.id,
    city_id: r.city_id,
    contract_type: r.contract_type,
    listing_source: r.listing_source,
    total_commission_pct: r.total_commission_pct.toString(),
    company_pct: r.company_pct.toString(),
    city_pct: r.city_pct.toString(),
    subcity_pct: r.subcity_pct.toString(),
    broker_pct: r.broker_pct.toString(),
    effective_from: r.effective_from,
    effective_to: r.effective_to,
    created_by_id: r.created_by_id,
    created_at: r.created_at,
  };
}

/**
 * Resolve the commission rule effective for a scope at a point in time.
 * Prefers a city-specific rule; falls back to the platform default (city_id NULL).
 * A rule covers `at` when effective_from <= at AND (effective_to IS NULL OR effective_to > at).
 */
export async function getEffectiveCommissionRule(
  cityId: string | null,
  contractType: ContractType,
  listingSource: ListingSource,
  at: Date = new Date(),
): Promise<ServerActionResult<CommissionRuleDTO>> {
  const covering = (city: string | null) => ({
    city_id: city,
    contract_type: contractType,
    listing_source: listingSource,
    effective_from: { lte: at },
    OR: [{ effective_to: null }, { effective_to: { gt: at } }],
  });

  try {
    const cityRule = cityId
      ? await prisma.commissionRule.findFirst({
          where: covering(cityId),
          orderBy: { effective_from: 'desc' },
        })
      : null;

    const rule =
      cityRule ??
      (await prisma.commissionRule.findFirst({
        where: covering(null),
        orderBy: { effective_from: 'desc' },
      }));

    if (!rule) {
      return { data: null, error: appError('NOT_FOUND', 'No effective commission rule for this scope.') };
    }
    return ok(serialize(rule));
  } catch (e) {
    console.error('[getEffectiveCommissionRule]', e);
    return err('INTERNAL', 'Failed to resolve commission rule.');
  }
}

/** List commission rules (all versions), newest first. Super Admin only. */
export async function getCommissionRules(filters?: {
  cityId?: string | null;
  contractType?: ContractType;
  listingSource?: ListingSource;
  activeOnly?: boolean;
}): Promise<ServerActionResult<CommissionRuleDTO[]>> {
  const { data: actor } = await getMyProfile();
  if (!actor || actor.role !== 'super_admin') return err('UNAUTHORIZED', 'Super Admin only.');

  try {
    const rows = await prisma.commissionRule.findMany({
      where: {
        ...(filters?.cityId !== undefined ? { city_id: filters.cityId } : {}),
        ...(filters?.contractType ? { contract_type: filters.contractType } : {}),
        ...(filters?.listingSource ? { listing_source: filters.listingSource } : {}),
        ...(filters?.activeOnly ? { effective_to: null } : {}),
      },
      orderBy: [{ effective_from: 'desc' }, { listing_source: 'asc' }],
    });
    return ok(rows.map(serialize));
  } catch (e) {
    console.error('[getCommissionRules]', e);
    return err('INTERNAL', 'Failed to load commission rules.');
  }
}

export interface CreateCommissionRuleInput {
  cityId?: string | null;
  contractType: ContractType;
  listingSource: ListingSource;
  /** Fraction of closing price that is commission, e.g. "0.05". */
  totalCommissionPct: string;
  /** Split fractions — must sum to exactly 1. */
  companyPct: string;
  cityPct: string;
  subcityPct: string;
  brokerPct: string;
}

/**
 * Create a new commission-rule version for a scope. Closes the current open rule
 * (effective_to = new effective_from) and inserts the new one in one transaction.
 * Validates the split sums to 1.0 and the total is within (0, 1]. Super Admin only.
 */
export async function createCommissionRule(
  input: CreateCommissionRuleInput,
): Promise<ServerActionResult<CommissionRuleDTO>> {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  const auth = await authorizeFor('commission_rule.manage');
  if (auth.error) return { data: null, error: auth.error };
  const actor = auth.data;

  const total = new Decimal(input.totalCommissionPct || '0');
  const company = new Decimal(input.companyPct || '0');
  const city = new Decimal(input.cityPct || '0');
  const subcity = new Decimal(input.subcityPct || '0');
  const broker = new Decimal(input.brokerPct || '0');

  if (total.lte(0) || total.gt(1)) {
    return err('VALIDATION_ERROR', 'Total commission must be a fraction between 0 and 1 (e.g. 0.05 = 5%).');
  }
  const split = company.plus(city).plus(subcity).plus(broker);
  if (!split.equals(1)) {
    return err('VALIDATION_ERROR', `Split fractions must sum to exactly 1.0000 (got ${split.toFixed(4)}).`);
  }

  const cityId = input.cityId ?? null;
  const now = new Date();

  try {
    const created = await prisma.$transaction(async (tx) => {
      // Close the currently-open rule for this exact scope, if any.
      await tx.commissionRule.updateMany({
        where: {
          city_id: cityId,
          contract_type: input.contractType,
          listing_source: input.listingSource,
          effective_to: null,
        },
        data: { effective_to: now },
      });

      const row = await tx.commissionRule.create({
        data: {
          city_id: cityId,
          contract_type: input.contractType,
          listing_source: input.listingSource,
          total_commission_pct: total.toFixed(4),
          company_pct: company.toFixed(4),
          city_pct: city.toFixed(4),
          subcity_pct: subcity.toFixed(4),
          broker_pct: broker.toFixed(4),
          effective_from: now,
          created_by_id: actor.id,
        },
      });

      await tx.auditLog.create({
        data: {
          action: 'admin_override',
          entity_type: 'commission_rule',
          entity_id: row.id,
          actor_id: actor.id,
          new_value: {
            city_id: cityId,
            contract_type: input.contractType,
            listing_source: input.listingSource,
            total_commission_pct: total.toFixed(4),
            company_pct: company.toFixed(4),
            city_pct: city.toFixed(4),
            subcity_pct: subcity.toFixed(4),
            broker_pct: broker.toFixed(4),
          },
          note: `Created commission rule for ${cityId ?? 'platform default'} / ${input.contractType} / ${input.listingSource}`,
        },
      });

      return row;
    });

    revalidatePath('/admin/commission');
    return ok(serialize(created));
  } catch (e) {
    console.error('[createCommissionRule]', e);
    return err('INTERNAL', 'Failed to create commission rule.');
  }
}

// ============================================================================
// COMMISSION-OVERRIDE PROPOSALS (pr.web-portal §2.10)
// ----------------------------------------------------------------------------
// City Admin proposes a city-scoped override; Super Admin approves (publishes a
// versioned CommissionRule) or rejects. Reuses the same validation + versioning
// as createCommissionRule.
// ============================================================================

export interface CommissionProposalDTO {
  id: string;
  city_id: string;
  city_name: string;
  contract_type: string;
  listing_source: string;
  total_commission_pct: string;
  company_pct: string;
  city_pct: string;
  subcity_pct: string;
  broker_pct: string;
  reason: string | null;
  status: string;
  proposed_by_id: string;
  proposed_by_name: string;
  review_note: string | null;
  reviewed_at: Date | null;
  published_rule_id: string | null;
  created_at: Date;
}

function serializeProposal(
  r: {
    id: string; city_id: string; contract_type: string; listing_source: string;
    total_commission_pct: { toString(): string }; company_pct: { toString(): string };
    city_pct: { toString(): string }; subcity_pct: { toString(): string }; broker_pct: { toString(): string };
    reason: string | null; status: string; proposed_by_id: string; review_note: string | null;
    reviewed_at: Date | null; published_rule_id: string | null; created_at: Date;
  },
  cityNames: Map<string, string>,
  proposerNames: Map<string, string>,
): CommissionProposalDTO {
  return {
    id: r.id,
    city_id: r.city_id,
    city_name: cityNames.get(r.city_id) ?? 'Unknown city',
    contract_type: r.contract_type,
    listing_source: r.listing_source,
    total_commission_pct: r.total_commission_pct.toString(),
    company_pct: r.company_pct.toString(),
    city_pct: r.city_pct.toString(),
    subcity_pct: r.subcity_pct.toString(),
    broker_pct: r.broker_pct.toString(),
    reason: r.reason,
    status: r.status,
    proposed_by_id: r.proposed_by_id,
    proposed_by_name: proposerNames.get(r.proposed_by_id) ?? 'Unknown',
    review_note: r.review_note,
    reviewed_at: r.reviewed_at,
    published_rule_id: r.published_rule_id,
    created_at: r.created_at,
  };
}

/** Validate the total (0,1] + split fractions summing to 1. Returns typed decimals or an error. */
function validateSplit(input: {
  totalCommissionPct: string; companyPct: string; cityPct: string; subcityPct: string; brokerPct: string;
}) {
  const total = new Decimal(input.totalCommissionPct || '0');
  const company = new Decimal(input.companyPct || '0');
  const city = new Decimal(input.cityPct || '0');
  const subcity = new Decimal(input.subcityPct || '0');
  const broker = new Decimal(input.brokerPct || '0');
  if (total.lte(0) || total.gt(1)) {
    return { error: appError('VALIDATION_ERROR', 'Total commission must be a fraction between 0 and 1 (e.g. 0.05 = 5%).') };
  }
  const sum = company.plus(city).plus(subcity).plus(broker);
  if (!sum.equals(1)) {
    return { error: appError('VALIDATION_ERROR', `Split fractions must sum to exactly 1.0000 (got ${sum.toFixed(4)}).`) };
  }
  return { total, company, city, subcity, broker, error: null as null };
}

export interface ProposeCommissionOverrideInput {
  contractType: ContractType;
  listingSource: ListingSource;
  totalCommissionPct: string;
  companyPct: string;
  cityPct: string;
  subcityPct: string;
  brokerPct: string;
  reason?: string;
}

/** City Admin proposes a commission override for their own city. */
export async function proposeCommissionOverride(
  input: ProposeCommissionOverrideInput,
): Promise<ServerActionResult<CommissionProposalDTO>> {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  const auth = await authorizeFor('commission_rule.propose');
  if (auth.error) return { data: null, error: auth.error };
  const actor = auth.data;

  const ca = await prisma.cityAdminProfile.findUnique({ where: { id: actor.id }, select: { assigned_city_id: true } });
  if (!ca?.assigned_city_id) return err('FORBIDDEN', 'You are not assigned to a city.');

  const v = validateSplit(input);
  if (v.error) return { data: null, error: v.error };

  try {
    const row = await prisma.commissionRuleProposal.create({
      data: {
        city_id: ca.assigned_city_id,
        contract_type: input.contractType,
        listing_source: input.listingSource,
        total_commission_pct: v.total.toFixed(4),
        company_pct: v.company.toFixed(4),
        city_pct: v.city.toFixed(4),
        subcity_pct: v.subcity.toFixed(4),
        broker_pct: v.broker.toFixed(4),
        reason: input.reason ?? null,
        proposed_by_id: actor.id,
      },
    });
    await prisma.auditLog.create({
      data: {
        action: 'admin_override',
        entity_type: 'commission_rule',
        entity_id: row.id,
        actor_id: actor.id,
        new_value: { proposal: true, city_id: ca.assigned_city_id, contract_type: input.contractType, listing_source: input.listingSource } as Prisma.InputJsonValue,
        note: 'City Admin proposed a commission override (pending Super Admin review)',
      },
    });
    revalidatePath('/admin/commission/proposals');
    const city = await prisma.city.findUnique({ where: { id: ca.assigned_city_id }, select: { name: true } });
    return ok(serializeProposal(
      row,
      new Map([[ca.assigned_city_id, city?.name ?? 'Unknown city']]),
      new Map([[actor.id, (await getMyProfile()).data?.full_name ?? 'Unknown']]),
    ));
  } catch (e) {
    console.error('[proposeCommissionOverride]', e);
    return err('INTERNAL', 'Failed to submit proposal.');
  }
}

/** List proposals. Super Admin sees all (optionally by status); City Admin sees their city's. */
export async function getCommissionProposals(status?: 'pending' | 'approved' | 'rejected'): Promise<ServerActionResult<CommissionProposalDTO[]>> {
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'city_admin'].includes(actor.role)) return err('FORBIDDEN', 'Admins only.');

  let cityScope: string | undefined;
  if (actor.role === 'city_admin') {
    const ca = await prisma.cityAdminProfile.findUnique({ where: { id: actor.id }, select: { assigned_city_id: true } });
    // No assigned city → nothing to show. Return empty rather than filtering on
    // a non-UUID sentinel (which Postgres rejects on the UUID city_id column).
    if (!ca?.assigned_city_id) return ok([]);
    cityScope = ca.assigned_city_id;
  }

  try {
    const rows = await prisma.commissionRuleProposal.findMany({
      where: { ...(status ? { status } : {}), ...(cityScope ? { city_id: cityScope } : {}) },
      orderBy: { created_at: 'desc' },
    });

    const cityIds = [...new Set(rows.map((r) => r.city_id))];
    const proposerIds = [...new Set(rows.map((r) => r.proposed_by_id))];
    const [cities, proposers] = await Promise.all([
      cityIds.length ? prisma.city.findMany({ where: { id: { in: cityIds } }, select: { id: true, name: true } }) : Promise.resolve([]),
      proposerIds.length ? prisma.profile.findMany({ where: { id: { in: proposerIds } }, select: { id: true, full_name: true } }) : Promise.resolve([]),
    ]);
    const cityNames = new Map(cities.map((c) => [c.id, c.name]));
    const proposerNames = new Map(proposers.map((p) => [p.id, p.full_name]));

    return ok(rows.map((r) => serializeProposal(r, cityNames, proposerNames)));
  } catch (e) {
    console.error('[getCommissionProposals]', e);
    return err('INTERNAL', 'Failed to load proposals.');
  }
}

/** Super Admin approves a pending proposal → publishes a new versioned CommissionRule. */
export async function approveCommissionProposal(proposalId: string): Promise<ServerActionResult<{ ruleId: string }>> {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  const auth = await authorizeFor('commission_rule.manage');
  if (auth.error) return { data: null, error: auth.error };
  const actor = auth.data;

  const proposal = await prisma.commissionRuleProposal.findUnique({ where: { id: proposalId } });
  if (!proposal) return err('NOT_FOUND', 'Proposal not found.');
  if (proposal.status !== 'pending') return { data: null, error: appError('CONFLICT', 'This proposal was already reviewed.') };

  const now = new Date();
  try {
    const ruleId = await prisma.$transaction(async (tx) => {
      // Close the currently-open rule for this exact scope, then insert the new version.
      await tx.commissionRule.updateMany({
        where: {
          city_id: proposal.city_id,
          contract_type: proposal.contract_type as ContractType,
          listing_source: proposal.listing_source as ListingSource,
          effective_to: null,
        },
        data: { effective_to: now },
      });

      const rule = await tx.commissionRule.create({
        data: {
          city_id: proposal.city_id,
          contract_type: proposal.contract_type as ContractType,
          listing_source: proposal.listing_source as ListingSource,
          total_commission_pct: proposal.total_commission_pct,
          company_pct: proposal.company_pct,
          city_pct: proposal.city_pct,
          subcity_pct: proposal.subcity_pct,
          broker_pct: proposal.broker_pct,
          effective_from: now,
          created_by_id: actor.id,
        },
      });

      await tx.commissionRuleProposal.update({
        where: { id: proposalId },
        data: { status: 'approved', reviewed_by_id: actor.id, reviewed_at: now, published_rule_id: rule.id },
      });

      await tx.auditLog.create({
        data: {
          action: 'admin_override',
          entity_type: 'commission_rule',
          entity_id: rule.id,
          actor_id: actor.id,
          new_value: { from_proposal: proposalId, city_id: proposal.city_id } as Prisma.InputJsonValue,
          note: 'Approved City Admin commission-override proposal → published rule',
        },
      });

      return rule.id;
    });

    revalidatePath('/admin/commission');
    revalidatePath('/admin/commission/proposals');
    return ok({ ruleId });
  } catch (e) {
    console.error('[approveCommissionProposal]', e);
    return err('INTERNAL', 'Failed to approve proposal.');
  }
}

/** Super Admin rejects a pending proposal with a note. */
export async function rejectCommissionProposal(proposalId: string, note: string): Promise<ServerActionResult<{ id: string }>> {
  const blocked = await blockedWriteError();
  if (blocked) return blocked;

  const auth = await authorizeFor('commission_rule.manage');
  if (auth.error) return { data: null, error: auth.error };
  const actor = auth.data;
  if (!note?.trim()) return err('VALIDATION_ERROR', 'A rejection note is required.');

  const proposal = await prisma.commissionRuleProposal.findUnique({ where: { id: proposalId }, select: { status: true } });
  if (!proposal) return err('NOT_FOUND', 'Proposal not found.');
  if (proposal.status !== 'pending') return { data: null, error: appError('CONFLICT', 'This proposal was already reviewed.') };

  try {
    await prisma.commissionRuleProposal.update({
      where: { id: proposalId },
      data: { status: 'rejected', reviewed_by_id: actor.id, reviewed_at: new Date(), review_note: note.trim() },
    });
    await prisma.auditLog.create({
      data: {
        action: 'admin_override',
        entity_type: 'commission_rule',
        entity_id: proposalId,
        actor_id: actor.id,
        note: `Rejected commission-override proposal: ${note.trim()}`,
      },
    });
    revalidatePath('/admin/commission/proposals');
    return ok({ id: proposalId });
  } catch (e) {
    console.error('[rejectCommissionProposal]', e);
    return err('INTERNAL', 'Failed to reject proposal.');
  }
}
