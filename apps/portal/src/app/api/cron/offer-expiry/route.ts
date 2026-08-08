import { NextRequest, NextResponse } from 'next/server';
import { runOfferExpiryCron } from '@Gezalink/api/cron/offer-expiry';
import { prisma } from '@Gezalink/database';
import { isAuthorizedCron } from '@/lib/cron-auth';

// GET /api/cron/offer-expiry
//
// Reaps stale offer negotiations (managed-offer audit — P2):
//  - reminds the awaiting party once an `awaiting_*` offer has been idle >= 3 days,
//  - expires it (terminal `expired` status) once idle >= 7 days.
// Covers owner-direct offers the advisor SLA queue never touches.
//
// Secured by CRON_SECRET (x-cron-secret or Authorization: Bearer).
// Schedule: daily ("0 4 * * *").
export async function GET(request: NextRequest) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Advisory lock prevents overlapping runs if the scheduler fires twice
  const lockId = 2011;
  const [{ locked }] = await prisma.$queryRaw<[{ locked: boolean }]>`
    SELECT pg_try_advisory_lock(${lockId}) as locked
  `;

  if (!locked) {
    return NextResponse.json({ ok: false, error: 'Job already running' }, { status: 429 });
  }

  try {
    const result = await runOfferExpiryCron();
    return NextResponse.json({ ok: true, ...result });
  } catch (err: any) {
    console.error('[cron/offer-expiry] Error:', err);
    return NextResponse.json({ ok: false, error: err.message }, { status: 500 });
  } finally {
    await prisma.$executeRaw`SELECT pg_advisory_unlock(${lockId})`;
  }
}
