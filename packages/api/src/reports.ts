'use server';

import { prisma, type Prisma } from '@Gezalink/database';
import { appError } from './errors';
import { authorizeCould } from './domain/authorize';

/**
 * Platform reports (pr.web-portal §1.7). All list reports are cursor-paginated
 * (never offset) and Decimal-safe (amounts serialized as strings). Super Admin
 * sees platform-wide data; City Admin is scoped to their city (§2.9).
 */

const PAGE = 50;

interface Paged<T> {
  data: T[];
  nextCursor: string | null;
  error: null;
}
type ReportResult<T> = Paged<T> | { data: null; nextCursor: null; error: ReturnType<typeof appError> };

async function authorizeReportScope(): Promise<
  | { cityId: string | null; noResults: boolean; error: null }
  | { cityId: null; noResults: false; error: ReturnType<typeof appError> }
> {
  // `report.read` grants super_admin everywhere and city_admin "scope (own city)": the matrix
  // decides who may read reports at all, and the narrowing to the city is done below.
  const auth = await authorizeCould('report.read');
  if (auth.error) return { cityId: null, noResults: false, error: auth.error };
  const actor = auth.data;
  if (actor.role === 'city_admin') {
    const ca = await prisma.cityAdminProfile.findUnique({ where: { id: actor.id }, select: { assigned_city_id: true } });
    // No assigned city → show nothing. Flag it explicitly so callers return an
    // empty result rather than filtering on a non-UUID sentinel, which Postgres
    // rejects ("invalid input syntax for type uuid") and would surface as a
    // generic load error.
    if (!ca?.assigned_city_id) return { cityId: null, noResults: true, error: null };
    return { cityId: ca.assigned_city_id, noResults: false, error: null };
  }
  return { cityId: null, noResults: false, error: null }; // super_admin → all cities
}

function daysBetween(from: Date | null, to: Date): number | null {
  if (!from) return null;
  return Math.max(0, Math.floor((to.getTime() - from.getTime()) / 86_400_000));
}

// ── Listings report ───────────────────────────────────────────────────────────

export interface ListingsReportRow {
  id: string;
  title: string;
  price: string;
  listing_source: string;
  status: string;
  is_high_value: boolean;
  days_on_platform: number | null;
  sub_city: string;
  city: string;
}

export async function getListingsReport(filters?: {
  city_id?: string;
  sub_city_id?: string;
  listing_source?: string;
  listing_tier?: string;
  status?: string;
  date_from?: string;
  date_to?: string;
  cursor?: string;
}): Promise<ReportResult<ListingsReportRow>> {
  const scope = await authorizeReportScope();
  if (scope.error) return { data: null, nextCursor: null, error: scope.error };
  if (scope.noResults) return { data: [], nextCursor: null, error: null };

  const where: Prisma.ListingWhereInput = {
    deleted_at: null,
    ...(filters?.status ? { status: filters.status as Prisma.ListingWhereInput['status'] } : {}),
    ...(filters?.listing_source ? { listing_source: filters.listing_source as Prisma.ListingWhereInput['listing_source'] } : {}),
    ...(filters?.listing_tier ? { listing_tier: filters.listing_tier as Prisma.ListingWhereInput['listing_tier'] } : {}),
    ...(filters?.sub_city_id ? { sub_city_id: filters.sub_city_id } : {}),
    ...(scope.cityId ? { sub_city: { city_id: scope.cityId } } : filters?.city_id ? { sub_city: { city_id: filters.city_id } } : {}),
    ...(filters?.date_from || filters?.date_to
      ? { created_at: { ...(filters.date_from ? { gte: new Date(filters.date_from) } : {}), ...(filters.date_to ? { lte: endOfDay(filters.date_to) } : {}) } }
      : {}),
  };

  const rows = await prisma.listing.findMany({
    where,
    orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
    take: PAGE,
    ...(filters?.cursor ? { cursor: { id: filters.cursor }, skip: 1 } : {}),
    select: {
      id: true, title: true, price: true, listing_source: true, status: true,
      is_high_value: true, created_at: true, activated_at: true,
      sub_city: { select: { name: true, city: { select: { name: true } } } },
    },
  });

  const now = new Date();
  const data = rows.map((l) => ({
    id: l.id,
    title: l.title,
    price: l.price.toString(),
    listing_source: l.listing_source,
    status: l.status,
    is_high_value: l.is_high_value,
    days_on_platform: daysBetween(l.activated_at ?? l.created_at, now),
    sub_city: l.sub_city.name,
    city: l.sub_city.city.name,
  }));

  return { data, nextCursor: rows.length === PAGE ? rows[rows.length - 1].id : null, error: null };
}

// ── Deals report ───────────────────────────────────────────────────────────────

export interface DealsReportRow {
  id: string;
  listing: string;
  city: string;
  closing_price: string;
  contract_type: string | null;
  total_commission: string | null;
  verification_status: string;
  closed_at: Date;
  verified_at: Date | null;
}

export async function getDealsReport(filters?: {
  verification_status?: string;
  date_from?: string;
  date_to?: string;
  cursor?: string;
}): Promise<ReportResult<DealsReportRow>> {
  const scope = await authorizeReportScope();
  if (scope.error) return { data: null, nextCursor: null, error: scope.error };
  if (scope.noResults) return { data: [], nextCursor: null, error: null };

  const where: Prisma.ListingTransactionWhereInput = {
    ...(filters?.verification_status ? { verification_status: filters.verification_status as Prisma.ListingTransactionWhereInput['verification_status'] } : {}),
    ...(scope.cityId ? { listing: { sub_city: { city_id: scope.cityId } } } : {}),
    ...(filters?.date_from || filters?.date_to
      ? { closed_at: { ...(filters.date_from ? { gte: new Date(filters.date_from) } : {}), ...(filters.date_to ? { lte: endOfDay(filters.date_to) } : {}) } }
      : {}),
  };

  const rows = await prisma.listingTransaction.findMany({
    where,
    orderBy: [{ closed_at: 'desc' }, { id: 'desc' }],
    take: PAGE,
    ...(filters?.cursor ? { cursor: { id: filters.cursor }, skip: 1 } : {}),
    select: {
      id: true, closing_price: true, contract_type: true, total_commission: true,
      verification_status: true, closed_at: true, verified_at: true,
      listing: { select: { title: true, sub_city: { select: { city: { select: { name: true } } } } } },
    },
  });

  const data = rows.map((d) => ({
    id: d.id,
    listing: d.listing.title,
    city: d.listing.sub_city.city.name,
    closing_price: d.closing_price.toString(),
    contract_type: d.contract_type,
    total_commission: d.total_commission?.toString() ?? null,
    verification_status: d.verification_status,
    closed_at: d.closed_at,
    verified_at: d.verified_at,
  }));

  return { data, nextCursor: rows.length === PAGE ? rows[rows.length - 1].id : null, error: null };
}

// ── Commissions report ───────────────────────────────────────────────────────

export interface CommissionsReportRow {
  id: string;
  recipient: string;
  recipient_type: string;
  amount: string;
  status: string;
  payment_channel: string | null;
  payment_reference: string | null;
  payment_date: Date | null;
  aging_days: number | null;
}

export async function getCommissionsReport(filters?: {
  payout_type?: string;
  status?: string;
  date_from?: string;
  date_to?: string;
  cursor?: string;
}): Promise<ReportResult<CommissionsReportRow>> {
  const scope = await authorizeReportScope();
  if (scope.error) return { data: null, nextCursor: null, error: scope.error };
  if (scope.noResults) return { data: [], nextCursor: null, error: null };

  const where: Prisma.PayoutRequestWhereInput = {
    ...(filters?.payout_type ? { payout_type: filters.payout_type as Prisma.PayoutRequestWhereInput['payout_type'] } : {}),
    ...(filters?.status ? { status: filters.status as Prisma.PayoutRequestWhereInput['status'] } : {}),
    ...(scope.cityId ? { transaction: { listing: { sub_city: { city_id: scope.cityId } } } } : {}),
    ...(filters?.date_from || filters?.date_to
      ? { created_at: { ...(filters.date_from ? { gte: new Date(filters.date_from) } : {}), ...(filters.date_to ? { lte: endOfDay(filters.date_to) } : {}) } }
      : {}),
  };

  const rows = await prisma.payoutRequest.findMany({
    where,
    orderBy: [{ created_at: 'desc' }, { id: 'desc' }],
    take: PAGE,
    ...(filters?.cursor ? { cursor: { id: filters.cursor }, skip: 1 } : {}),
    select: {
      id: true, amount: true, status: true, payout_type: true, payment_channel: true,
      payment_reference: true, payment_date: true, created_at: true, resolved_at: true,
      payee: { select: { full_name: true } },
    },
  });

  const now = new Date();
  const data = rows.map((p) => ({
    id: p.id,
    recipient: p.payee.full_name,
    recipient_type: p.payout_type,
    amount: p.amount.toString(),
    status: p.status,
    payment_channel: p.payment_channel,
    payment_reference: p.payment_reference,
    payment_date: p.payment_date,
    // Aging: settled rows age to their resolution; open rows age to now.
    aging_days: daysBetween(p.created_at, p.status === 'settled' && p.resolved_at ? p.resolved_at : now),
  }));

  return { data, nextCursor: rows.length === PAGE ? rows[rows.length - 1].id : null, error: null };
}

// ── Leakage indicators ───────────────────────────────────────────────────────

export interface LeakageReportRow {
  id: string;
  title: string;
  status: string;
  sub_city: string;
  city: string;
  /** Showings that actually happened (or were under way) on the listing. */
  showings: number;
  /** Offers that reached the property side and were not abandoned (submitted, countered, accepted). */
  offers: number;
  /** Requirements with the listing on their shortlist — the demand the platform had brought. */
  requirements: number;
  marked_at: Date;
}

const LEAK_SHOWING_V2 = ['completed', 'in_progress', 'confirmed'] as const;
const LEAK_SHOWING_LEGACY = ['completed', 'confirmed', 'in_progress'] as const;
const LEAK_OFFER = ['submitted', 'countered', 'accepted'] as const;

/**
 * Listings marked Rented/Sold Outside Platform that the platform had already done
 * real work on — the strongest bypass signal (§1.7, §1.1 critical alert).
 *
 * "Real work" used to mean one thing: a completed showing. In the requirement
 * model the same leakage shows up earlier and in more places, so a listing now
 * qualifies if **any** of these is true: a showing was held or under way, an offer
 * was live or accepted, or a requirement had marked it **interested** (a customer
 * the platform had matched and who then went round it). Showings are read from
 * `status` and the legacy `status` alike, because rows written before the
 * rewrite carry only the latter.
 */
export async function getLeakageReport(filters?: { cursor?: string }): Promise<ReportResult<LeakageReportRow>> {
  const scope = await authorizeReportScope();
  if (scope.error) return { data: null, nextCursor: null, error: scope.error };
  if (scope.noResults) return { data: [], nextCursor: null, error: null };

  const showingHeld: Prisma.ShowingRequestWhereInput = {
    OR: [{ status: { in: [...LEAK_SHOWING_V2] } }, { status: { in: [...LEAK_SHOWING_LEGACY] } }],
  };
  const offerLive: Prisma.OfferWhereInput = { status: { in: [...LEAK_OFFER] } };

  const where: Prisma.ListingWhereInput = {
    status: { in: ['rented_outside_platform', 'sold_outside_platform'] },
    OR: [
      { showing_requests: { some: showingHeld } },
      { offers: { some: offerLive } },
      { requirement_listings: { some: { status: 'interested' } } },
    ],
    ...(scope.cityId ? { sub_city: { city_id: scope.cityId } } : {}),
  };

  const rows = await prisma.listing.findMany({
    where,
    orderBy: [{ updated_at: 'desc' }, { id: 'desc' }],
    take: PAGE,
    ...(filters?.cursor ? { cursor: { id: filters.cursor }, skip: 1 } : {}),
    select: {
      id: true, title: true, status: true, updated_at: true,
      sub_city: { select: { name: true, city: { select: { name: true } } } },
      _count: {
        select: {
          showing_requests: { where: showingHeld },
          offers: { where: offerLive },
          requirement_listings: { where: { status: 'interested' } },
        },
      },
    },
  });

  const data = rows.map((l) => ({
    id: l.id,
    title: l.title,
    status: l.status,
    sub_city: l.sub_city.name,
    city: l.sub_city.city.name,
    showings: l._count.showing_requests,
    offers: l._count.offers,
    requirements: l._count.requirement_listings,
    marked_at: l.updated_at,
  }));

  return { data, nextCursor: rows.length === PAGE ? rows[rows.length - 1].id : null, error: null };
}

function endOfDay(iso: string): Date {
  const d = new Date(iso);
  d.setHours(23, 59, 59, 999);
  return d;
}


export interface FallbackReportRow {
  city: string;
  reason: string;
  count: number;
}

/** Extract the human reason from the audit note "Showing scheduled (fallback: X)". */
function fallbackReasonFromNote(note: string | null): string {
  if (!note) return 'Unknown';
  const m = note.match(/fallback:\s*(.+?)\)?\s*$/i);
  return m?.[1]?.trim() || 'Unknown';
}

export async function getBlockedFallbackReport(filters?: {
  date_from?: string;
  date_to?: string;
}): Promise<{ data: { rows: FallbackReportRow[]; total: number } | null; error: ReturnType<typeof appError> | null }> {
  const scope = await authorizeReportScope();
  if (scope.error) return { data: null, error: scope.error };
  // City admin with no assigned city → nothing to show.
  if (scope.noResults) return { data: { rows: [], total: 0 }, error: null };

  const to = filters?.date_to ? new Date(filters.date_to) : new Date();
  const from = filters?.date_from
    ? new Date(filters.date_from)
    : new Date(to.getTime() - 90 * 24 * 60 * 60 * 1000);
  const cityFilter = scope.cityId; // null = all cities

  try {
    const raw = await prisma.$queryRaw<{ city: string; note: string | null; count: number }[]>`
      SELECT c.name AS city, al.note AS note, COUNT(*)::int AS count
      FROM audit_logs al
      JOIN showing_requests sr ON sr.id = al.entity_id
      JOIN listings l ON l.id = sr.listing_id
      JOIN sub_cities sc ON sc.id = l.sub_city_id
      JOIN cities c ON c.id = sc.city_id
      WHERE al.action::text = 'showing_scheduled'
        AND (al.new_value->>'is_fallback')::boolean IS TRUE
        AND al.created_at >= ${from}
        AND al.created_at < ${to}
        AND (${cityFilter}::uuid IS NULL OR c.id = ${cityFilter}::uuid)
      GROUP BY c.name, al.note
      ORDER BY count DESC
    `;

    // Fold notes into human reasons (a city may have several note variants → merge).
    const merged = new Map<string, FallbackReportRow>();
    let total = 0;
    for (const r of raw) {
      const reason = fallbackReasonFromNote(r.note);
      const key = `${r.city}|${reason}`;
      const count = Number(r.count);
      total += count;
      const existing = merged.get(key);
      if (existing) existing.count += count;
      else merged.set(key, { city: r.city, reason, count });
    }

    const rows = [...merged.values()].sort((a, b) => b.count - a.count);
    return { data: { rows, total }, error: null };
  } catch (e) {
    console.error('[getBlockedFallbackReport]', e);
    return { data: null, error: appError('INTERNAL', 'Failed to build fallback report.') };
  }
}
