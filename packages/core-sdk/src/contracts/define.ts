/**
 * `defineEndpoint` — the one declaration of a contract-first REST endpoint
 * (v2 decision R7, S0.3).
 *
 * A contract is plain data plus three zod schemas. Three consumers read it and
 * nothing else:
 *
 *   apps/api/src/routes/v1/contracts.ts   registers the Fastify route and validates
 *                                         input and output against the schemas;
 *   apps/api/scripts/generate-contracts   emits `packages/api-client/src/contracts.generated.ts`
 *                                         (TS types + route table, no zod) and the OpenAPI entries;
 *   packages/api/src/modules/<m>          the service the handler calls, typed from the same schemas.
 *
 * ---------------------------------------------------------------------------
 * Rules a contract must obey (checked here, at definition time)
 * ---------------------------------------------------------------------------
 * - `input` is an object schema. It is made `.strict()`, so an unknown key is a
 *   422 rather than a silently ignored field.
 * - Keys named `:like_this` in `path` are taken from the path; every other key
 *   comes from the query string (`GET`, `DELETE`) or the JSON body (the rest).
 *   Every path key must exist in `input`.
 * - A query string only carries strings. A `GET` contract that takes a number or
 *   a boolean must say so with `z.coerce`, because that is what the server sees.
 * - `errors` lists the stable snake_case codes this endpoint can return *beyond*
 *   {@link UNIVERSAL_ERRORS}. Error codes are API: both Expo apps index a copy
 *   map on them, so a code is added here and in both maps in the same PR, and is
 *   never reworded.
 * - `output` describes `data` in `{ data, error: null }`. It is enforced on the
 *   way out, so a service that returns the wrong shape is a 500 in the test run,
 *   not a surprise in an Expo build.
 *
 * Uses `zod/v4` (shipped inside zod 3.25) because only it can emit JSON Schema,
 * which is what the type generator and the OpenAPI document are built from.
 */

import { z } from 'zod/v4';

export { z };

export type HttpMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
export type EndpointAuth = 'public' | 'required';

/** Codes any endpoint may return, so an `errors` list does not repeat them. */
export const UNIVERSAL_ERRORS = ['invalid_input', 'rate_limited', 'internal_error'] as const;

const ERROR_CODE = /^[a-z][a-z0-9_]*$/;
const PATH = /^\/[a-z0-9\-_/:]*$/;
const PATH_PARAM = /:([A-Za-z_][A-Za-z0-9_]*)/g;

export type EndpointInput = z.ZodObject<z.ZodRawShape>;

export type EndpointSpec<
  I extends EndpointInput = EndpointInput,
  O extends z.ZodType = z.ZodType,
  E extends readonly string[] = readonly string[],
> = {
  method: HttpMethod;
  /** Relative to `/v1`, Fastify spelling (`/listings/:id`). */
  path: string;
  auth: EndpointAuth;
  input: I;
  output: O;
  errors: E;
  /** One line for the OpenAPI summary. */
  summary?: string;
};

export type Endpoint<
  I extends EndpointInput = EndpointInput,
  O extends z.ZodType = z.ZodType,
  E extends readonly string[] = readonly string[],
> = {
  readonly method: HttpMethod;
  readonly path: string;
  readonly auth: EndpointAuth;
  readonly input: I;
  readonly output: O;
  readonly errors: E;
  readonly summary: string;
  /** Input keys that travel in the path, in path order. */
  readonly pathParams: readonly string[];
  /** Where the remaining input keys travel. */
  readonly source: 'query' | 'body';
};

export type InputOf<T extends Endpoint> = z.input<T['input']>;
export type ParsedInputOf<T extends Endpoint> = z.output<T['input']>;
export type OutputOf<T extends Endpoint> = z.output<T['output']>;

export function defineEndpoint<
  I extends EndpointInput,
  O extends z.ZodType,
  const E extends readonly string[],
>(spec: EndpointSpec<I, O, E>): Endpoint<I, O, E> {
  if (!PATH.test(spec.path)) {
    throw new Error(`defineEndpoint: path "${spec.path}" must be lowercase, start with "/" and carry no query string`);
  }
  for (const code of spec.errors) {
    if (!ERROR_CODE.test(code)) throw new Error(`defineEndpoint: error code "${code}" must be snake_case`);
    if ((UNIVERSAL_ERRORS as readonly string[]).includes(code)) {
      throw new Error(`defineEndpoint: "${code}" is universal and must not be listed in errors`);
    }
  }
  if (spec.auth === 'public' && spec.method !== 'GET') {
    throw new Error(`defineEndpoint: ${spec.method} ${spec.path} is public; only GET may be unauthenticated`);
  }

  const pathParams = [...spec.path.matchAll(PATH_PARAM)].map((m) => m[1]);
  const keys = Object.keys(spec.input.shape);
  for (const param of pathParams) {
    if (!keys.includes(param)) {
      throw new Error(`defineEndpoint: path param ":${param}" of ${spec.path} is not a key of input`);
    }
  }

  return {
    method: spec.method,
    path: spec.path,
    auth: spec.auth,
    input: spec.input.strict() as unknown as I,
    output: spec.output,
    errors: spec.errors,
    summary: spec.summary ?? '',
    pathParams,
    source: spec.method === 'GET' || spec.method === 'DELETE' ? 'query' : 'body',
  };
}
