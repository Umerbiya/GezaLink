import { NextRequest, NextResponse } from 'next/server';
import { processFomoCloseoutCron } from '@kiraylink/api/cron/fomo-closeout';
import { prisma } from '@kiraylink/database';

// GET /api/cron/fomo-closeout
//
// Enforces the FOMO expiration rule:
//   - Transitions rented/sold listings to 'closed' when fomo_expires_at is reached
//
// Secured by CRON_SECRET header.
export async function GET(request: NextRequest) {
  const secret = request.headers.get('x-cron-secret');

  if (process.env.CRON_SECRET && secret !== process.env.CRON_SECRET) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Advisory lock prevents overlapping runs if the scheduler fires twice
  // Using 2004 as specified
  const lockId = 2004;
  const [{ locked }] = await prisma.$queryRaw<[{ locked: boolean }]>`
    SELECT pg_try_advisory_lock(${lockId}) as locked
  `;

  if (!locked) {
    return NextResponse.json({ ok: false, error: 'Job already running' }, { status: 429 });
  }

  try {
    const result = await processFomoCloseoutCron();

    return NextResponse.json({ ok: true, ...result });
  } catch (err: any) {
    console.error('[cron/fomo-closeout] Error:', err);
    return NextResponse.json({ ok: false, error: err.message }, { status: 500 });
  } finally {
    await prisma.$executeRaw`SELECT pg_advisory_unlock(${lockId})`;
  }
}
