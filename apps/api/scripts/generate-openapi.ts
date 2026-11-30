/**
 * Generate `openapi.json` from the registry — migration plan §3.3's second
 * consumer, and §3.7's "OpenAPI doc generated".
 *
 * Run: `pnpm --filter @Gezalink/api-server generate:openapi`
 *
 * ---------------------------------------------------------------------------
 * Written from the registry, not from Fastify's schemas
 * ---------------------------------------------------------------------------
 * The usual approach is `@fastify/swagger`, which reads the JSON schema attached to
 * each route. This service deliberately has none on its responses (see
 * `src/routes/v1/rpc-routes.ts`: a zod serializer is not byte-identical to what
 * Postgres produced, which is the first exit criterion). Deriving the document from
 * the registry instead means it describes the same single declaration the routes
 * and the client come from — §3.3's "one declaration, three consumers" — and it
 * stays honest about what is *not* known.
 *
 * ---------------------------------------------------------------------------
 * Responses are described, not schematised — on purpose
 * ---------------------------------------------------------------------------
 * A 200 body is `{ data: <whatever the SQL function built>, error: null }`. The
 * inner shape lives in `jsonb_build_object` calls inside 84 function bodies and is
 * not extractable from a catalog. Inventing a schema for it would produce a
 * document that looks authoritative and is wrong — worse than one that says "the
 * payload is passed through from Postgres unchanged" and names the return type.
 *
 * The **error** responses are fully specified, because those *are* known and are
 * the part a client must handle: the envelope and the per-code status mapping from
 * `src/errors.ts`.
 */

import { writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { contracts } from '@Gezalink/core-sdk/contracts';

import { RPCS, type PgType, type RpcSpec } from '../src/rpc/registry.ts';
import { contractNames, inputSchema, outputSchema, type ContractEntry, type JsonSchema } from './contract-schema.ts';

const here = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(here, '../openapi.json');

/** Postgres type → OpenAPI schema. Mirrors `TYPE_SCHEMAS` in the registry. */
const SCHEMAS: Record<PgType, Record<string, unknown>> = {
  uuid: { type: 'string', format: 'uuid' },
  'uuid[]': { type: 'array', items: { type: 'string', format: 'uuid' } },
  text: { type: 'string' },
  'text[]': { type: 'array', items: { type: 'string' } },
  integer: { type: 'integer' },
  // Sent as a string to preserve precision — ETB prices exceed a double's
  // exact-integer range. A number is accepted and stringified.
  numeric: { oneOf: [{ type: 'string' }, { type: 'number' }], description: 'Postgres numeric; send as a string to preserve precision.' },
  boolean: { type: 'boolean' },
  date: { type: 'string', format: 'date', description: 'Calendar day in Addis Ababa (YYYY-MM-DD), not a timestamp.' },
  jsonb: { description: 'Opaque JSON, validated inside the SQL function.' },
  'timestamp with time zone': { type: 'string', format: 'date-time' },
};

const RETURN_NOTES: Record<RpcSpec['returns'], string> = {
  json: 'Passed through from Postgres unchanged (json).',
  jsonb: 'Passed through from Postgres unchanged (jsonb).',
  text: 'A single text value, or null.',
  uuid: 'The id of the created row.',
  void: 'null — the call is made for its effect.',
  set: 'An array of row objects (RETURNS TABLE).',
};

const ERROR_ENVELOPE = {
  type: 'object',
  required: ['data', 'error', 'message'],
  properties: {
    data: { type: 'null' },
    error: {
      type: 'string',
      description:
        'The bare RAISE code from the SQL function, e.g. "slot_taken". Passed through verbatim.',
    },
    message: {
      type: 'string',
      description:
        'The same string as `error`. Both mobile apps index their copy map with this field, so it is carried twice deliberately.',
    },
  },
} as const;

/** The status codes a route can answer with, and what each means. */
function errorResponses(spec: RpcSpec): Record<string, unknown> {
  const responses: Record<string, unknown> = {};
  if (spec.auth === 'required') {
    responses['401'] = {
      description: 'No session. `error` is `unauthenticated`.',
      content: { 'application/json': { schema: ERROR_ENVELOPE } },
    };
  }
  responses['403'] = {
    description: 'Authenticated but not permitted — `not_broker`, `forbidden`, `wrong_owner`, …',
    content: { 'application/json': { schema: ERROR_ENVELOPE } },
  };
  responses['404'] = {
    description: 'Not found or not visible to the caller — `listing_not_found`, `offer_not_found`, …',
    content: { 'application/json': { schema: ERROR_ENVELOPE } },
  };
  responses['409'] = {
    description:
      'Conflicts with current state — `slot_taken`, `offer_exists`, `code_already_consumed`. **Do not retry.**',
    content: { 'application/json': { schema: ERROR_ENVELOPE } },
  };
  responses['422'] = {
    description: 'Invalid input — `invalid_input` from validation, or a code like `offer_too_low`.',
    content: { 'application/json': { schema: ERROR_ENVELOPE } },
  };
  responses['429'] = {
    description: 'Rate limited — `rate_limited`.',
    content: { 'application/json': { schema: ERROR_ENVELOPE } },
  };
  responses['500'] = {
    description:
      '`internal_error`. Any database error that is not a recognisable RAISE code is replaced with this, so a constraint violation cannot describe the schema to a client.',
    content: { 'application/json': { schema: ERROR_ENVELOPE } },
  };
  return responses;
}

function operationFor(spec: RpcSpec): Record<string, unknown> {
  const parameters = Object.entries(spec.pathBound).map(([argName, paramName]) => {
    const arg = spec.args.find((a) => a.name === argName)!;
    return {
      name: paramName,
      in: 'path',
      required: true,
      schema: SCHEMAS[arg.pgType],
      description: `Bound to the \`${argName}\` argument.`,
    };
  });

  if (spec.inputSource === 'query') {
    for (const arg of spec.inputBound) {
      parameters.push({
        name: arg.name,
        in: 'query',
        required: arg.required,
        schema: SCHEMAS[arg.pgType],
        description:
          arg.pgType.endsWith('[]')
            ? 'Comma-separated. Omit entirely to use the function default.'
            : arg.required
              ? `Maps to \`${arg.name}\`.`
              : 'Optional — omit entirely to use the function default. Sending null sets NULL, which is not the same thing.',
      } as never);
    }
  }

  const operation: Record<string, unknown> = {
    operationId: spec.name,
    summary: spec.summary,
    description:
      `Calls \`public.${spec.name}()\` as the caller, with \`auth.uid()\` set from the session. ` +
      RETURN_NOTES[spec.returns],
    tags: [spec.path.split('/').filter(Boolean)[0]],
    security: spec.auth === 'required' ? [{ bearerAuth: [] }, { sessionCookie: [] }] : [],
    parameters,
    responses: {
      [spec.method === 'POST' && spec.path.endsWith('saved-searches') ? '201' : '200']: {
        description: `\`{ "data": …, "error": null }\`. ${RETURN_NOTES[spec.returns]}`,
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: ['data', 'error'],
              properties: {
                data: { description: RETURN_NOTES[spec.returns] },
                error: { type: 'null' },
              },
            },
          },
        },
      },
      ...errorResponses(spec),
    },
  };

  if (spec.inputSource === 'body') {
    operation.requestBody = {
      required: spec.inputBound.some((a) => a.required),
      content: {
        'application/json': {
          schema: {
            type: 'object',
            additionalProperties: false, // the routes use zod `.strict()`
            required: spec.inputBound.filter((a) => a.required).map((a) => a.name),
            properties: Object.fromEntries(
              spec.inputBound.map((a) => [
                a.name,
                a.required
                  ? SCHEMAS[a.pgType]
                  : {
                      ...SCHEMAS[a.pgType],
                      description:
                        'Optional — omit the key entirely to use the function default. Sending null sets NULL, which is not the same thing.',
                    },
              ]),
            ),
          },
        },
      },
    };
  }

  return operation;
}

/**
 * One contract endpoint (v2 decision R7). Unlike the RPCs these *are* schematised:
 * the contract's zod schemas are enforced on every request and response, so the
 * document can state the real shapes.
 */
function operationForContract(name: string, c: ContractEntry): Record<string, unknown> {
  const input = inputSchema(c);
  const props = input.properties ?? {};
  const required = new Set(input.required ?? []);
  const isPath = (key: string): boolean => c.pathParams.includes(key);

  const parameters: Record<string, unknown>[] = Object.keys(props)
    .filter((key) => isPath(key) || c.source === 'query')
    .map((key) => ({
      name: key,
      in: isPath(key) ? 'path' : 'query',
      required: isPath(key) || required.has(key),
      schema: props[key],
    }));

  const bodyKeys = Object.keys(props).filter((key) => !isPath(key));
  const errorCodes = c.errors.length > 0 ? ` Endpoint errors: ${c.errors.map((e) => `\`${e}\``).join(', ')}.` : '';

  const operation: Record<string, unknown> = {
    operationId: name,
    summary: c.summary,
    description: `Contract-first endpoint \`${name}\`, served by a TypeScript module service.${errorCodes}`,
    tags: [c.path.split('/').filter(Boolean)[0]],
    security: c.auth === 'required' ? [{ bearerAuth: [] }, { sessionCookie: [] }] : [],
    parameters,
    responses: {
      200: {
        description: '`{ "data": …, "error": null }`',
        content: {
          'application/json': {
            schema: {
              type: 'object',
              required: ['data', 'error'],
              properties: { data: outputSchema(c), error: { type: 'null' } },
            },
          },
        },
      },
      ...(c.auth === 'required'
        ? { 401: { description: '`unauthenticated`', content: { 'application/json': { schema: ERROR_ENVELOPE } } } }
        : {}),
      ...Object.fromEntries(
        [422, 429, 500].map((status) => [
          status,
          {
            description: { 422: '`invalid_input`', 429: '`rate_limited`', 500: '`internal_error`' }[status as 422 | 429 | 500],
            content: { 'application/json': { schema: ERROR_ENVELOPE } },
          },
        ]),
      ),
    },
  };

  if (c.source === 'body') {
    const schema: JsonSchema = {
      type: 'object',
      additionalProperties: false,
      required: bodyKeys.filter((k) => required.has(k)),
      properties: Object.fromEntries(bodyKeys.map((k) => [k, props[k]])),
    };
    operation.requestBody = {
      required: schema.required!.length > 0,
      content: { 'application/json': { schema } },
    };
  }

  return operation;
}

function main(): void {
  const paths: Record<string, Record<string, unknown>> = {};

  for (const spec of Object.values(RPCS)) {
    // OpenAPI templates a path parameter as `{id}`; Fastify writes `:id`. The
    // registry holds the Fastify spelling because that is what the router needs.
    const url = `/v1${spec.path}`.replace(/:([A-Za-z_][A-Za-z0-9_]*)/g, '{$1}');
    paths[url] ??= {};
    paths[url][spec.method.toLowerCase()] = operationFor(spec);
  }

  for (const name of contractNames()) {
    const c = contracts[name];
    const url = `/v1${c.path}`.replace(/:([A-Za-z_][A-Za-z0-9_]*)/g, '{$1}');
    paths[url] ??= {};
    paths[url][c.method.toLowerCase()] = operationForContract(name, c);
  }

  // The five direct table/view reads. Hand-described because they are not RPCs and
  // have no catalog entry to generate from.
  const directReads: Array<[string, string, string, boolean]> = [
    ['/v1/listings', 'get', 'The marketplace feed (view `mobile_listings`). Guest-readable.', false],
    ['/v1/listings/media', 'get', 'Media rows for a batch of listings (`?ids=a,b,c`). Batched on purpose: PostgREST\'s 1000-row cap silently dropped photos when fetched globally.', false],
    ['/v1/listings/{id}', 'get', 'One publicly-visible listing with its media.', false],
    ['/v1/geography/sub-cities', 'get', 'All sub-cities with their city name (view `mobile_sub_cities`).', false],
    ['/v1/favorites', 'get', "The caller's favorited listing ids. RLS-scoped.", true],
    ['/v1/favorites/{listingId}', 'put', 'Favorite a listing. `profile_id` comes from the session, never the body.', true],
    ['/v1/favorites/{listingId}', 'delete', 'Un-favorite a listing.', true],
    ['/v1/saved-searches', 'get', "The caller's saved searches. RLS-scoped.", true],
    ['/v1/saved-searches', 'post', 'Create a saved search.', true],
    ['/v1/saved-searches/{id}', 'patch', "Replace a saved search's filters.", true],
    ['/v1/saved-searches/{id}', 'delete', 'Delete a saved search.', true],
  ];

  for (const [url, method, description, authed] of directReads) {
    paths[url] ??= {};
    paths[url][method] = {
      operationId: `${method}${url.replace(/[^A-Za-z]/g, '_')}`,
      summary: description.split('.')[0],
      description: `${description} Read inside the same \`SET LOCAL ROLE\` + \`request.jwt.claims\` transaction the RPCs use, so RLS applies unchanged.`,
      tags: [url.split('/')[2]],
      security: authed ? [{ bearerAuth: [] }, { sessionCookie: [] }] : [],
      responses: {
        200: { description: '`{ "data": …, "error": null }`' },
        ...(authed
          ? { 401: { description: '`unauthenticated`', content: { 'application/json': { schema: ERROR_ENVELOPE } } } }
          : {}),
        422: { description: '`invalid_input`', content: { 'application/json': { schema: ERROR_ENVELOPE } } },
      },
    };
  }

  const document = {
    openapi: '3.1.0',
    info: {
      title: 'Gezalink REST API',
      version: '1.0.0',
      description: [
        'The REST surface the two Expo apps use, replacing PostgREST.',
        '',
        `**${Object.keys(RPCS).length} RPC routes**, the five direct table/view reads, and **${contractNames().length} contract-first endpoints**`,
        '(v2: schemas in `packages/core-sdk/src/contracts/`, fully typed request and response).',
        '',
        'Generated from `apps/api/src/rpc/registry.ts`, which is itself assembled from the live',
        'Postgres catalog (`infra/postgres/extracted/`) and a hand-authored HTTP mapping. Do not',
        'edit this file — run `pnpm --filter @Gezalink/api-server generate:openapi`.',
        '',
        '### Envelope',
        '',
        '```',
        '200 → { "data": <T>,  "error": null }',
        '4xx → { "data": null, "error": "<code>", "message": "<code>" }',
        '```',
        '',
        '`error` carries the bare `RAISE EXCEPTION` code from the SQL function, verbatim. Both',
        'mobile apps use that string as a key into their own copy maps, so it is stable API.',
        '',
        '### Response payloads are not schematised',
        '',
        'Every function builds its own JSON with `jsonb_build_object` in its body, and the API',
        'passes it through untouched so payloads stay byte-identical to what PostgREST returned.',
        'Each operation names its Postgres return type; the inner shape is not derivable from the',
        'catalog and is deliberately not guessed at here.',
      ].join('\n'),
    },
    servers: [
      { url: 'https://api.gezalink.com', description: 'production' },
      { url: 'http://localhost:4000', description: 'local' },
    ],
    components: {
      securitySchemes: {
        bearerAuth: {
          type: 'http',
          scheme: 'bearer',
          description: 'Better Auth bearer token. What the Expo apps send.',
        },
        sessionCookie: {
          type: 'apiKey',
          in: 'cookie',
          name: 'gezalink.session_token',
          description: 'Better Auth session cookie. What a browser sends.',
        },
      },
    },
    paths,
  };

  writeFileSync(OUT, `${JSON.stringify(document, null, 2)}\n`);
  const operations = Object.values(paths).reduce((n, methods) => n + Object.keys(methods).length, 0);
  console.log(`[generate-openapi] wrote ${operations} operations across ${Object.keys(paths).length} paths to ${OUT}`);
}

main();
