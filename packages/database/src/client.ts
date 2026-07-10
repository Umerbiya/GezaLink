import { PrismaClient } from '@prisma/client';
import { Pool } from 'pg';
import { PrismaPg } from '@prisma/adapter-pg';

// Enforce that all DB traffic flows through the pgBouncer transaction-mode pooler (port 6543).
// connection_limit=1 is mandatory in serverless environments to prevent pool exhaustion.
// The DATABASE_URL must be the pooler URL — not the direct Postgres port (5432).
const ensurePoolerUrl = () => {
  const url = process.env.DATABASE_URL;
  if (!url) return; // Bypassed during Next.js build-time execution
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

const prismaClientSingleton = () => {
  if (!process.env.DATABASE_URL) {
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
  ensurePoolerUrl();

  // In serverless production, many function instances each run this process, so
  // every instance must hold at most one pooled connection and release it
  // immediately (pgBouncer transaction mode) to avoid exhausting the pool.
  //
  // Locally there is a single long-running process. A one-connection pool that
  // is torn down on every release cannot service the concurrent queries a page
  // fires (e.g. the homepage's parallel Promise.all + unstable_cache calls),
  // so connection acquisition exceeds connectionTimeoutMillis and Prisma throws
  // "timeout exceeded when trying to connect". Give dev a normal pool instead.
  const isProduction = process.env.NODE_ENV === 'production';

  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    min: 0,
    max: isProduction ? 1 : 15,
    idleTimeoutMillis: isProduction ? 0 : 30_000, // prod: release immediately (pgbouncer txn mode)
    connectionTimeoutMillis: isProduction ? 10_000 : 30_000,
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
  prismaGlobal: ReturnType<typeof prismaClientSingleton>;
} & typeof global;

const prisma = globalThis.prismaGlobal ?? prismaClientSingleton();

export default prisma;

if (process.env.NODE_ENV !== 'production') {
  globalThis.prismaGlobal = prisma;
}
