import { NextRequest, NextResponse } from 'next/server';
import { processBoostExpiryCron } from '@kiraylink/api/cron/boost-expiry';
import { prisma } from '@kiraylink/database';

// GET /api/cron/boost-expiry
//
// Flips Listing.is_boosted = false when all confirmed ListingBoostRecords
// for a listing have passed their expires_at timestamp.
//
// Secured by CRON_SECRET header.
// Schedule: hourly  ("0 * * * *")
export async function GET(request: NextRequest) {
  const secret = request.headers.get('x-cron-secret');

  if (process.env.CRON_SECRET && secret !== process.env.CRON_SECRET) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const lockId = 2002;
  const [{ locked }] = await prisma.$queryRaw<[{ locked: boolean }]>`
    SELECT pg_try_advisory_lock(${lockId}) as locked
  `;

  if (!locked) {
    return NextResponse.json({ ok: false, error: 'Job already running' }, { status: 429 });
  }

  try {
    const result = await processBoostExpiryCron();

    return NextResponse.json({ ok: true, ...result });
  } catch (err: any) {
    console.error('[cron/boost-expiry] Error:', err);
    return NextResponse.json({ ok: false, error: err.message }, { status: 500 });
  } finally {
    await prisma.$executeRaw`SELECT pg_advisory_unlock(${lockId})`;
  }
}
