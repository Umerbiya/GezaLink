import { NextRequest, NextResponse } from 'next/server';
import { runShowingReminderCron } from '@Gezalink/api/cron/showing-reminder';
import { prisma } from '@Gezalink/database';
import { isAuthorizedCron } from '@/lib/cron-auth';

// GET /api/cron/showing-reminder
//
// Sends the "1 hour before" reminder push to the assigned rep for every upcoming
// showing (pr-broker Part 12). Idempotent via ShowingRequest.reminder_sent_at.
//
// Secured by CRON_SECRET (x-cron-secret or Authorization: Bearer).
// Schedule: every 15 minutes ("*/15 * * * *")
export async function GET(request: NextRequest) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Advisory lock prevents overlapping runs if the scheduler fires twice.
  const lockId = 2010;
  const [{ locked }] = await prisma.$queryRaw<[{ locked: boolean }]>`
    SELECT pg_try_advisory_lock(${lockId}) as locked
  `;

  if (!locked) {
    return NextResponse.json({ ok: false, error: 'Job already running' }, { status: 429 });
  }

  try {
    const result = await runShowingReminderCron();
    return NextResponse.json({ ok: true, ...result });
  } catch (err: any) {
    console.error('[cron/showing-reminder] Error:', err);
    return NextResponse.json({ ok: false, error: err.message }, { status: 500 });
  } finally {
    await prisma.$executeRaw`SELECT pg_advisory_unlock(${lockId})`;
  }
}
