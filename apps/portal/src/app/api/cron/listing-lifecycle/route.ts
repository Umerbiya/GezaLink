import { NextRequest, NextResponse } from 'next/server';
import { processListingLifecycleCron } from '@kiraylink/api/cron/listing-lifecycle';
import { prisma } from '@kiraylink/database';

// GET /api/cron/listing-lifecycle
//
// Enforces the 30/60-day renewal rule:
//   - 30 days since last_renewed_at → is_demoted = true
//   - 60 days since last_renewed_at → deleted_at = NOW() (soft-delete)
//
// Secured by CRON_SECRET header.
// Schedule: daily at 02:00 UTC  ("0 2 * * *")
export async function GET(request: NextRequest) {
  const secret = request.headers.get('x-cron-secret');

  if (process.env.CRON_SECRET && secret !== process.env.CRON_SECRET) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Advisory lock prevents overlapping runs if the scheduler fires twice
  const lockId = 2001;
  const [{ locked }] = await prisma.$queryRaw<[{ locked: boolean }]>`
    SELECT pg_try_advisory_lock(${lockId}) as locked
  `;

  if (!locked) {
    return NextResponse.json({ ok: false, error: 'Job already running' }, { status: 429 });
  }

  try {
    const result = await processListingLifecycleCron();

    return NextResponse.json({ ok: true, ...result });
  } catch (err: any) {
    console.error('[cron/listing-lifecycle] Error:', err);
    return NextResponse.json({ ok: false, error: err.message }, { status: 500 });
  } finally {
    await prisma.$executeRaw`SELECT pg_advisory_unlock(${lockId})`;
  }
}
