import { NextRequest, NextResponse } from 'next/server';
import { runMediaReconcileCron } from '@kiraylink/api/cron/media-reconcile';
import { prisma } from '@kiraylink/database';
import { isAuthorizedCron } from '@/lib/cron-auth';

// GET /api/cron/media-reconcile
//
// Reconciles Supabase Storage against the DB (§6.4): reports broken media /
// document rows (object missing), reaps orphan objects past a 24h grace window,
// and re-submits stuck/failed watermark jobs.
//
// Secured by CRON_SECRET (x-cron-secret or Authorization: Bearer).
// Schedule: daily ("0 5 * * *")
export async function GET(request: NextRequest) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Advisory lock prevents overlapping runs if the scheduler fires twice
  const lockId = 2008;
  const [{ locked }] = await prisma.$queryRaw<[{ locked: boolean }]>`
    SELECT pg_try_advisory_lock(${lockId}) as locked
  `;

  if (!locked) {
    return NextResponse.json({ ok: false, error: 'Job already running' }, { status: 429 });
  }

  try {
    const result = await runMediaReconcileCron();
    return NextResponse.json({ ok: true, ...result });
  } catch (err: any) {
    console.error('[cron/media-reconcile] Error:', err);
    return NextResponse.json({ ok: false, error: err.message }, { status: 500 });
  } finally {
    await prisma.$executeRaw`SELECT pg_advisory_unlock(${lockId})`;
  }
}
