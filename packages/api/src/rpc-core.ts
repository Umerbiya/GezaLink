/**
 * The RPC bridge, with the identity passed in rather than read from Next.
 *
 * ---------------------------------------------------------------------------
 * Why this file exists (migration plan §3.2)
 * ---------------------------------------------------------------------------
 * Phase 2 landed the bridge in `./rpc.ts`, because ten `supabase.rpc()` calls in
 * the portal would otherwise have started returning empty results the moment
 * Supabase stopped issuing cookies. §2.9 then tells Phase 3:
 *
 *   > **The RPC bridge already exists, for one process.** `packages/api/src/rpc.ts`
 *   > is §3.2's portal-side half. Reuse it rather than writing a second one.
 *
 * Reusing it literally is not possible: `./rpc.ts` resolves the caller by calling
 * `getServerSession()`, which reads `next/headers`. A Fastify request has no
 * `next/headers` — it has a `req`, and its identity comes from a bearer token or
 * a Better Auth cookie. Importing `./rpc.ts` into the Fastify service would drag
 * `'use server'` and the whole Next request-scope machinery into a plain Node
 * process.
 *
 * So the *mechanism* is extracted here, verbatim, and the two surfaces differ
 * only in how they answer "who is calling":
 *
 *   ./rpc.ts             portal → getServerSession() → callRpcAs(identity, …)
 *   apps/api/src/context → Fastify → bearer/cookie   → callRpcAs(identity, …)
 *
 * There is still exactly one implementation of `SET LOCAL ROLE` +
 * `request.jwt.claims` + the cast table + the set-returning case + error
 * unwrapping. That matters more than it looks: the four properties below are the
 * whole authorization story for 107 SECURITY DEFINER functions, and a second
 * copy is a second chance to get one of them subtly wrong.
 *
 * ---------------------------------------------------------------------------
 * The four load-bearing properties (unchanged from `./rpc.ts`)
 * ---------------------------------------------------------------------------
 * - **Both statements, not one.** phase-1-findings §1 measured it: claims without
 *   the matching database role give you a correct `auth.uid()` and a
 *   `current_user` that cannot read the table. `gezalink_app` is `NOINHERIT`, so
 *   a fresh connection has no privileges at all until the role is set.
 *
 * - **`SET LOCAL`, never `SET`.** Under transaction-mode pooling (pgBouncer /
 *   Hyperdrive) a plain `SET` leaks onto whatever connection the pooler hands out
 *   next — one request's identity becoming another's. `SET LOCAL` is scoped to
 *   the transaction, and `prisma.$transaction` is what pins every statement to
 *   one backend. `src/__tests__/claim-isolation` in `apps/api` is the concurrency
 *   proof the plan's §3.2 asks for.
 *
 * - **`set_config(..., true)` with a bind parameter**, not a concatenated
 *   `SET LOCAL request.jwt.claims = '…'`. A `SET`'s right-hand side cannot be
 *   parameterised, and building that string is how a claims payload becomes an
 *   injection point.
 *
 * - **Explicit per-argument casts.** PostgREST resolved a function's parameter
 *   types from the catalog before binding; a raw `SELECT fn($1, $2)` does not, so
 *   a JS string bound for a `numeric` or `date` fails with "could not determine
 *   data type of parameter" — or resolves to a different overload.
 *
 * ---------------------------------------------------------------------------
 * Two binding modes, and why the named one had to be added in Phase 3
 * ---------------------------------------------------------------------------
 * `callRpcAs` accepts either shape:
 *
 *   positional  `[a, b, c]`           → `SELECT fn($1, $2, $3)`
 *   named       `{ p_a: a, p_c: c }`  → `SELECT fn(p_a => $1, p_c => $2)`
 *
 * Positional is what Phase 2 shipped and what the ten portal call sites are
 * written against, so it stays exactly as it was.
 *
 * Named is what the REST surface uses, and it is not a stylistic preference — it
 * is the only mode that reproduces what PostgREST did. **Positional binding cannot
 * skip an argument:** to leave out the 2nd of 3 you must pass something for it, and
 * in Postgres `NULL` is not the same as absent. A guest calling
 * `create_contact_attempt(p_listing_id, p_contact DEFAULT NULL, p_device_id
 * DEFAULT NULL)` supplies the 1st and 3rd — impossible positionally, exact in
 * named notation. `owner_create_listing` makes the same point 29 arguments wide,
 * with defaults like `p_construction_status DEFAULT 'ready_to_move'` and
 * `p_bedrooms DEFAULT 0` that binding NULL would silently overwrite.
 *
 * Argument *names* are interpolated, because Postgres has no parameter slot for an
 * identifier, and are therefore pattern-checked like the function name. Over HTTP
 * they come from `apps/api/src/rpc/signatures.generated.ts` — i.e. from the live
 * catalog — and never from a request body.
 */

import { prisma } from '@Gezalink/database';

import { extractPgMessage } from './rpc-error';

export { extractPgMessage };

export type RpcResult<T> = { data: T; error: null } | { data: null; error: { message: string } };

/**
 * Who the database should think is calling.
 *
 * `null` means a guest: `SET LOCAL ROLE anon` and a claims object with no `sub`,
 * so `auth.uid()` is NULL — exactly what PostgREST produced for an anonymous
 * request. Never fabricate a `sub` for a guest; several functions treat a
 * non-null `auth.uid()` as proof of a session.
 */
export type RpcIdentity = { id: string; email?: string | null } | null;

/**
 * An argument, optionally with the Postgres type to cast it to.
 *
 * The cast is not decoration — see the header's fourth property. Declaring it at
 * the call site makes each argument's intended type visible next to the value,
 * and matches what the function signature actually asks for.
 */
export type RpcArg = { value: unknown; cast: string } | unknown;

const isCastArg = (arg: RpcArg): arg is { value: unknown; cast: string } =>
  typeof arg === 'object' && arg !== null && 'cast' in arg && 'value' in arg;

/** Guards against an accidentally interpolated function name. */
export const SAFE_FN = /^[a-z_][a-z0-9_]*$/;
/** Same, for a named argument's identifier. */
export const SAFE_ARG = /^[a-z_][a-z0-9_]*$/;
/** `numeric`, `date`, `uuid[]`, `timestamp with time zone` — names and arrays only. */
export const SAFE_CAST = /^[a-z][a-z0-9_ ]*(\[\])?$/;

export type RpcCallOptions = {
  /**
   * The function is set-returning (`RETURNS TABLE(...)` / `SETOF`), so it must be
   * called as `SELECT * FROM fn(...)` and yields an array of row objects.
   * `SELECT fn(...)` on such a function returns a column of composite values
   * instead, which is a different shape and not what PostgREST gave callers.
   * `get_public_offer_counts` is the one such function in the mobile surface.
   */
  returnsSet?: boolean;
};

/**
 * Build the `request.jwt.claims` payload the live `auth.*` functions read.
 *
 * Not paraphrased: the live `auth.uid()` reads the legacy `request.jwt.claim.sub`
 * GUC *first* and falls back to parsing `request.jwt.claims`. We set the modern
 * spelling, which the fallback handles, and `auth.role()` reads `role` from the
 * same object — hence `role: 'authenticated'`, matching the JWT the `jwt` plugin
 * mints for mobile (`packages/auth/src/index.ts`).
 */
export function claimsFor(identity: RpcIdentity): string {
  return identity
    ? JSON.stringify({ sub: identity.id, role: 'authenticated', email: identity.email ?? null })
    : JSON.stringify({ role: 'anon' });
}

/** The database role that must accompany those claims. */
export function dbRoleFor(identity: RpcIdentity): 'authenticated' | 'anon' {
  return identity ? 'authenticated' : 'anon';
}

/**
 * Run `fn` inside one transaction that impersonates `identity` the way PostgREST
 * did, so every RLS policy and every GRANT applies unchanged.
 *
 * Exported because the direct table/view reads (`mobile_listings`,
 * `user_favorites`, `saved_searches`, …) need the same impersonation without
 * going through a function call. Those five reads relied on RLS, and running them
 * as `gezalink_app` would return zero rows without an error — the failure mode
 * this migration has hit at every phase.
 */
export async function withUser<T>(
  identity: RpcIdentity,
  fn: (tx: Parameters<Parameters<typeof prisma.$transaction>[0]>[0]) => Promise<T>,
): Promise<T> {
  const role = dbRoleFor(identity);
  const claims = claimsFor(identity);

  return prisma.$transaction(async (tx) => {
    // Identifiers and a SET's right-hand side cannot be bound parameters, so both
    // are constant/serialised here rather than interpolated from user input:
    // `role` is one of two literals, and `claims` is JSON.stringify of values we
    // produced.
    await tx.$executeRawUnsafe(`SET LOCAL ROLE ${role}`);
    // $queryRaw, not $executeRaw, because set_config returns its value.
    await tx.$queryRawUnsafe(`SELECT set_config('request.jwt.claims', $1, true)`, claims);
    return fn(tx);
  });
}

/**
 * Call a `public.<name>(...)` function with `auth.uid()` set to `identity`.
 *
 * Arguments are passed positionally as bind parameters — never interpolated — so
 * a caller cannot smuggle SQL through an argument value. The function name is
 * interpolated (Postgres has no parameter slot for an identifier) and is
 * therefore pattern-checked first.
 *
 * **Security note, stated plainly:** over HTTP the name must come from
 * `apps/api/src/rpc/registry.ts`'s static allow-list and never from a request
 * body. `SAFE_FN` stops a syntactically dangerous name; it does not stop a caller
 * naming an *internal* function they were never meant to reach (`_require_broker`,
 * `approve_boost`, …). The registry is what stops that, and
 * `apps/api/src/__tests__/registry.test.ts` pins it.
 */
export async function callRpcAs<T = unknown>(
  identity: RpcIdentity,
  name: string,
  args: RpcArg[] | Record<string, RpcArg> = [],
  options: RpcCallOptions = {},
): Promise<RpcResult<T>> {
  if (!SAFE_FN.test(name)) {
    throw new Error(`[rpc] refusing to call an unsafe function name: ${name}`);
  }

  // `[a, b]` → positional; `{ p_a: a }` → named. See the header's binding-modes
  // section for why the named mode exists at all.
  const entries: Array<[string | null, RpcArg]> = Array.isArray(args)
    ? args.map((arg) => [null, arg])
    : Object.entries(args);

  const values = entries.map(([, arg]) => (isCastArg(arg) ? arg.value : arg));
  const placeholders = entries
    .map(([argName, arg], i) => {
      let slot = `$${i + 1}`;
      if (isCastArg(arg)) {
        if (!SAFE_CAST.test(arg.cast)) {
          throw new Error(`[rpc] refusing an unsafe cast: ${arg.cast}`);
        }
        slot = `${slot}::${arg.cast}`;
      }
      if (argName === null) return slot;
      if (!SAFE_ARG.test(argName)) {
        throw new Error(`[rpc] refusing an unsafe argument name: ${argName}`);
      }
      return `${argName} => ${slot}`;
    })
    .join(', ');

  try {
    return await withUser(identity, async (tx) => {
      if (options.returnsSet) {
        const rows = await tx.$queryRawUnsafe<Array<Record<string, unknown>>>(
          `SELECT * FROM public.${name}(${placeholders})`,
          ...values,
        );
        return { data: rows as unknown as T, error: null };
      }

      const rows = await tx.$queryRawUnsafe<Array<Record<string, unknown>>>(
        `SELECT public.${name}(${placeholders}) AS result`,
        ...values,
      );
      return { data: (rows[0]?.result ?? null) as T, error: null };
    });
  } catch (error) {
    const message = extractPgMessage(error);
    console.error(`[rpc] ${name} failed: ${message}`);
    return { data: null, error: { message } };
  }
}
