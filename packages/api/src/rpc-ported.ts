/**
 * Phase 12 §15.2 — RPCs ported from Postgres `SECURITY DEFINER` functions to
 * native Prisma, domain by domain (docs/api/migration-to-rest-api.md §15.2's
 * suggested order starts here: "Read-only, no authorization logic").
 *
 * The SQL function is **not** deleted when an entry is added here — the plan's
 * own sequence is "implement the Prisma handler, run both paths against the
 * same input and diff, flip a feature flag, delete the SQL function, drop its
 * grants." `isRpcPorted` is the flag: `apps/api/src/routes/v1/rpc-routes.ts`
 * checks it per request and falls back to `callRpcAs` (the SQL path) when a
 * name isn't listed in `RPC_PRISMA_PORTS`, so this can ship dormant, get
 * diffed against the SQL path in `__tests__/rpc-prisma-ports.test.ts`, and only
 * then get turned on — in any one environment, independently of the others.
 *
 * ---------------------------------------------------------------------------
 * Why these three read with a bare `prisma` call, not `withUser()`
 * ---------------------------------------------------------------------------
 * CLAUDE.md's rule for `apps/api` is "never call prisma directly from a
 * request path" — a bare call runs as `service_role`, which is `BYPASSRLS`,
 * and that is normally the exact silent-over-broad-result bug the rule exists
 * to prevent. These three are the documented exception, for a reason specific
 * to them: `cities`, `boost_packages` and `boost_bank_accounts` all have RLS
 * **enabled with zero policies** and no grant to `anon`/`authenticated` either
 * (checked against `infra/postgres/extracted/policies.sql` and
 * `grants-table.sql`) — that is *why* the Postgres functions reading them were
 * `SECURITY DEFINER` in the first place: nothing but the function owner (or
 * `service_role`) could read these tables at all. `offers` does have a policy
 * (`offers_participant_select`, scoped to `tenant_id = auth.uid()` or the
 * listing's own broker/owner), and it is deliberately narrower than what
 * `get_public_offer_counts` returns: that RPC's whole purpose is to show an
 * aggregate negotiation count to *any* guest, participant or not.
 *
 * Running these through `withUser()`'s `authenticated`/`anon` impersonation
 * would therefore reproduce the exact failure mode it exists to prevent, just
 * inverted — RLS would deny the scoped role and these would start returning
 * empty results with no error, for every caller. So they run at the pool's
 * default role (`service_role` — see `packages/database/src/client.ts`),
 * which is the same privilege level `SECURITY DEFINER` ran the original
 * functions at. This is a narrow, audited exception, not a template for the
 * next port: a route with any per-user scoping in its SQL body belongs behind
 * `withUser()`, full stop.
 */

import { prisma } from '@Gezalink/database';

import type { RpcArg, RpcResult } from './rpc-core';

export const PORTED_RPC_NAMES = ['list_cities', 'get_boost_options', 'get_public_offer_counts'] as const;
export type PortedRpcName = (typeof PORTED_RPC_NAMES)[number];

/**
 * `RPC_PRISMA_PORTS` is a comma-separated allow-list, unset by default — same
 * convention as `REDIS_URL`/Upstash elsewhere in this codebase: absent means
 * off, never a crash. Each name is flipped independently once its parity test
 * has run against that environment's own database.
 */
export function isRpcPorted(name: string): name is PortedRpcName {
  const enabled = (process.env.RPC_PRISMA_PORTS ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  return (PORTED_RPC_NAMES as readonly string[]).includes(name) && enabled.includes(name);
}

/** `bindArgs` wraps a typed argument as `{ value, cast }`; unwrap either shape. */
function argValue(arg: RpcArg | undefined): unknown {
  if (typeof arg === 'object' && arg !== null && 'cast' in arg && 'value' in arg) {
    return (arg as { value: unknown }).value;
  }
  return arg;
}

async function listCitiesPorted(): Promise<RpcResult<Array<{ id: string; name: string }>>> {
  const rows = await prisma.city.findMany({
    where: { is_active: true },
    orderBy: { name: 'asc' },
    select: { id: true, name: true },
  });
  return { data: rows, error: null };
}

async function getBoostOptionsPorted(): Promise<
  RpcResult<{
    packages: Array<{ id: string; label: string; duration_days: number; price_etb: string }>;
    banks: Array<{ id: string; bank_name: string; account_name: string; account_number: string }>;
  }>
> {
  const [packages, banks] = await Promise.all([
    prisma.boostPackage.findMany({
      where: { is_active: true },
      orderBy: { sort_order: 'asc' },
      select: { id: true, label: true, duration_days: true, price_etb: true },
    }),
    prisma.boostBankAccount.findMany({
      where: { is_active: true },
      orderBy: { sort_order: 'asc' },
      select: { id: true, bank_name: true, account_name: true, account_number: true },
    }),
  ]);

  return {
    data: {
      packages: packages.map((p) => ({
        id: p.id,
        label: p.label,
        duration_days: p.duration_days,
        // `boost_packages.price_etb` is `numeric(15,2)` — Postgres's `::text`
        // cast always renders the declared scale ("500.00"), while
        // `Decimal#toString()` strips trailing zeros ("500"). `toFixed(2)`
        // is what actually matches; caught by rpc-prisma-ports.test.ts.
        price_etb: p.price_etb.toFixed(2),
      })),
      banks: banks.map((b) => ({
        id: b.id,
        bank_name: b.bank_name,
        account_name: b.account_name,
        account_number: b.account_number,
      })),
    },
    error: null,
  };
}

/**
 * Mirrors the SQL aggregate exactly: a listing with zero matching offers is
 * absent from the result, not a zero-count row — `GROUP BY` after the
 * `status IN (...)` filter never produces one.
 */
async function getPublicOfferCountsPorted(
  listingIds: string[],
): Promise<RpcResult<Array<{ listing_id: string; offer_count: number }>>> {
  if (listingIds.length === 0) return { data: [], error: null };

  const grouped = await prisma.offer.groupBy({
    by: ['listing_id'],
    where: { listing_id: { in: listingIds }, status: { in: ['awaiting_owner', 'awaiting_tenant'] } },
    _count: { _all: true },
  });

  return {
    data: grouped.map((g) => ({ listing_id: g.listing_id, offer_count: g._count._all })),
    error: null,
  };
}

export async function callPortedRpc(
  name: PortedRpcName,
  args: Record<string, RpcArg>,
): Promise<RpcResult<unknown>> {
  switch (name) {
    case 'list_cities':
      return listCitiesPorted();
    case 'get_boost_options':
      return getBoostOptionsPorted();
    case 'get_public_offer_counts':
      return getPublicOfferCountsPorted((argValue(args.p_listing_ids) as string[] | undefined) ?? []);
  }
}
