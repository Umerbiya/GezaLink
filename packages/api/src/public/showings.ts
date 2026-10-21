'use server';

import { prisma } from '@Gezalink/database';
import { getServerSession } from '../auth';
import { callRpcAs } from '../rpc-core';
import { resolveMediaUrl } from '../media-url';

export type Result<T = void> = { data?: T; error?: string };

/**
 * A tenant's showing (property viewing) with the listing summary the appointments
 * UI needs — the web counterpart of the mobile `get_my_appointments` RPC shape
 * (`services/supabase/appointments-repo.ts`). `status` is the raw `ShowingStatus`;
 * the client derives the coarse bucket + "expired" state from it + `scheduled_at`.
 * Phase 2.6: rows are the customer's, and carry the advisor and the executor.
 */
export interface TenantShowing {
  id: string;
  status: string;
  cancel_reason: string | null;
  scheduled_at: string | null;
  client_confirmed: boolean;
  created_at: string;
  /** Who is handling this customer's request, and who will conduct the visit. */
  advisor: { name: string; phone: string | null } | null;
  executor_name: string | null;
  listing: {
    id: string;
    title: string;
    price: string;
    purpose: string;
    subcity: string;
    city: string;
    cover_image: string | null;
  };
}

async function assertTenantSession() {
  const { data: { user }, error } = await getServerSession();
  if (error || !user) return { user: null, error: 'UNAUTHENTICATED' as const };

  const profile = await prisma.profile.findUnique({
    where: { id: user.id },
  });
  if (!profile || profile.role !== 'tenant') {
    return { user: null, error: 'UNAUTHORIZED' as const };
  }

  return { user, profile, error: null };
}

/**
 * Cancel one of my showings, before it starts. The rule is the SQL
 * `cancel_showing` — authorized through `_actor_customer()` and the showing's
 * `customer_id`, `cancel_reason = 'customer_cancelled'`, `showing_not_cancellable`
 * once it is `in_progress` — called as the signed-in user, so the web and the
 * mobile apps share one implementation.
 */
// permissions: n/a — authorized in SQL: the SECURITY DEFINER function resolves the caller from auth.uid() (_actor_customer / party check), so the matrix has nothing further to add; the showing must belong to the caller's customer and not be in_progress
export async function cancelShowing(showingId: string): Promise<Result> {
  const { user, error } = await assertTenantSession();
  if (error || !user) return { error };

  const res = await callRpcAs({ id: user.id }, 'cancel_showing', {
    p_showing_id: { value: showingId, cast: 'uuid' },
  });
  if (res.error) return { error: res.error.message };
  return { data: undefined };
}
// permissions: n/a — confined to the signed-in user's own rows: the session user id is the only key the query uses (customer.profile_id = session user, reads only)
export async function getTenantShowings(): Promise<Result<TenantShowing[]>> {
  const { user, error } = await assertTenantSession();
  if (error || !user) return { error };

  try {
    const showings = await prisma.showingRequest.findMany({
      // Keyed by the customer (Phase 2.6), not by the legacy client_id.
      where: { customer: { profile_id: user.id } },
      select: {
        id: true,
        status: true,
        cancel_reason: true,
        executor: { select: { full_name: true } },
        requirement: { select: { current_advisor: { select: { full_name: true, phone_number: true } } } },
        scheduled_at: true,
        client_confirmed: true,
        created_at: true,
        listing: {
          select: {
            id: true,
            title: true,
            price: true,
            purpose: true,
            sub_city: { select: { name: true, city: { select: { name: true } } } },
            media: {
              where: { media_type: 'image' }, // cover thumbnail — never a video row
              select: { watermarked_url: true },
              orderBy: { created_at: 'asc' },
              take: 1,
            },
          },
        },
      },
      orderBy: { created_at: 'desc' },
    });

    const data: TenantShowing[] = showings.map((s) => ({
      id: s.id,
      status: s.status,
      cancel_reason: s.cancel_reason,
      scheduled_at: s.scheduled_at?.toISOString() ?? null,
      client_confirmed: s.client_confirmed,
      created_at: s.created_at.toISOString(),
      advisor: s.requirement?.current_advisor
        ? { name: s.requirement.current_advisor.full_name, phone: s.requirement.current_advisor.phone_number }
        : null,
      executor_name: s.executor?.full_name ?? null,
      listing: {
        id: s.listing.id,
        title: s.listing.title,
        price: s.listing.price.toString(),
        purpose: s.listing.purpose,
        subcity: s.listing.sub_city.name,
        city: s.listing.sub_city.city.name,
        cover_image: resolveMediaUrl(s.listing.media[0]?.watermarked_url),
      },
    }));

    return { data };
  } catch (err) {
    console.error('getTenantShowings error:', err);
    return { error: 'INTERNAL_SERVER_ERROR' };
  }
}
