/**
 * The RPC registry — migration plan §3.3.
 *
 * > `apps/api/src/rpc/registry.ts` declares each of the 51 RPCs once — name, zod
 * > arg schema, zod return schema, HTTP method + path, auth requirement. Routes
 * > are then generated from the registry, and `packages/api-client` + the OpenAPI
 * > doc are generated from the same source. **One declaration, three consumers.**
 *
 * It is 84, not 51 (see `./http-map.ts`), and the declaration is assembled from
 * two halves rather than written once:
 *
 *   ./signatures.generated.ts   argument names, order, Postgres types, defaults,
 *                               set-returning — GENERATED from the live catalog
 *   ./http-map.ts               method, path, auth, which app — hand-authored
 *
 * The split is the point. Half of that list consists of facts about the database
 * that a human transcribing 84 signatures (one of which has 29 arguments) will
 * get wrong, and wrong in a way that type-checks: `p_move_in_end` spelled
 * `p_move_in_end_date` binds a NULL and loses the tenant's move-out date with no
 * error anywhere. The other half is genuinely a design decision and cannot be
 * derived. So each half comes from where it actually lives.
 *
 * **No zod return schema.** The plan asks for one; this does not have one, and
 * the reason is the exit criterion two lines below it: *"All 51 RPCs … returning
 * byte-identical payloads to PostgREST"*. These functions return `json`/`jsonb`
 * built by `jsonb_build_object` in the function body — a parsed-and-revalidated
 * copy is not byte-identical, and a return schema that drifted from the SQL by
 * one nullable field would start *deleting* data out of a response that used to
 * work. The payload is passed through exactly as Postgres produced it, which is
 * the same contract PostgREST offered. Argument schemas are a different story —
 * those are untrusted input and are fully validated below.
 */

import { z } from 'zod';

import { HTTP_MAP, PUBLIC_RPCS, type HttpMapping, type RpcApp } from './http-map.ts';
import { SIGNATURES, type ArgSpec, type PgType, type ReturnKind } from './signatures.generated.ts';

export type { ArgSpec, PgType, ReturnKind, HttpMapping, RpcApp };

export type RpcSpec = HttpMapping & {
  name: string;
  args: ArgSpec[];
  returns: ReturnKind;
  /** `true` when the function is `RETURNS TABLE(...)` — see `RpcCallOptions`. */
  returnsSet: boolean;
  /** Path parameter names, in the order they appear in `path`. */
  pathParams: string[];
  /** Args bound from the path, keyed by Postgres arg name. */
  pathBound: Record<string, string>;
  /** Args the server fills from the request (never the client), keyed by arg name. */
  serverBound: Record<string, 'ip'>;
  /** Args bound from the query string (GET/DELETE) or the JSON body. */
  inputBound: ArgSpec[];
  /** Where `inputBound` is read from. */
  inputSource: 'query' | 'body';
};

/**
 * Postgres type → the zod schema for one argument, and the cast `callRpcAs`
 * must apply.
 *
 * The cast is the thing PostgREST did for free by reading the catalog before
 * binding (phase-2-findings §1). Without it, a JS string bound for a `numeric`
 * or `date` parameter fails with "could not determine data type of parameter" —
 * or worse, resolves to a different overload.
 *
 * Three coercion choices worth naming, because each one is a bug if made the
 * other way:
 *
 *  - **`numeric` accepts a string and stays a string.** ETB prices go past
 *    `Number.MAX_SAFE_INTEGER`'s precision long before they go past its range,
 *    and JSON numbers are doubles. The SQL takes `numeric`; a string preserves
 *    every digit through the bind. Numbers are accepted and stringified, because
 *    both mobile apps send `p_price` as a JS number today.
 *  - **`date` is a plain `YYYY-MM-DD` string, not a `Date`.** `p_move_in_date`
 *    is a calendar day in Addis Ababa. Parsing it into a `Date` and letting the
 *    driver serialise it in the server's zone is how a move-in date lands a day
 *    early.
 *  - **`jsonb` is `z.unknown()`, deliberately.** `p_payload` on
 *    `upsert_broker_listing` / `close_broker_deal` / `save_agreement_draft` is
 *    validated *inside* the SQL function, which is also where the `RAISE` codes
 *    the mobile apps map come from. A second schema here would either duplicate
 *    that validation or reject payloads the database accepts.
 */
const TYPE_SCHEMAS: Record<PgType, z.ZodTypeAny> = {
  uuid: z.string().uuid(),
  'uuid[]': z.array(z.string().uuid()),
  text: z.string(),
  'text[]': z.array(z.string()),
  integer: z.coerce.number().int(),
  numeric: z.union([z.string(), z.number()]).transform((v) => String(v)),
  boolean: z.coerce.boolean(),
  date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'expected YYYY-MM-DD'),
  jsonb: z.unknown(),
  'timestamp with time zone': z.string().datetime({ offset: true }),
};

/**
 * The Postgres cast to append to each bind placeholder. Identical to the casts
 * the ten portal call sites declare by hand in `packages/api/src/public/offers.ts`
 * — this table is what stops the other 74 from having to.
 */
export const PG_CASTS: Record<PgType, string> = {
  uuid: 'uuid',
  'uuid[]': 'uuid[]',
  text: 'text',
  'text[]': 'text[]',
  integer: 'integer',
  numeric: 'numeric',
  boolean: 'boolean',
  date: 'date',
  jsonb: 'jsonb',
  'timestamp with time zone': 'timestamptz',
};

/** `/broker/showings/:showingId/start` → `['showingId']` */
function pathParamNames(path: string): string[] {
  return [...path.matchAll(/:([A-Za-z_][A-Za-z0-9_]*)/g)].map((m) => m[1]);
}

function buildSpec(name: string, mapping: HttpMapping): RpcSpec {
  const signature = SIGNATURES[name];
  if (!signature) {
    throw new Error(`[registry] ${name} is in http-map.ts but not in the generated signatures`);
  }

  const pathBound = mapping.params ?? {};
  const pathParams = pathParamNames(mapping.path);

  // Every path parameter must bind to a real argument, and every named binding
  // must point at a parameter that exists in the path. Either mismatch means a
  // route that looks authoritative and silently drops the id — which is exactly
  // the defect the four Appendix A path deviations exist to avoid.
  for (const [argName, paramName] of Object.entries(pathBound)) {
    if (!signature.args.some((a) => a.name === argName)) {
      throw new Error(`[registry] ${name}: params maps '${argName}', which is not an argument`);
    }
    if (!pathParams.includes(paramName)) {
      throw new Error(`[registry] ${name}: params binds ':${paramName}', absent from ${mapping.path}`);
    }
  }
  for (const paramName of pathParams) {
    if (!Object.values(pathBound).includes(paramName)) {
      throw new Error(`[registry] ${name}: path parameter ':${paramName}' binds to no argument`);
    }
  }

  const serverBound = mapping.serverBound ?? {};
  for (const argName of Object.keys(serverBound)) {
    if (!signature.args.some((a) => a.name === argName)) {
      throw new Error(`[registry] ${name}: serverBound names '${argName}', which is not an argument`);
    }
    if (argName in pathBound) {
      throw new Error(`[registry] ${name}: '${argName}' cannot be both path-bound and server-bound`);
    }
  }
  const inputBound = signature.args.filter((a) => !(a.name in pathBound) && !(a.name in serverBound));

  return {
    ...mapping,
    name,
    args: signature.args,
    returns: signature.returns,
    returnsSet: signature.returns === 'set',
    pathParams,
    pathBound,
    serverBound,
    inputBound,
    // GET and DELETE carry no body through most HTTP clients (React Native's
    // fetch included), so their arguments ride the query string.
    inputSource: mapping.method === 'GET' || mapping.method === 'DELETE' ? 'query' : 'body',
  };
}

export const RPCS: Record<string, RpcSpec> = Object.freeze(
  Object.fromEntries(
    Object.entries(HTTP_MAP)
      .map(([name, mapping]) => [name, buildSpec(name, mapping)] as const)
      .sort(([a], [b]) => a.localeCompare(b)),
  ),
);

export const RPC_NAMES = Object.keys(RPCS);

/**
 * The allow-list gate. `callRpcAs` pattern-checks a function name for SQL safety;
 * that is not the same as authorization. `SAFE_FN` happily passes
 * `_require_broker`, `approve_boost` and `confirm_closing_amount` — 30 internal
 * and admin-only functions live in the same schema as these 84, and Supabase
 * granted `EXECUTE ... TO anon` on all of them.
 *
 * So this is the thing that stops a request body from naming a function. Every
 * HTTP path into `callRpcAs` goes through here first, and `registry.test.ts`
 * asserts a sample of those internal names is refused.
 */
export function assertRegistered(name: string): RpcSpec {
  const spec = RPCS[name];
  if (!spec) {
    throw new Error(`[registry] refusing to call an unregistered function: ${name}`);
  }
  return spec;
}

/** Zod schema for the path parameters of one route. */
export function pathSchemaFor(spec: RpcSpec): z.ZodTypeAny {
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const [argName, paramName] of Object.entries(spec.pathBound)) {
    const arg = spec.args.find((a) => a.name === argName)!;
    shape[paramName] = TYPE_SCHEMAS[arg.pgType];
  }
  return z.object(shape);
}

/**
 * Zod schema for the query/body arguments of one route.
 *
 * Optional arguments are optional here too, and **absent is not the same as
 * null**: a Postgres argument with a `DEFAULT` that is left out gets the default,
 * while one bound to NULL gets NULL. `p_type` on `owner_create_listing` defaults
 * to `'ready_to_move'`; sending `null` would store NULL. So optional arguments
 * are `.optional()` and dropped from the call when absent — never coerced to
 * null. `.nullable()` is still allowed, because several mobile call sites send an
 * explicit `null` today and mean it.
 *
 * `.strict()`: an unknown key is a 422, not a silently ignored field. A client
 * that renames an argument should find out immediately rather than write a
 * default into production.
 */
export function inputSchemaFor(spec: RpcSpec): z.ZodTypeAny {
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const arg of spec.inputBound) {
    const base = TYPE_SCHEMAS[arg.pgType];
    shape[arg.name] = arg.required ? base.nullable() : base.nullable().optional();
  }
  // A query string is all strings; arrays arrive comma-joined. `parseQueryValue`
  // in ./bind.ts normalises before validation, so the schema itself is shared.
  return z.object(shape).strict();
}

export const PUBLIC_RPC_NAMES: readonly string[] = PUBLIC_RPCS;
