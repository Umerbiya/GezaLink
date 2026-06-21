'use server';
import { err, appError } from './errors';

import { prisma } from '@kiraylink/database';
import { ensureListingActor } from './listings';
import crypto from 'crypto';

export async function createPaymentIntent(listingId: string, amount: number, provider: 'chapa' | 'telebirr') {
  try {
    const actor = await ensureListingActor();
    if (!['super_admin', 'city_admin', 'subcity_admin'].includes(actor.role)) {
      throw new Error('Unauthorized');
    }

    // Generate Idempotency Key (tx_ref) server-side securely
    const txRef = `KIRAYLINK-TX-${Date.now()}-${crypto.randomBytes(6).toString('hex').toUpperCase()}`;

    const intent = await (prisma as any).paymentIntent.create({
      data: {
        listing_id: listingId,
        tx_ref: txRef,
        provider: provider as any,
        amount,
        status: 'pending',
      }
    });

    return { data: intent, error: null };
  } catch (e: any) {
    console.error('[Error]', e);
    return err('INTERNAL', 'An unexpected error occurred');
  }
}
