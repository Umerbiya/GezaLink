import { NextRequest, NextResponse } from 'next/server';
import { processNotificationRetries } from '@kiraylink/api';
import { prisma } from '@kiraylink/database';

// GET /api/cron/notifications
//
// Retries failed notifications up to 3 attempts.
// After 3 failures → dispatches Telegram alert to all Super Admins.
//
// Secured by CRON_SECRET header. Schedule this via Vercel Cron or an
// external scheduler (e.g. cron-job.org) to fire every 15 minutes:
//   {"path": "/api/cron/notifications", "schedule": "*/15 * * * *"}
export async function GET(request: NextRequest) {
  const secret = request.headers.get('x-cron-secret');

  // In production, enforce the secret. Skip the check if not configured
  // (allows local dev runs without secrets).
  if (
    process.env.CRON_SECRET &&
    secret !== process.env.CRON_SECRET
  ) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  try {
    // Acquire advisory lock using a unique constant integer for this cron job
    const lockId = 1001; 
    const [{ locked }] = await prisma.$queryRaw<[{ locked: boolean }]>`
      SELECT pg_try_advisory_lock(${lockId}) as locked
    `;

    if (!locked) {
      return NextResponse.json({ ok: false, error: 'Job already running' }, { status: 429 });
    }

    try {
      const result = await processNotificationRetries();

      return NextResponse.json({
        ok: true,
        retried: result.retried,
        alerted: result.alerted,
        timestamp: new Date().toISOString(),
      });
    } finally {
      await prisma.$executeRaw`SELECT pg_advisory_unlock(${lockId})`;
    }
  } catch (err: any) {
    console.error('[cron/notifications] Error:', err);
    return NextResponse.json(
      { ok: false, error: err.message },
      { status: 500 },
    );
  }
}
