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

  // 2007, not 2009. This route and /api/cron/contact-attempt-expiry both used
  // 2009, and cron-entry.ts fires both on the same "*/5 * * * *" trigger through
  // one Promise.all — so they contended on one lock and whichever lost returned
  // 429 and skipped its run entirely. Both jobs have been firing at roughly half
  // their intended rate, nondeterministically, with no error to show for it.
  // 2007 was the one unused id in the 20xx block. See
  // docs/api/phase-3-findings.md §4; apps/api/src/routes/internal/index.ts holds
  // the same id so the two callers contend per job, which is what makes running
  // both during the Phase 7/9 transition safe.
  const lockId = 2007;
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
