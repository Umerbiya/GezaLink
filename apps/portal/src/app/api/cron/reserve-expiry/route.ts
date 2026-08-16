import { NextRequest, NextResponse } from 'next/server';
import { runReserveExpiryCron } from '@Gezalink/api/cron/reserve-expiry';
import { prisma } from '@Gezalink/database';
import { isAuthorizedCron } from '@/lib/cron-auth';

// GET /api/cron/reserve-expiry
//
// §6 two-tier reserve (Phase 3): reopens a Tier-2 `reserved` single-unit listing
// whose 72h TTL (reserved_deadline_at) lapsed with no ListingTransaction, and
// revives + consolidated-notifies its suspended backup-offer queue.
//
// Secured by CRON_SECRET (x-cron-secret or Authorization: Bearer).
// Schedule: hourly ("45 * * * *").
export async function GET(request: NextRequest) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Advisory lock prevents overlapping runs if the scheduler fires twice.
  const lockId = 2012;
  const [{ locked }] = await prisma.$queryRaw<[{ locked: boolean }]>`
    SELECT pg_try_advisory_lock(${lockId}) as locked
  `;

  if (!locked) {
    return NextResponse.json({ ok: false, error: 'Job already running' }, { status: 429 });
  }

  try {
    const result = await runReserveExpiryCron();
    return NextResponse.json({ ok: true, ...result });
  } catch (err: any) {
    console.error('[cron/reserve-expiry] Error:', err);
    return NextResponse.json({ ok: false, error: err.message }, { status: 500 });
  } finally {
    await prisma.$executeRaw`SELECT pg_advisory_unlock(${lockId})`;
  }
}
