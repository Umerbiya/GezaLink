import { NextRequest, NextResponse } from 'next/server';
import { runOfferSlaCron } from '@Gezalink/api/cron/offer-expiry';
import { prisma } from '@Gezalink/database';
import { isAuthorizedCron } from '@/lib/cron-auth';

// GET /api/cron/offer-expiry
//
// The §4 SLA ghost ladder (Phase 5) — replaces the old 3d/7d idle-expiry pass:
//  - 12h idle: auto-SMS the party whose turn it is,
//  - 48h idle: offer → `ghost` (call-center queue; waiting party sees "following up"),
//  - terminal exit (≥3 call attempts / ≥5 days ghost): offer → `expired`, tenant
//    gets the decline-recovery deep-link, listing flagged for re-verification.
// Covers owner-direct offers the advisor SLA queue never touches.
//
// Secured by CRON_SECRET (x-cron-secret or Authorization: Bearer).
// Schedule: hourly ("0 * * * *").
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
    const result = await runOfferSlaCron();
    return NextResponse.json({ ok: true, ...result });
  } catch (err: any) {
    console.error('[cron/offer-expiry] Error:', err);
    return NextResponse.json({ ok: false, error: err.message }, { status: 500 });
  } finally {
    await prisma.$executeRaw`SELECT pg_advisory_unlock(${lockId})`;
  }
}
