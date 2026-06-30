import { NextResponse } from 'next/server';
import { prisma } from '@kiraylink/database';

export async function GET() {
  try {
    // Lightweight probe — just count rows, no heavy joins
    const [txCount, profileCount] = await Promise.all([
      prisma.listingTransaction.count(),
      prisma.profile.count(),
    ]);

    // Now try the full join used by the transactions page
    const sample = await prisma.listingTransaction.findMany({
      take: 1,
      include: {
        listing: {
          select: {
            id: true,
            title: true,
            property_type: true,
            purpose: true,
            status: true,
            sub_city: { select: { name: true } },
            local_broker: { select: { profile: { select: { full_name: true } } } },
            owner: { select: { full_name: true } },
          },
        },
        executed_by: { select: { full_name: true, role: true } },
        payout_requests: {
          select: {
            id: true,
            payout_type: true,
            status: true,
            amount: true,
            payee: { select: { full_name: true, role: true } },
          },
        },
        payments: {
          select: { id: true, status: true, amount: true, confirmed_at: true },
        },
      },
      orderBy: { closed_at: 'desc' },
    });

    return NextResponse.json({
      ok: true,
      txCount,
      profileCount,
      sample: sample.length > 0 ? sample[0].id : 'no rows',
    });
  } catch (err: any) {
    return NextResponse.json(
      { ok: false, error: err.message, code: err.code, meta: err.meta },
      { status: 500 },
    );
  }
}
