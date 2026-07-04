import { NextRequest, NextResponse } from 'next/server';
import { runSlaBreachCron } from '@kiraylink/api/cron/sla-breach';
import { prisma } from '@kiraylink/database';
import { isAuthorizedCron } from '@/lib/cron-auth';

// GET /api/cron/sla-breach
//
// Flags leads whose 2-hour SLA (Lead.sla_due_at) has elapsed without response:
// sets sla_breached = true and escalated_at for City Admin visibility (§2.6.4).
//
// Secured by CRON_SECRET (x-cron-secret or Authorization: Bearer).
// Schedule: every 15 minutes ("*/15 * * * *")
export async function GET(request: NextRequest) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  // Advisory lock prevents overlapping runs if the scheduler fires twice
  const lockId = 2005;
  const [{ locked }] = await prisma.$queryRaw<[{ locked: boolean }]>`
    SELECT pg_try_advisory_lock(${lockId}) as locked
  `;

  if (!locked) {
    return NextResponse.json({ ok: false, error: 'Job already running' }, { status: 429 });
  }

  try {
    const result = await runSlaBreachCron();
    return NextResponse.json({ ok: true, ...result });
  } catch (err: any) {
    console.error('[cron/sla-breach] Error:', err);
    return NextResponse.json({ ok: false, error: err.message }, { status: 500 });
  } finally {
    await prisma.$executeRaw`SELECT pg_advisory_unlock(${lockId})`;
  }
}
