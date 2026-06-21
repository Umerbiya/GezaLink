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
    return new Proxy({}, {
      get: () => new Proxy({}, { get: () => () => Promise.resolve() })
    }) as unknown as PrismaClient;
  }
  ensurePoolerUrl();

  const isCron = process.env.IS_CRON_JOB === 'true';
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    min: isCron ? 1 : 2,
    max: isCron ? 5 : 10,
    idleTimeoutMillis: 30000,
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
