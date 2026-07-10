'use server';

import Decimal from 'decimal.js';
import {
  prisma,
  type ContractType,
  type ListingSource,
  type CommissionRule as CommissionRuleRow,
} from '@Gezalink/database';
import { revalidatePath } from 'next/cache';

import { appError, ok, err, type ServerActionResult } from './errors';
import { getMyProfile } from './profile';

/**
 * Versioned commission-rule administration (pr.web-portal §1.4).
 *
 * Rules are versioned by effective_from; editing a scope closes the current open
 * rule and inserts a new one, so a Deal can freeze the rule effective at its
 * close time. getEffectiveCommissionRule is the resolver the deal-close/verify
 * phases (P7/P11) use to pick + freeze the correct rule. The legacy
 * CommissionSetting remains the live source until that switch lands.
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
  const { data: actor } = await getMyProfile();
  if (!actor || actor.role !== 'super_admin') return err('UNAUTHORIZED', 'Super Admin only.');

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

    revalidatePath('/dashboard/commission');
    return ok(serialize(created));
  } catch (e) {
    console.error('[createCommissionRule]', e);
    return err('INTERNAL', 'Failed to create commission rule.');
  }
}
