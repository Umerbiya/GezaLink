import { NextRequest, NextResponse } from 'next/server';
import { processLeaseRenewalCron } from '@kiraylink/api/cron/lease-renewal';
import { prisma } from '@kiraylink/database';

// GET /api/cron/lease-renewal
//
// Notifies listing owners and the closing SubCity Admin when a lease
// renewal_due_at has passed and renewal_status is still 'upcoming'.
// Transitions renewal_status → 'notified'.
//
// Secured by CRON_SECRET header.
// Schedule: daily at 03:00 UTC  ("0 3 * * *")
export async function GET(request: NextRequest) {
  const secret = request.headers.get('x-cron-secret');

  if (process.env.CRON_SECRET && secret !== process.env.CRON_SECRET) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const lockId = 2003;
  const [{ locked }] = await prisma.$queryRaw<[{ locked: boolean }]>`
    SELECT pg_try_advisory_lock(${lockId}) as locked
  `;

  if (!locked) {
    return NextResponse.json({ ok: false, error: 'Job already running' }, { status: 429 });
  }

  try {
    const result = await processLeaseRenewalCron();

    return NextResponse.json({ ok: true, ...result });
  } catch (err: any) {
    console.error('[cron/lease-renewal] Error:', err);
    return NextResponse.json({ ok: false, error: err.message }, { status: 500 });
  } finally {
    await prisma.$executeRaw`SELECT pg_advisory_unlock(${lockId})`;
  }
}
