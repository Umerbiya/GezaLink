/**
 * `billing` — subscription plans (S4.1, spec monetization §5, decision D9).
 *
 * Three seeded rows (`basic`, `pro`, `agency`). Admin edits the terms; the code, the status badge and the products a plan is
 * sold as are fixed by the migration. A quota column that is `null` is TBD (decision Q1) and a plan with one cannot be on sale
 * (`plan_incomplete`, the same rule as the database CHECK `plans_active_needs_terms`).
 *
 * Staff read (Admin and Finance, asked as `payment.confirm`); Admin writes (`plan.manage`).
 * Refusals: `plan_not_found`, `plan_incomplete`, `invalid_plan_name`, `invalid_listing_quota`, `invalid_boost_credits`,
 * `invalid_listing_duration`, `invalid_account_types`, `invalid_sort_order`.
 */

import { DomainError } from '../../core/errors';
import { assertCan, assertCouldAct, type Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';

export type AccountTypeValue = 'individual' | 'agency';

export interface BoostCredits {
  premium: number;
  featured: number;
  refresh: number;
}

export interface Plan {
  id: string;
  code: 'basic' | 'pro' | 'agency';
  name_en: string;
  name_am: string;
  /** `null` = TBD. */
  listing_quota: number | null;
  monthly_boost_credits: BoostCredits | null;
  max_listing_duration_days: number | null;
  analytics: boolean;
  priority_support: boolean;
  /** Fixed by the migration; a badge is never an editor's input. */
  badge: 'pro_member' | 'agency_member' | null;
  allowed_account_types: AccountTypeValue[];
  is_active: boolean;
  sort_order: number;
  updated_at: string;
}

/** Everything an editor may change. A field left out keeps its value; `null` sets a TBD column back to TBD. */
export interface PlanPatch {
  name_en?: string;
  name_am?: string;
  listing_quota?: number | null;
  monthly_boost_credits?: BoostCredits | null;
  max_listing_duration_days?: number | null;
  analytics?: boolean;
  priority_support?: boolean;
  allowed_account_types?: AccountTypeValue[];
  is_active?: boolean;
  sort_order?: number;
}

interface PlanRow extends Omit<Plan, 'updated_at'> {
  updated_at: Date;
}

const COLUMNS = `id, code, name_en, name_am, listing_quota, monthly_boost_credits, max_listing_duration_days, analytics,
  priority_support, badge, allowed_account_types::text[] AS allowed_account_types, is_active, sort_order, updated_at`;

const shape = (r: PlanRow): Plan => ({ ...r, updated_at: r.updated_at.toISOString() });

/** Every plan, in display order. Admin and Finance. */
export async function listPlans(tx: Tx, actor: Actor): Promise<Plan[]> {
  assertCouldAct(actor, 'payment.confirm', 'read the plans');
  const rows = await tx.$queryRawUnsafe<PlanRow[]>(`SELECT ${COLUMNS} FROM public.plans ORDER BY sort_order, code`);
  return rows.map(shape);
}

const ACCOUNT_TYPES: readonly AccountTypeValue[] = ['individual', 'agency'];
const isCount = (n: unknown, min: number, max: number): n is number => typeof n === 'number' && Number.isInteger(n) && n >= min && n <= max;

function checkName(v: string): string {
  const t = typeof v === 'string' ? v.trim() : '';
  if (t === '' || t.length > 60) throw new DomainError('invalid_plan_name');
  return t;
}

function checkCredits(v: BoostCredits): BoostCredits {
  const keys = v && typeof v === 'object' ? Object.keys(v).sort() : [];
  if (keys.join(',') !== 'featured,premium,refresh') throw new DomainError('invalid_boost_credits');
  for (const k of keys) if (!isCount((v as unknown as Record<string, unknown>)[k], 0, 9999)) throw new DomainError('invalid_boost_credits');
  return { premium: v.premium, featured: v.featured, refresh: v.refresh };
}

/** Edits a plan's terms. Merges `patch` over the stored row, validates the result, writes it in one statement. */
export async function updatePlan(tx: Tx, actor: Actor, input: { id: string; patch: PlanPatch }): Promise<Plan> {
  assertCan(actor, 'plan.manage');
  const rows = await tx.$queryRawUnsafe<PlanRow[]>(`SELECT ${COLUMNS} FROM public.plans WHERE id = $1::uuid`, input.id);
  const current = rows[0];
  if (!current) throw new DomainError('plan_not_found');
  const p = input.patch;

  const next = {
    name_en: p.name_en === undefined ? current.name_en : checkName(p.name_en),
    name_am: p.name_am === undefined ? current.name_am : checkName(p.name_am),
    listing_quota: p.listing_quota === undefined ? current.listing_quota : p.listing_quota,
    monthly_boost_credits: p.monthly_boost_credits === undefined ? current.monthly_boost_credits : p.monthly_boost_credits,
    max_listing_duration_days: p.max_listing_duration_days === undefined ? current.max_listing_duration_days : p.max_listing_duration_days,
    analytics: p.analytics ?? current.analytics,
    priority_support: p.priority_support ?? current.priority_support,
    allowed_account_types: p.allowed_account_types ?? current.allowed_account_types,
    is_active: p.is_active ?? current.is_active,
    sort_order: p.sort_order ?? current.sort_order,
  };

  if (next.listing_quota !== null && !isCount(next.listing_quota, 0, 100000)) throw new DomainError('invalid_listing_quota');
  if (next.monthly_boost_credits !== null) next.monthly_boost_credits = checkCredits(next.monthly_boost_credits);
  if (next.max_listing_duration_days !== null && !isCount(next.max_listing_duration_days, 1, 366)) throw new DomainError('invalid_listing_duration');
  const types = new Set(next.allowed_account_types);
  if (types.size === 0 || [...types].some((t) => !ACCOUNT_TYPES.includes(t))) throw new DomainError('invalid_account_types');
  next.allowed_account_types = [...types].sort();
  if (!isCount(next.sort_order, 0, 10000)) throw new DomainError('invalid_sort_order');
  if (next.is_active && (next.listing_quota === null || next.monthly_boost_credits === null || next.max_listing_duration_days === null)) {
    throw new DomainError('plan_incomplete');
  }

  const credits = next.monthly_boost_credits === null ? null : JSON.stringify(next.monthly_boost_credits);
  const updated = await tx.$queryRawUnsafe<PlanRow[]>(
    `UPDATE public.plans SET name_en = $2, name_am = $3, listing_quota = $4::int, monthly_boost_credits = $5::jsonb,
            max_listing_duration_days = $6::int, analytics = $7, priority_support = $8,
            allowed_account_types = $9::text[]::"AccountType"[], is_active = $10, sort_order = $11::int
      WHERE id = $1::uuid
      RETURNING ${COLUMNS}`,
    input.id, next.name_en, next.name_am, next.listing_quota, credits, next.max_listing_duration_days,
    next.analytics, next.priority_support, next.allowed_account_types, next.is_active, next.sort_order,
  );
  if (updated.length === 0) throw new DomainError('plan_not_found');
  return shape(updated[0]!);
}
