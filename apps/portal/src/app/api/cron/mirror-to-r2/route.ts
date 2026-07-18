import { NextRequest, NextResponse } from 'next/server';
import { runMirrorToR2Cron } from '@Gezalink/api/cron/mirror-to-r2';
import { prisma } from '@Gezalink/database';
import { isAuthorizedCron } from '@/lib/cron-auth';

// GET /api/cron/mirror-to-r2
//
// Phase 2 dual-write tail: mirrors ListingMedia storage keys uploaded by
// mobile clients (which write straight to Supabase via SQL RPCs, bypassing
// Node) into R2. Server-controlled paths already dual-write inline, so this
// is only for the last ~24h of mobile uploads. No-op when R2 config is absent.
//
// Secured by CRON_SECRET (x-cron-secret or Authorization: Bearer).
// Schedule: every 5 minutes.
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
    const result = await runMirrorToR2Cron();
    return NextResponse.json({ ok: true, ...result });
  } catch (err: any) {
    console.error('[cron/mirror-to-r2] Error:', err);
    return NextResponse.json({ ok: false, error: err.message }, { status: 500 });
  } finally {
    await prisma.$executeRaw`SELECT pg_advisory_unlock(${lockId})`;
  }
}
