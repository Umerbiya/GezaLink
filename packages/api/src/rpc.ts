/**
 * The RPC bridge, portal side: calling a Postgres function *as the signed-in user*.
 *
 * ---------------------------------------------------------------------------
 * Why this is in Phase 2 and not Phase 3
 * ---------------------------------------------------------------------------
 * The plan's §2.5 says of `createClient()`: "it leaked the Supabase client
 * type. Audit its callers first; each one wants either `getServerSession()` or
 * prisma directly."  The audit says otherwise. Of its 14 call sites, ten are
 * `supabase.rpc(...)` — `submit_offer`, `respond_offer`, `withdraw_offer`,
 * `report_fall_through`, `get_my_offers`, `get_offer_thread`,
 * `get_offer_contact`, `get_public_offer_counts`, `submit_offer_on_behalf`,
 * `respond_offer_on_behalf`. Every one of them is a SECURITY DEFINER function
 * that authorizes the caller internally via `auth.uid()`, and the *only* reason
 * a session-bound Supabase client was used rather than the admin client is that
 * it forwards the user's JWT so `auth.uid()` resolves.
 *
 * Those calls want neither `getServerSession()` nor "prisma directly". They want
 * the thing the plan schedules for Phase 3.2 — `SET LOCAL` + `SELECT fn(...)`
 * over Prisma. And they cannot wait for Phase 3, because the moment Supabase
 * Auth stops issuing cookies these clients carry no JWT, `auth.uid()` returns
 * NULL, and every one of those functions starts refusing — or worse, for the
 * read paths, returning an empty result. That is the silent-authorization-break
 * failure mode this migration has hit at every phase so far, so the bridge lands
 * here, with the phase that would otherwise introduce the break.
 *
 * ---------------------------------------------------------------------------
 * What Phase 3 changed about this file, and what it did not
 * ---------------------------------------------------------------------------
 * The **mechanism** moved to `./rpc-core.ts` so the Fastify service can share it
 * (plan §3.2, and §2.9's "reuse it rather than writing a second one"). What stayed
 * here is the one thing that cannot be shared: resolving the caller from
 * `next/headers` via `getServerSession()`.
 *
 * The exported surface is **unchanged** — `callRpc(name, args, options)` with the
 * same `RpcResult`, the same `RpcArg` casts, the same `allowAnonymous` and
 * `returnsSet` options — because ten call sites depend on it and this refactor
 * should not be visible to any of them. Read `./rpc-core.ts` for why each line of
 * the mechanism is load-bearing.
 */

import { getServerSession } from './auth';
import {
  callRpcAs,
  extractPgMessage,
  type RpcArg,
  type RpcCallOptions,
  type RpcIdentity,
  type RpcResult,
} from './rpc-core';

export { extractPgMessage };
export type { RpcArg, RpcResult, RpcIdentity };

type CallRpcOptions = RpcCallOptions & {
  /**
   * Run as `anon` with no `sub` claim. For the handful of functions that are
   * legitimately callable by a guest (`get_public_offer_counts`,
   * `create_contact_attempt`). Defaults to false — requiring a session is the
   * safe default, and a missing session then fails closed.
   */
  allowAnonymous?: boolean;
};

/**
 * Call a `public.<name>(...)` function with `auth.uid()` set to the current user.
 *
 * Identity comes from the Next request scope. Everything else — the transaction,
 * `SET LOCAL ROLE`, the claims GUC, the casts, the set-returning case and the
 * error unwrapping — is `./rpc-core.ts`.
 */
export async function callRpc<T = unknown>(
  name: string,
  args: RpcArg[] = [],
  options: CallRpcOptions = {},
): Promise<RpcResult<T>> {
  const {
    data: { user },
  } = await getServerSession();

  if (!user && !options.allowAnonymous) {
    // Same shape a PostgREST 401 produced, and the same code the offer paths
    // already map to "you need to sign in".
    return { data: null, error: { message: 'unauthenticated' } };
  }

  const identity: RpcIdentity = user ? { id: user.id, email: user.email } : null;

  return callRpcAs<T>(identity, name, args, { returnsSet: options.returnsSet });
}
