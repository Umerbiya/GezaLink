import { PrismaClient } from '@prisma/client/edge';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';
import { getCloudflareContext } from '@opennextjs/cloudflare';

// On Cloudflare Workers, raw TCP to the Supabase pooler is unreliable (cold TCP
// handshakes routinely exceed the connect timeout), so DB access instead goes
// through the Hyperdrive binding declared in wrangler.jsonc. Hyperdrive is itself
// a transaction-mode pooler, so it's wired to DIRECT_URL (port 5432) rather than
// the app-level pgBouncer pooler used everywhere else — stacking two transaction
// poolers causes SET-state and prepared-statement conflicts.
// Outside Workers (local dev, Prisma CLI, seed scripts) this falls back to
// DATABASE_URL, which must remain the pgBouncer pooler per ensurePoolerUrl() below.
const resolveConnectionString = (): { url: string | undefined; isHyperdrive: boolean } => {
  try {
    const env = getCloudflareContext().env as { HYPERDRIVE?: { connectionString?: string } };
    if (env.HYPERDRIVE?.connectionString) return { url: env.HYPERDRIVE.connectionString, isHyperdrive: true };
  } catch {
    // Not running inside a Cloudflare Workers request (local dev, migrations, seed scripts).
  }
  return { url: process.env.DATABASE_URL, isHyperdrive: false };
};

// Enforce that non-Hyperdrive DB traffic flows through the pgBouncer transaction-mode
// pooler (port 6543). connection_limit=1 is mandatory in serverless environments to
// prevent pool exhaustion. Hyperdrive-proxied traffic is exempt — Hyperdrive does its
// own pooling against the direct connection and uses a different URL shape.
const ensurePoolerUrl = (url: string) => {
  if (process.env.NODE_ENV === 'production') {
    if (!url.includes('pgbouncer=true') || !url.includes(':6543')) {
      throw new Error(
        '[Prisma] FATAL: DATABASE_URL must use the Supabase pgBouncer pooler ' +
        '(port 6543 with ?pgbouncer=true). Direct connections will exhaust the pool.'
      );
    }
    if (!url.includes('connection_limit=1')) {
      // Not fatal — but warn loudly so it surfaces in production logs
      console.warn(
        '[Prisma] WARNING: connection_limit=1 is missing from DATABASE_URL. ' +
        'Add it to prevent connection storms in serverless deployments.'
      );
    }
  }
};

const buildClient = ({ url: connectionString, isHyperdrive }: ReturnType<typeof resolveConnectionString>) => {
  if (!connectionString) {
    const noop = () => Promise.resolve(undefined);
    const arrayOp = () => Promise.resolve([]);
    const countOp = () => Promise.resolve(0);
    const modelProxy = new Proxy({}, {
      get: (_t, method: string) => {
        if (method === 'count') return countOp;
        if (method === 'findMany' || method === 'findUnique' || method === 'findFirst') return arrayOp;
        return noop;
      }
    });
    return new Proxy({}, {
      get: (_t, prop: string) => {
        if (prop === '$queryRaw' || prop === '$executeRaw') return arrayOp;
        if (prop === '$transaction') return (fns: any[]) => Promise.all(fns.map((f: any) => typeof f === 'function' ? f() : Promise.resolve(f)));
        return modelProxy;
      }
    }) as unknown as PrismaClient;
  }
  if (!isHyperdrive) ensurePoolerUrl(connectionString);

  // In serverless production, many function instances each run this process, so
  // every instance must hold at most one pooled connection and release it
  // immediately (pgBouncer transaction mode) to avoid exhausting the pool.
  //
  // Locally there is a single long-running process. A one-connection pool that
  // is torn down on every release cannot service the concurrent queries a page
  // fires (e.g. the homepage's parallel Promise.all + unstable_cache calls),
  // so connection acquisition exceeds connectionTimeoutMillis and Prisma throws
  // "timeout exceeded when trying to connect". Give dev a normal pool instead.
  //
  // On the Hyperdrive/Workers path this client is created PER REQUEST (see
  // resolveClient below), so its pool only needs to cover a single request's
  // concurrent queries — a small max is sufficient, and Hyperdrive pools the
  // actual origin connections for us.
  const isProduction = process.env.NODE_ENV === 'production';

  const pool = new Pool({
    connectionString,
    min: 0,
    max: isHyperdrive ? 5 : isProduction ? 1 : 15,
    idleTimeoutMillis: isHyperdrive ? 30_000 : isProduction ? 0 : 30_000, // prod pgbouncer: release immediately
    connectionTimeoutMillis: isProduction ? 10_000 : 30_000,
    // query_timeout bounds query execution client-side so a request can never hang
    // indefinitely and get force-cancelled by the Workers runtime ("your code hung
    // and would never generate a response" -> HTTP 500). It is a pure client-side
    // timer, so — unlike statement_timeout — it sends nothing to the server and is
    // safe through Hyperdrive's transaction pooler (which does not preserve SET
    // state). A timed-out client is destroyed and evicted from the pool, so the
    // next request gets a fresh connection.
    ...(isHyperdrive ? { query_timeout: 20_000 } : {}),
    allowExitOnIdle: true,
    keepAlive: true,
    keepAliveInitialDelayMillis: 10_000,
  });
  const adapter = new PrismaPg(pool);

  return new PrismaClient({
    adapter,
    log: [
      { level: 'error',  emit: 'stdout' },
      { level: 'warn',   emit: 'stdout' },
      // Uncomment in staging to catch slow queries:
      // { level: 'query',  emit: 'stdout' },
    ],
  });
};

declare const globalThis: {
  prismaGlobal?: ReturnType<typeof buildClient>;
} & typeof global;

// Per-request clients for the Hyperdrive/Workers path. On Cloudflare Workers a network
// socket opened in one request handler CANNOT be reused by another ("Cannot perform I/O
// on behalf of a different request" — https://developers.cloudflare.com/hyperdrive/observability/troubleshooting/).
// A module-level singleton pool therefore hangs when a later request reuses a connection
// the previous request opened, which the runtime eventually kills as a "hung" request
// (intermittent HTTP 500s). Cloudflare's prescribed fix is to create a fresh DB client
// per request; Hyperdrive already pools origin connections, so this adds no connect
// latency. We key one client per request off the request's ExecutionContext so all
// queries within a single request share one client, while different requests get their
// own. Non-Hyperdrive paths (local dev, Prisma CLI, seed) keep a shared singleton — those
// run in a single long-lived process where reuse is both safe and desirable.
const requestClients = new WeakMap<object, ReturnType<typeof buildClient>>();

const resolveClient = (): ReturnType<typeof buildClient> => {
  const resolved = resolveConnectionString();
  if (resolved.isHyperdrive) {
    let requestKey: object | undefined;
    try {
      const ctx = getCloudflareContext().ctx as unknown;
      if (ctx && typeof ctx === 'object') requestKey = ctx as object;
    } catch {
      // No request context available.
    }
    if (requestKey) {
      const cached = requestClients.get(requestKey);
      if (cached) return cached;
      const client = buildClient(resolved);
      requestClients.set(requestKey, client);
      return client;
    }
    // Hyperdrive resolved but no usable per-request key (should not happen inside a
    // Workers request). Fall back to a shared client — no worse than the historical
    // behavior, and avoids creating a client on every property access.
    return (globalThis.prismaGlobal ??= buildClient(resolved));
  }
  // Non-Hyperdrive: a single shared client is correct for a long-running process.
  return (globalThis.prismaGlobal ??= buildClient(resolved));
};

// Preserve the historical `import prisma from '@Gezalink/database/client'` default-export
// singleton API: this Proxy transparently routes every access to the correct client for
// the current execution context (per-request on Workers, shared elsewhere).
const prisma = new Proxy({} as ReturnType<typeof buildClient>, {
  get: (_target, prop) => {
    const client = resolveClient() as object;
    const value = Reflect.get(client, prop);
    return typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(client) : value;
  },
}) as ReturnType<typeof buildClient>;

export default prisma;
