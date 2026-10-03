/**
 * Turning a validated HTTP request into the named arguments `callRpcAs` binds.
 *
 * ---------------------------------------------------------------------------
 * Named, not positional — and the bug that proved it
 * ---------------------------------------------------------------------------
 * The first version of this file bound positionally, to match what
 * `packages/api/src/rpc.ts` has done since Phase 2. Positional binding cannot
 * express an omitted argument: `SELECT fn($1, $2, $3)` has a slot for every
 * parameter, and in Postgres binding `NULL` is **not** the same as leaving an
 * argument out. A parameter with `DEFAULT NULL` does not care; one with a real
 * default does, and there are plenty:
 *
 *     owner_create_listing(… p_bedrooms integer DEFAULT 0,
 *                            p_is_furnished boolean DEFAULT false,
 *                            p_construction_status text DEFAULT 'ready_to_move' …)
 *     get_my_offers(p_limit integer DEFAULT 20, …)
 *     owner_list_offers(… p_bucket text DEFAULT 'all')
 *
 * So the positional version truncated the argument list at the last supplied
 * argument and rejected anything with a *gap*. That rejection was measured against
 * the running service and it was plainly wrong:
 *
 *     POST /v1/listings/<id>/contact-attempt  {"p_device_id":"dev-1"}
 *       → 422 invalid_input
 *
 * A guest hitting the call-center button supplies `p_listing_id` (path) and
 * `p_device_id`, and omits `p_contact` between them — the single most common shape
 * of that request, and one PostgREST served without complaint, because PostgREST
 * called functions with **named** arguments.
 *
 * Postgres named notation (`fn(p_a => $1, p_c => $2)`) omits what it does not
 * mention, so every default applies exactly as declared, gaps included. There is
 * no truncation, no gap rule, and no error class — the whole problem was an
 * artefact of the binding mode.
 *
 * ---------------------------------------------------------------------------
 * A query string is all strings
 * ---------------------------------------------------------------------------
 * `GET /v1/offers?p_limit=20` delivers `'20'`, not `20`, and
 * `?p_listing_ids=a,b,c` delivers one string where a `uuid[]` is wanted. The
 * schemas in `./registry.ts` use `z.coerce` for scalars, which handles the first;
 * arrays are split here, before validation, because zod cannot coerce a string
 * into an array without swallowing the single-element case.
 */

import type { RpcArg } from '@Gezalink/api/rpc-core';

import { PG_CASTS, type RpcSpec } from './registry.ts';

/**
 * Normalise a raw query-string object so `inputSchemaFor` can validate it.
 *
 * Array arguments are comma-split — `?p_reasons=spam,fraud` → `['spam','fraud']`
 * — and the empty string becomes an empty array rather than `['']`, which is what
 * a client sends when it has nothing to report and would otherwise insert a blank
 * reason.
 *
 * `null` arrives as the literal string `'null'` over a query string and is mapped
 * back, because `?p_status=null` is how "no filter" is expressed on
 * `list_broker_listings`. Keys not in the registry are dropped here rather than
 * passed through, so `.strict()` still rejects an unknown *argument* while
 * incidental query parameters (a cache-buster, an analytics tag) do not 422 a
 * working request.
 */
export function normaliseQuery(spec: RpcSpec, raw: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const arg of spec.inputBound) {
    if (!(arg.name in raw)) continue;
    const value = raw[arg.name];
    if (value === 'null') {
      out[arg.name] = null;
      continue;
    }
    if (arg.pgType === 'uuid[]' || arg.pgType === 'text[]') {
      if (Array.isArray(value)) out[arg.name] = value;
      else if (typeof value === 'string') out[arg.name] = value === '' ? [] : value.split(',');
      else out[arg.name] = value;
      continue;
    }
    out[arg.name] = value;
  }
  return out;
}

/**
 * Assemble the named, cast argument map for one call.
 *
 * `path` and `input` are already validated by the route's zod schemas. Path-bound
 * arguments are always present; everything else appears only if the caller sent
 * it, which is precisely what makes a Postgres default apply.
 *
 * Insertion order follows the function's declared parameter order rather than the
 * order keys happened to arrive in the JSON body. Named notation makes order
 * semantically irrelevant, but it keeps the generated SQL stable — which matters
 * for reading a slow-query log and for Postgres's own plan cache.
 */
export function bindArgs(
  spec: RpcSpec,
  path: Record<string, unknown>,
  input: Record<string, unknown>,
  server: { ip?: string } = {},
): Record<string, RpcArg> {
  const bound: Record<string, RpcArg> = {};

  for (const arg of spec.args) {
    const paramName = spec.pathBound[arg.name];
    if (paramName !== undefined) {
      bound[arg.name] = { value: path[paramName], cast: PG_CASTS[arg.pgType] };
      continue;
    }
    const source = spec.serverBound[arg.name];
    if (source !== undefined) {
      // A server-supplied value overrides anything else; an unknown IP stays
      // absent so the function's own NULL-skips-the-guard default applies.
      const value = server[source];
      if (value !== undefined) bound[arg.name] = { value, cast: PG_CASTS[arg.pgType] };
      continue;
    }
    // Absent stays absent — that is the whole point (see the header).
    if (arg.name in input) {
      bound[arg.name] = { value: input[arg.name], cast: PG_CASTS[arg.pgType] };
    }
  }

  return bound;
}
