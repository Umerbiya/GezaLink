/**
 * Generate `packages/api-client/src/generated.ts` from the registry — migration
 * plan §3.3's third consumer.
 *
 * Run: `pnpm --filter @Gezalink/api-server generate:client`
 *
 * ---------------------------------------------------------------------------
 * What is generated, and what is deliberately not
 * ---------------------------------------------------------------------------
 * Generated: the route table (name → method, path, which arguments are path
 * parameters, whether they travel in the query string) and the **argument** types.
 * Those all come from the live catalog, so they cannot drift from the database.
 *
 * Not generated: **return** types. Every function builds its own JSON with
 * `jsonb_build_object` inside its body, and nothing in the catalog describes that
 * shape. A guessed return type is worse than `unknown`: it type-checks, and then
 * a field the app reads turns out not to exist at runtime. `Rpc<T>` is generic
 * instead, so each app keeps naming its own row types — which is exactly what
 * `marketplace-app/src/services/**` and `partner-app/src/services/**` already do
 * (`rpc<BrokerDeal[]>('list_broker_deals', …)`).
 *
 * ---------------------------------------------------------------------------
 * Must type-check under React Native's TS config (§3.7)
 * ---------------------------------------------------------------------------
 * So the emitted file has **no imports at all** — no zod, no Node types, no DOM
 * lib beyond `fetch`, which React Native provides. It is types and one plain
 * object literal.
 */

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { RPCS, type PgType } from '../src/rpc/registry.ts';

const here = dirname(fileURLToPath(import.meta.url));
const OUT = resolve(here, '../../../packages/api-client/src/generated.ts');

/**
 * Postgres type → TypeScript type.
 *
 * `numeric` is `string | number`: the API accepts both and normalises to a string
 * to preserve precision, and both mobile apps currently send a JS number for
 * `p_price` and `p_amount`. Widening here rather than forcing a change to 40 call
 * sites is the difference between Phase 8 being a swap and being a refactor.
 *
 * `jsonb` is `unknown` for the same reason the server does not validate it: the
 * payload's shape is decided inside the SQL function, and `upsert_broker_listing`'s
 * `p_payload` differs from `close_broker_deal`'s.
 */
const TS_TYPES: Record<PgType, string> = {
  uuid: 'string',
  'uuid[]': 'string[]',
  text: 'string',
  'text[]': 'string[]',
  integer: 'number',
  numeric: 'string | number',
  boolean: 'boolean',
  date: 'string',
  jsonb: 'unknown',
  'timestamp with time zone': 'string',
};

function main(): void {
  const names = Object.keys(RPCS).sort();

  const argTypes: string[] = [];
  const routes: string[] = [];

  for (const name of names) {
    const spec = RPCS[name];

    // Server-supplied arguments (`p_ip`) are not part of the client's surface.
    const clientArgs = spec.args.filter((a) => !(a.name in spec.serverBound));

    if (clientArgs.length === 0) {
      argTypes.push(`/** \`${spec.method} ${spec.path}\` — ${spec.summary} Takes no arguments. */`);
      argTypes.push(`export type ${typeName(name)} = Record<never, never>;`);
    } else {
      argTypes.push(`/** \`${spec.method} ${spec.path}\` — ${spec.summary} */`);
      argTypes.push(`export type ${typeName(name)} = {`);
      for (const arg of clientArgs) {
        const optional = arg.required ? '' : '?';
        const note = arg.required
          ? ''
          : ' // optional: omit the key to use the Postgres default; null sets NULL';
        argTypes.push(`  ${arg.name}${optional}: ${TS_TYPES[arg.pgType]} | null;${note}`);
      }
      argTypes.push('};');
    }
    argTypes.push('');

    const pathBound = Object.entries(spec.pathBound)
      .map(([argName, param]) => `${argName}: '${param}'`)
      .join(', ');
    routes.push(
      `  ${name}: { method: '${spec.method}', path: '${spec.path}', auth: '${spec.auth}', ` +
        `source: '${spec.inputSource}', pathBound: {${pathBound ? ` ${pathBound} ` : ''}}, ` +
        `arrayArgs: [${spec.args
          .filter((a) => a.pgType.endsWith('[]'))
          .map((a) => `'${a.name}'`)
          .join(', ')}] },`,
    );
  }

  const file = `// GENERATED FILE — do not edit.
//
// Produced by \`apps/api/scripts/generate-client.ts\` from
// \`apps/api/src/rpc/registry.ts\`, which is itself assembled from the live Postgres
// catalog. Regenerate with:
//
//   pnpm --filter @Gezalink/api-server generate:client
//
// ${names.length} routes. Argument types come from the catalog and therefore cannot
// drift from the database. **Return types are not generated** — every function
// builds its own JSON in its body and the catalog does not describe that shape, so
// each call site names its own type (see ./index.ts).
//
// No imports, by design: this file has to type-check under React Native's TS
// config, where there is no Node and no DOM lib.

/** How one route is addressed. */
export type RouteSpec = {
  method: 'GET' | 'POST' | 'PATCH' | 'PUT' | 'DELETE';
  path: string;
  auth: 'required' | 'public';
  /** Where non-path arguments travel. */
  source: 'query' | 'body';
  /** Postgres argument name → path parameter name. */
  pathBound: Record<string, string>;
  /** Array-typed arguments, which are comma-joined in a query string. */
  arrayArgs: string[];
};

export const ROUTES = {
${routes.join('\n')}
} as const satisfies Record<string, RouteSpec>;

export type RpcName = keyof typeof ROUTES;

// ---------------------------------------------------------------------------
// Argument types, one per route
// ---------------------------------------------------------------------------

${argTypes.join('\n')}
/** Every route's argument type, keyed by name. */
export type RpcArgs = {
${names.map((n) => `  ${n}: ${typeName(n)};`).join('\n')}
};
`;

  mkdirSync(dirname(OUT), { recursive: true });
  writeFileSync(OUT, file);
  console.log(`[generate-client] wrote ${names.length} routes to ${OUT}`);
}

/** `owner_create_listing` → `OwnerCreateListingArgs` */
function typeName(rpc: string): string {
  return `${rpc
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('')}Args`;
}

main();
