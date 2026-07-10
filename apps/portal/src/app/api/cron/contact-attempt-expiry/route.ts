import { NextRequest, NextResponse } from 'next/server';
import { runContactAttemptExpiryCron } from '@Gezalink/api/cron/contact-attempt-expiry';
import { prisma } from '@Gezalink/database';
import { isAuthorizedCron } from '@/lib/cron-auth';

// GET /api/cron/contact-attempt-expiry
//
// Marks PENDING ContactAttempts past their expiry as `expired` so the Call Center
// queue only shows live requests (§4.1). Secured by CRON_SECRET.
// Schedule: every 5 minutes ("*/5 * * * *").
export async function GET(request: NextRequest) {
  if (!isAuthorizedCron(request)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const lockId = 2009;
  const [{ locked }] = await prisma.$queryRaw<[{ locked: boolean }]>`
    SELECT pg_try_advisory_lock(${lockId}) as locked
  `;
  if (!locked) {
    return NextResponse.json({ ok: false, error: 'Job already running' }, { status: 429 });
  }

  try {
    const result = await runContactAttemptExpiryCron();
    return NextResponse.json({ ok: true, ...result });
  } catch (err) {
    console.error('[cron/contact-attempt-expiry] Error:', err);
    const message = err instanceof Error ? err.message : 'Internal error';
    return NextResponse.json({ ok: false, error: message }, { status: 500 });
  } finally {
    await prisma.$executeRaw`SELECT pg_advisory_unlock(${lockId})`;
  }
}
