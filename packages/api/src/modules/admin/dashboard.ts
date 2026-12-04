/**
 * `admin` — the dashboard's counts (S6.1, stage 6 plan: "role-aware dashboard tiles").
 *
 * One read, shaped by the caller's role, over four staff-only SQL functions (migration `20261211100000_v2_admin_console`, each starting
 * with `_require_staff` for the roles that may see it, so a role that asks for a section it does not hold is refused by the database
 * as well as here):
 *
 *   moderation    Admin, Moderator   queue depths, those past the SLA, the oldest wait    (matrix key `listing.approve`)
 *   payments      Admin, Finance     receipts waiting, past the SLA, revenue today / month (`payment.confirm`)
 *   monetization  Admin, Finance     live boosts, subscriptions by plan, the funnel       (`report.revenue`)
 *   platform      every staff role   live listings, new listings and members             (`audit.read`, which every staff role holds
 *                                    at some scope; it is the "is staff" test here, not a grant to read the audit log)
 *
 * A section the role does not hold is `null`, never a zero, so the page cannot show an empty tile where a person was never meant to look.
 * A suspended staff member keeps reads (the matrix says so), so the dashboard still loads for them behind the banner.
 */

import { assertCouldAct, couldAct, type Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';
import { FUNNEL_DAYS, MODERATION_SLA_HOURS, PAYMENT_SLA_HOURS, VERIFICATION_SLA_HOURS } from './rules';

export interface ModerationTiles {
  listings_pending: number;
  listings_breached: number;
  listings_oldest_minutes: number | null;
  spot_checks_open: number;
  reports_open: number;
  verifications_pending: number;
  verifications_breached: number;
  verifications_oldest_minutes: number | null;
}

export interface PaymentTiles {
  receipts_waiting: number;
  receipts_breached: number;
  receipts_oldest_minutes: number | null;
  awaiting_payment_orders: number;
  revenue_today: { orders: number; total: string };
  revenue_month: { orders: number; total: string };
}

export interface PlatformTiles {
  listings_active: number;
  listings_new_today: number;
  listings_new_7d: number;
  users_new_today: number;
  users_new_7d: number;
}

export interface MonetizationTiles {
  boosts_live: { premium: number; featured: number };
  boosts_scheduled: number;
  subscriptions: {
    active: number;
    past_due: number;
    by_plan: { code: string; name: string; active: number; past_due: number }[];
  };
  funnel: {
    days: number;
    /** Listings created in the window. */
    drafts: number;
    /** Of those, the ones that hold a listing slot (paid, a subscription's, or the free window's grant). */
    slot: number;
    /** Of those, the slots that were paid for (an order, a subscription, or a credit from one). */
    paid_slot: number;
    /** Of those, the ones that went live at least once. */
    live: number;
  };
}

export interface AdminDashboard {
  moderation: ModerationTiles | null;
  payments: PaymentTiles | null;
  monetization: MonetizationTiles | null;
  platform: PlatformTiles;
  sla: { moderation_hours: number; verification_hours: number; payment_hours: number };
  generated_at: string;
}

async function json<T>(rows: { v: T }[]): Promise<T> {
  const v = rows[0]?.v;
  if (v === undefined || v === null) throw new Error('dashboard_unavailable');
  return v;
}

export async function getAdminDashboard(tx: Tx, actor: Actor): Promise<AdminDashboard> {
  assertCouldAct(actor, 'audit.read');

  const moderation = couldAct(actor, 'listing.approve')
    ? await tx.$queryRaw<{ v: ModerationTiles }[]>`SELECT public._dash_moderation(${MODERATION_SLA_HOURS}::int, ${VERIFICATION_SLA_HOURS}::int) AS v`.then(json)
    : null;
  const payments = couldAct(actor, 'payment.confirm')
    ? await tx.$queryRaw<{ v: PaymentTiles }[]>`SELECT public._dash_payments(${PAYMENT_SLA_HOURS}::int) AS v`.then(json)
    : null;
  const monetization = couldAct(actor, 'report.revenue')
    ? await tx.$queryRaw<{ v: MonetizationTiles }[]>`SELECT public._dash_monetization(${FUNNEL_DAYS}::int) AS v`.then(json)
    : null;
  const platform = await tx.$queryRaw<{ v: PlatformTiles }[]>`SELECT public._dash_platform() AS v`.then(json);

  return {
    moderation,
    payments,
    monetization,
    platform,
    sla: { moderation_hours: MODERATION_SLA_HOURS, verification_hours: VERIFICATION_SLA_HOURS, payment_hours: PAYMENT_SLA_HOURS },
    generated_at: new Date().toISOString(),
  };
}
