import { prisma } from '@Gezalink/database';
import { getRedis } from '@Gezalink/api/redis';

import { createReadyHandler } from '@/lib/readiness';

// GET /api/ready
//
// Readiness (R4.3, AUD-034): Postgres `SELECT 1` and Redis `PING`, 2 s each, 503 when either fails. The compose healthcheck
// points here; `/api/health` stays the cheap liveness check. `force-dynamic` matters: a handler with no dynamic input can be
// prerendered at build time, and a readiness answer frozen at build would always be 200. Excluded from the proxy's matcher like
// every `/api/*` route, so there is no locale redirect and no auth lookup.
export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

export const GET = createReadyHandler(
  {
    database: async () => {
      await prisma.$queryRaw`SELECT 1`;
    },
    redis: async () => {
      if (!process.env.REDIS_URL) return 'skipped';
      const redis = (await getRedis()) as { ping?: () => Promise<unknown> } | null;
      if (!redis?.ping) throw new Error('redis client unavailable');
      await redis.ping();
    },
  },
  console,
);
