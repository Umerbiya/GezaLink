import { NextRequest, NextResponse } from 'next/server';
import { processSavedSearchesCron } from '@kiraylink/api/cron/notify-saved-searches';
import { prisma } from '@kiraylink/database';
import { isAuthorizedCron } from '@/lib/cron-auth';

// GET /api/cron/notify-saved-searches
//
// Finds new listings matching each SavedSearch's filters, writes an
// InAppNotification, and advances SavedSearch.last_notified_at (§4.6 / C6).
//
// Secured by CRON_SECRET (x-cron-secret or Authorization: Bearer).
// Schedule: hourly ("30 * * * *")
export async function GET(request: NextRequest) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Advisory lock prevents overlapping runs if the scheduler fires twice
  const lockId = 2006;
  const [{ locked }] = await prisma.$queryRaw<[{ locked: boolean }]>`
    SELECT pg_try_advisory_lock(${lockId}) as locked
  `;

  if (!locked) {
    return NextResponse.json({ ok: false, error: 'Job already running' }, { status: 429 });
  }

  try {
    await processSavedSearchesCron();
    return NextResponse.json({ ok: true });
  } catch (err: any) {
    console.error('[cron/notify-saved-searches] Error:', err);
    return NextResponse.json({ ok: false, error: err.message }, { status: 500 });
  } finally {
    await prisma.$executeRaw`SELECT pg_advisory_unlock(${lockId})`;
  }
}
