/**
 * The five direct table/view reads — migration plan §3.7:
 *
 * > The 5 direct table/view reads have REST equivalents, still RLS-scoped
 *
 * The mobile apps do not go through an RPC for these. They call PostgREST
 * directly on `mobile_listings`, `mobile_listing_media`, `mobile_sub_cities`,
 * `user_favorites` and `saved_searches`, and their authorization comes entirely
 * from **RLS plus the views' own WHERE clauses** — there is no function body to
 * carry a check.
 *
 * That makes these the most dangerous five endpoints in Phase 3, for the reason
 * Phase 0 §5 named and every phase since has re-proved: **break the
 * impersonation and the database returns empty results, not errors.** Run
 * `select * from user_favorites` as `gezalink_app` and you get zero rows and a
 * 200. The user sees "no favorites" and nobody sees a stack trace.
 *
 * So every query here goes through `withUser()` — the same
 * `SET LOCAL ROLE` + `request.jwt.claims` transaction the RPC bridge uses — and
 * never through a bare `prisma.$queryRaw`. `../../__tests__/direct-reads.test.ts`
 * asserts the scoping directly: two users, each seeing only their own rows.
 *
 * ---------------------------------------------------------------------------
 * Raw SQL rather than Prisma models, deliberately
 * ---------------------------------------------------------------------------
 * `mobile_listings` is a view with a `CROSS JOIN LATERAL` that jitters
 * coordinates for listings with `show_map = false` — it is the privacy control
 * that stops an exact address leaking through the map. It is not a Prisma model
 * and must not be reimplemented as one: a Prisma query against `listings` would
 * return the true `lat`/`lng`. Reading the view is what preserves the control.
 *
 * The ordering, column lists and filters below are transcribed from the call
 * sites (`marketplace-app/src/services/supabase/{listings,favorites,saved-searches,
 * geography}-repo.ts`), not invented — except the feed order, which v2 (S2.4, S4.5) changed to
 * the rank clock: there is no tier, boost flag or demotion to sort by any more.
 */

import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { withUser } from '@Gezalink/api/rpc-core';
import { z } from 'zod';

import { toRpcIdentity } from '../../context.ts';
import { fromThrown, UNAUTHENTICATED_ERROR } from '../../errors.ts';
import {
  decodeFeedCursor,
  encodeFeedCursor,
  FEED_ORDER_BY,
  KEY_COLUMN,
  keySelect,
  keysetPredicate,
  MAX_FEED_CURSOR_LENGTH,
  type KeyValues,
} from './feed-keyset.ts';
import { parseListingReference } from '@Gezalink/core-sdk/listing-reference';

/** The column list `mobile_listing_media` is read with, verbatim from the app. */
const MEDIA_COLUMNS = 'listing_id, storage_url, is_primary, sort_order, media_type';

const uuid = z.string().uuid();

/**
 * The feed's page size is a per-client contract (PERF-001). A request without the marker is an installed
 * build that downloads the whole feed and filters it on the phone, so it keeps the 1000-row default.
 * A request that sends `x-app-feed: 2` (or `?v=2`) pages: 50 by default, 100 at most. S7.2 measured a
 * 1,000-row read at about 125 ms of database time (saturation near 15 feeds a second) against 50 rows
 * at 50 a second and p95 57 ms. The page order is total (`ranked_at, quality_score, created_at, id`), and
 * `offset` is capped for marked requests because the view cannot seek, so a deep page reads every row
 * before it. A keyset cursor would change the response shape, so it is a third marker, `v=3` (see `buildFeedQuery`): the offset is
 * ignored, `cursor` names where to start, and the last row of a page that has a next one carries `next_cursor`. `v=2` is unchanged.
 */
const FEED_LEGACY_LIMIT = 1000;
const FEED_PAGED_DEFAULT = 50;
const FEED_PAGED_MAX = 100;
const FEED_PAGED_MAX_OFFSET = 5000;
/**
 * `/listings/media` is asked with one page of the feed's ids. An installed build sends the whole 1000-row feed's
 * ids in one call (`listings-repo.ts`), so only a marked request is held to a marked page's size.
 */
const MEDIA_MAX_IDS_PAGED = 100;
const MEDIA_MAX_IDS_LEGACY = FEED_LEGACY_LIMIT;

/** Which paging contract the caller speaks: 1 is the installed builds' (the whole feed), 2 pages by offset, 3 pages by keyset cursor. */
function feedVersion(req: FastifyRequest): 1 | 2 | 3 {
  const header = req.headers['x-app-feed'];
  const query = (req.query ?? {}) as Record<string, unknown>;
  if (header === '3' || query.v === '3') return 3;
  return header === '2' || query.v === '2' ? 2 : 1;
}

function isPagedFeed(req: FastifyRequest): boolean {
  return feedVersion(req) !== 1;
}

const FEED_PROPERTY_TYPES = ['house', 'apartment', 'condo', 'commercial', 'land'] as const;

/** `%`, `_` and `\` mean something to ILIKE; a visitor's text is a literal. */
const likeLiteral = (text: string) => `%${text.replace(/[\\%_]/g, '\\$&')}%`;

/**
 * The filters the app used to apply on the phone, now a WHERE on the view (PERF-001: the app pages, so a filter
 * has to run where the rest of the rows are). Every value is a bound parameter. They are optional and an
 * unmarked request that sends none gets the same query as before.
 */
const feedFilters = z.object({
  city: z.string().trim().min(1).max(100).optional(),
  subcity: z.string().trim().min(1).max(100).optional(),
  q: z.string().trim().min(1).max(100).optional(),
  type: z
    .string()
    .transform((v) => v.split(',').filter(Boolean))
    .pipe(z.array(z.enum(FEED_PROPERTY_TYPES)).min(1).max(FEED_PROPERTY_TYPES.length))
    .optional(),
  purpose: z.enum(['rent', 'sale']).optional(),
  price_min: z.coerce.number().min(0).optional(),
  price_max: z.coerce.number().min(0).optional(),
  min_beds: z.coerce.number().int().min(0).max(50).optional(),
  min_baths: z.coerce.number().int().min(0).max(50).optional(),
  area_min: z.coerce.number().min(0).optional(),
  area_max: z.coerce.number().min(0).optional(),
  sort: z.enum(['recommended', 'newest']).default('recommended'),
});

type FeedFilters = z.infer<typeof feedFilters>;

/** `v=3`: the page starts after `after` (`null` for the first page) and asks for one row more than `limit`, to know whether another follows. */
export interface FeedKeyset {
  after: KeyValues | null;
}

export function buildFeedQuery(f: FeedFilters, limit: number, offset: number, keyset?: FeedKeyset): { sql: string; args: unknown[] } {
  const where: string[] = [];
  const args: unknown[] = [];
  const bind = (value: unknown) => `$${args.push(value)}`;
  // A property reference asks for one listing: the other filters are not applied (the view holds discoverable listings only).
  const reference = parseListingReference(f.q);
  if (reference) {
    f = { sort: f.sort, q: f.q };
    where.push(`reference_number = ${bind(reference)}`);
  }
  if (f.city) where.push(`city_name ILIKE ${bind(likeLiteral(f.city))}`);
  if (f.subcity) where.push(`subcity_name ILIKE ${bind(likeLiteral(f.subcity))}`);
  if (f.q && !reference) {
    // Each word must appear somewhere in the title, area, city or type (what the app's own text filter did).
    const haystack = `(title || ' ' || subcity_name || ' ' || city_name || ' ' || property_type::text)`;
    for (const word of f.q.split(/\s+/).slice(0, 8)) where.push(`${haystack} ILIKE ${bind(likeLiteral(word))}`);
  }
  if (f.type) where.push(`property_type::text = ANY(${bind(f.type)}::text[])`);
  if (f.purpose) where.push(`purpose::text = ${bind(f.purpose)}`);
  if (f.price_min != null) where.push(`price >= ${bind(f.price_min)}::numeric`);
  if (f.price_max != null) where.push(`price <= ${bind(f.price_max)}::numeric`);
  if (f.min_beds != null) where.push(`COALESCE(bedrooms, 0) >= ${bind(f.min_beds)}::int`);
  if (f.min_baths != null) where.push(`COALESCE(bathrooms, 0) >= ${bind(f.min_baths)}::int`);
  if (f.area_min != null) where.push(`COALESCE(area_sqm, 0) >= ${bind(f.area_min)}::numeric`);
  if (f.area_max != null) where.push(`COALESCE(area_sqm, 0) <= ${bind(f.area_max)}::numeric`);
  // "Recommended" (S4.5): the rank clock (set at publish, renew and Refresh), then the quality score, then newest. Boosts are
  // not a sort key: Premium and Featured placement are strips the app cuts from this order. `id` makes the page order total.
  // "Newest" is first publish (the web's Newest sort too).
  const order = FEED_ORDER_BY[f.sort];
  if (keyset) {
    if (keyset.after) where.push(keysetPredicate(f.sort, keyset.after, bind));
    const sql = `SELECT *, ${keySelect(f.sort)} FROM public.mobile_listings${where.length ? ` WHERE ${where.join(' AND ')}` : ''}
             ORDER BY ${order}
             LIMIT ${bind(limit + 1)}`;
    return { sql, args };
  }
  const sql = `SELECT * FROM public.mobile_listings${where.length ? ` WHERE ${where.join(' AND ')}` : ''}
             ORDER BY ${order}
             LIMIT ${bind(limit)} OFFSET ${bind(offset)}`;
  return { sql, args };
}

/**
 * A `v=3` page: the first `limit` rows without their key, and, when a row beyond them exists, `next_cursor` on the last one (a client
 * that sees none is at the end). It rides on the row because the envelope is `{ data, error }` and `data` is the array.
 */
export function keysetPage(
  rows: Array<Record<string, unknown>>,
  limit: number,
  sort: 'recommended' | 'newest',
): Array<Record<string, unknown>> {
  const more = rows.length > limit;
  const page = rows.slice(0, limit).map((row) => {
    const { [KEY_COLUMN]: _key, ...rest } = row;
    return rest;
  });
  if (more && page.length > 0) {
    const key = rows[limit - 1][KEY_COLUMN] as KeyValues;
    page[page.length - 1].next_cursor = encodeFeedCursor(sort, key);
  }
  return page;
}

function requireIdentity(req: FastifyRequest, reply: FastifyReply) {
  if (!req.identity) {
    reply.code(UNAUTHENTICATED_ERROR.status).send(UNAUTHENTICATED_ERROR.body);
    return null;
  }
  return req.identity;
}

export async function registerDirectReads(app: FastifyInstance): Promise<void> {
  // ── mobile_listings ───────────────────────────────────────────────────────
  //
  // Guest-callable: this is the marketplace feed, and the whole point of the
  // view's WHERE clause (`listing_is_discoverable(status, deleted_at)`: active or
  // under offer, not soft-deleted) is that an anonymous reader sees only published listings. Runs as `anon` for
  // a guest, which is what PostgREST did with the anon key.
  app.get('/listings', async (req, reply) => {
    const version = feedVersion(req);
    const paged = version !== 1;
    const query = feedFilters
      .extend({
        // `v=3` only: where the page starts (the `next_cursor` of the last row of the page before). Opaque to the client.
        cursor: z.string().max(MAX_FEED_CURSOR_LENGTH).optional(),
        // PostgREST capped at 1000 rows; the app relied on that implicitly. Made explicit here so a client cannot
        // ask for the whole table. An unmarked request keeps the 1000 default so installed builds do not change
        // size; a marked one defaults to 50 and is refused above 100 (see FEED_PAGED_*).
        limit: z.coerce
          .number()
          .int()
          .min(1)
          .max(paged ? FEED_PAGED_MAX : FEED_LEGACY_LIMIT)
          .default(paged ? FEED_PAGED_DEFAULT : FEED_LEGACY_LIMIT),
        offset: z.coerce
          .number()
          .int()
          .min(0)
          .max(paged ? FEED_PAGED_MAX_OFFSET : Number.MAX_SAFE_INTEGER)
          .default(0),
      })
      .safeParse(req.query ?? {});
    if (!query.success) {
      return reply.code(422).send({ data: null, error: 'invalid_input', message: 'invalid_input' });
    }
    const { limit, offset, cursor, ...filters } = query.data;
    // A cursor that is not ours, or is for the other sort, is refused rather than read as "the first page": a client that sent
    // one would show the top of the feed again as if it were the next page.
    let after: KeyValues | null = null;
    if (version === 3 && cursor) {
      after = decodeFeedCursor(cursor, filters.sort);
      if (!after) return reply.code(422).send({ data: null, error: 'invalid_input', message: 'invalid_input' });
    }
    const built = buildFeedQuery(filters, limit, offset, version === 3 ? { after } : undefined);

    try {
      const rows = await withUser(toRpcIdentity(req.identity), (tx) =>
        tx.$queryRawUnsafe<Array<Record<string, unknown>>>(built.sql, ...built.args),
      );
      if (version === 3) return reply.send({ data: keysetPage(rows, limit, filters.sort), error: null });
      return reply.send({ data: rows, error: null });
    } catch (error) {
      const mapped = fromThrown(error, (m) => req.log.error(m));
      return reply.code(mapped.status).send(mapped.body);
    }
  });

  // ── mobile_listing_media ──────────────────────────────────────────────────
  //
  // Batched by listing id, because that is how the app reads it. The comment at
  // `listings-repo.ts:215` says why: fetching every media row globally hits
  // PostgREST's 1000-row cap, "which can silently drop a listing's photos and
  // force the fallback image". `?ids=` preserves the batching; a single
  // `/listings/:id/media` would reintroduce N+1 across a whole feed.
  app.get('/listings/media', async (req, reply) => {
    const query = z
      .object({ ids: z.string().min(1) })
      .safeParse(req.query ?? {});
    if (!query.success) {
      return reply
        .code(422)
        .send({ data: null, error: 'invalid_input', message: 'ids is required' });
    }
    const ids = query.data.ids.split(',');
    const maxIds = isPagedFeed(req) ? MEDIA_MAX_IDS_PAGED : MEDIA_MAX_IDS_LEGACY;
    if (ids.length > maxIds) {
      return reply
        .code(422)
        .send({ data: null, error: 'invalid_input', message: `at most ${maxIds} ids` });
    }
    if (!ids.every((id) => uuid.safeParse(id).success)) {
      return reply
        .code(422)
        .send({ data: null, error: 'invalid_input', message: 'ids must be uuids' });
    }

    try {
      const rows = await withUser(toRpcIdentity(req.identity), (tx) =>
        tx.$queryRawUnsafe<Array<Record<string, unknown>>>(
          `SELECT ${MEDIA_COLUMNS} FROM public.mobile_listing_media
             WHERE listing_id = ANY($1::uuid[])
             ORDER BY listing_id, sort_order`,
          ids,
        ),
      );
      return reply.send({ data: rows, error: null });
    } catch (error) {
      const mapped = fromThrown(error, (m) => req.log.error(m));
      return reply.code(mapped.status).send(mapped.body);
    }
  });

  // One listing, with its media — the detail screen's fallback path
  // (`fetchSupabaseListingById`). Kept as one round trip because the app made two
  // in parallel and this is strictly better.
  app.get('/listings/:id', async (req, reply) => {
    const params = z.object({ id: uuid }).safeParse(req.params ?? {});
    if (!params.success) {
      return reply.code(422).send({ data: null, error: 'invalid_input', message: 'invalid_input' });
    }

    try {
      const result = await withUser(toRpcIdentity(req.identity), async (tx) => {
        const listing = await tx.$queryRawUnsafe<Array<Record<string, unknown>>>(
          `SELECT * FROM public.mobile_listings WHERE id = $1`,
          params.data.id,
        );
        if (listing.length === 0) return null;
        const media = await tx.$queryRawUnsafe<Array<Record<string, unknown>>>(
          `SELECT ${MEDIA_COLUMNS} FROM public.mobile_listing_media
             WHERE listing_id = $1 ORDER BY sort_order`,
          params.data.id,
        );
        return { listing: listing[0], media };
      });

      if (!result) {
        // The view's WHERE clause already means "not publicly visible" and "does
        // not exist" are indistinguishable. Returning the same 404 for both is
        // therefore not a leak — it is the only honest answer.
        return reply.code(404).send({ data: null, error: 'not_found', message: 'not_found' });
      }
      return reply.send({ data: result, error: null });
    } catch (error) {
      const mapped = fromThrown(error, (m) => req.log.error(m));
      return reply.code(mapped.status).send(mapped.body);
    }
  });

  // ── mobile_sub_cities ─────────────────────────────────────────────────────
  //
  // Reference data, guest-callable. Ordering from `fetchSubCities()`:
  // city name, then sub-city name. Distinct from the `list_sub_cities` RPC at
  // `/geography/sub-cities/active`, which filters to `is_active` and returns a
  // different shape — see http-map.ts.
  app.get('/geography/sub-cities', async (req, reply) => {
    try {
      const rows = await withUser(toRpcIdentity(req.identity), (tx) =>
        tx.$queryRawUnsafe<Array<Record<string, unknown>>>(
          `SELECT id, city_id, subcity_name, city_name FROM public.mobile_sub_cities
             ORDER BY city_name ASC, subcity_name ASC`,
        ),
      );
      return reply.send({ data: rows, error: null });
    } catch (error) {
      const mapped = fromThrown(error, (m) => req.log.error(m));
      return reply.code(mapped.status).send(mapped.body);
    }
  });

  // ── user_favorites ────────────────────────────────────────────────────────
  //
  // RLS-scoped to `auth.uid()`. Auth is required here even though RLS would make
  // a guest read empty anyway: an empty array is indistinguishable from "you have
  // no favorites", and a signed-out user silently losing their favorites list is
  // exactly the failure this phase keeps guarding against. 401 says what happened.
  app.get('/favorites', async (req, reply) => {
    if (!requireIdentity(req, reply)) return reply;
    try {
      const rows = await withUser(toRpcIdentity(req.identity), (tx) =>
        tx.$queryRawUnsafe<Array<{ listing_id: string }>>(
          `SELECT listing_id FROM public.user_favorites`,
        ),
      );
      return reply.send({ data: rows.map((r) => r.listing_id), error: null });
    } catch (error) {
      const mapped = fromThrown(error, (m) => req.log.error(m));
      return reply.code(mapped.status).send(mapped.body);
    }
  });

  // `profile_id` is taken from the session, never from the body.
  //
  // The app's `addServerFavorite(profileId, listingId)` passed it explicitly
  // because PostgREST needed a column value. The live policy is
  // `own favorites ... FOR ALL TO authenticated USING (profile_id = auth.uid())
  // WITH CHECK (profile_id = auth.uid())`, so a forged `profile_id` would be
  // refused — but accepting one over HTTP would make that policy the *only* thing
  // standing between a request body and another user's favorites. `auth.uid()` is
  // the id, and the body does not get a vote.
  app.put('/favorites/:listingId', async (req, reply) => {
    const identity = requireIdentity(req, reply);
    if (!identity) return reply;
    const params = z.object({ listingId: uuid }).safeParse(req.params ?? {});
    if (!params.success) {
      return reply.code(422).send({ data: null, error: 'invalid_input', message: 'invalid_input' });
    }

    try {
      await withUser(toRpcIdentity(identity), (tx) =>
        tx.$executeRawUnsafe(
          `INSERT INTO public.user_favorites (profile_id, listing_id)
             VALUES (auth.uid(), $1)
             ON CONFLICT (profile_id, listing_id) DO NOTHING`,
          params.data.listingId,
        ),
      );
      return reply.send({ data: { listing_id: params.data.listingId }, error: null });
    } catch (error) {
      const mapped = fromThrown(error, (m) => req.log.error(m));
      return reply.code(mapped.status).send(mapped.body);
    }
  });

  app.delete('/favorites/:listingId', async (req, reply) => {
    const identity = requireIdentity(req, reply);
    if (!identity) return reply;
    const params = z.object({ listingId: uuid }).safeParse(req.params ?? {});
    if (!params.success) {
      return reply.code(422).send({ data: null, error: 'invalid_input', message: 'invalid_input' });
    }

    try {
      await withUser(toRpcIdentity(identity), (tx) =>
        tx.$executeRawUnsafe(
          // No `profile_id = auth.uid()` clause: RLS supplies it, and writing it
          // here too would hide a broken policy behind an application filter.
          `DELETE FROM public.user_favorites WHERE listing_id = $1`,
          params.data.listingId,
        ),
      );
      return reply.send({ data: { listing_id: params.data.listingId }, error: null });
    } catch (error) {
      const mapped = fromThrown(error, (m) => req.log.error(m));
      return reply.code(mapped.status).send(mapped.body);
    }
  });

  // ── saved_searches ────────────────────────────────────────────────────────
  //
  // `filters` is a jsonb blob the app owns end to end — it stores the search
  // filters *plus* a `notify` boolean inside the same object
  // (`{ ...filters, notify }`). It is passed through unvalidated for the same
  // reason `p_payload` is: this API is not the place that decides what a saved
  // search looks like, and a schema here would reject filter shapes the app
  // already has in production. `marketplace-app` and the portal store
  // *different* filter shapes in this column (see `find-me.ts:15`), which is the
  // second reason not to validate it.
  app.get('/saved-searches', async (req, reply) => {
    if (!requireIdentity(req, reply)) return reply;
    try {
      const rows = await withUser(toRpcIdentity(req.identity), (tx) =>
        tx.$queryRawUnsafe<Array<Record<string, unknown>>>(
          `SELECT * FROM public.saved_searches ORDER BY created_at DESC`,
        ),
      );
      return reply.send({ data: rows, error: null });
    } catch (error) {
      const mapped = fromThrown(error, (m) => req.log.error(m));
      return reply.code(mapped.status).send(mapped.body);
    }
  });

  app.post('/saved-searches', async (req, reply) => {
    const identity = requireIdentity(req, reply);
    if (!identity) return reply;
    const body = z
      .object({ name: z.string().min(1).max(120), filters: z.record(z.unknown()) })
      .strict()
      .safeParse(req.body ?? {});
    if (!body.success) {
      return reply.code(422).send({
        data: null,
        error: 'invalid_input',
        message: body.error.issues[0]?.message ?? 'invalid_input',
      });
    }

    try {
      const rows = await withUser(toRpcIdentity(identity), (tx) =>
        tx.$queryRawUnsafe<Array<Record<string, unknown>>>(
          `INSERT INTO public.saved_searches (profile_id, name, filters)
             VALUES (auth.uid(), $1, $2::jsonb)
             RETURNING *`,
          body.data.name,
          JSON.stringify(body.data.filters),
        ),
      );
      return reply.code(201).send({ data: rows[0], error: null });
    } catch (error) {
      const mapped = fromThrown(error, (m) => req.log.error(m));
      return reply.code(mapped.status).send(mapped.body);
    }
  });

  app.patch('/saved-searches/:id', async (req, reply) => {
    const identity = requireIdentity(req, reply);
    if (!identity) return reply;
    const params = z.object({ id: uuid }).safeParse(req.params ?? {});
    const body = z.object({ filters: z.record(z.unknown()) }).strict().safeParse(req.body ?? {});
    if (!params.success || !body.success) {
      return reply.code(422).send({ data: null, error: 'invalid_input', message: 'invalid_input' });
    }

    try {
      const rows = await withUser(toRpcIdentity(identity), (tx) =>
        tx.$queryRawUnsafe<Array<Record<string, unknown>>>(
          // RLS scopes the row; no `profile_id` clause here on purpose.
          `UPDATE public.saved_searches SET filters = $2::jsonb WHERE id = $1 RETURNING *`,
          params.data.id,
          JSON.stringify(body.data.filters),
        ),
      );
      if (rows.length === 0) {
        return reply.code(404).send({ data: null, error: 'not_found', message: 'not_found' });
      }
      return reply.send({ data: rows[0], error: null });
    } catch (error) {
      const mapped = fromThrown(error, (m) => req.log.error(m));
      return reply.code(mapped.status).send(mapped.body);
    }
  });

  app.delete('/saved-searches/:id', async (req, reply) => {
    const identity = requireIdentity(req, reply);
    if (!identity) return reply;
    const params = z.object({ id: uuid }).safeParse(req.params ?? {});
    if (!params.success) {
      return reply.code(422).send({ data: null, error: 'invalid_input', message: 'invalid_input' });
    }

    try {
      await withUser(toRpcIdentity(identity), (tx) =>
        tx.$executeRawUnsafe(`DELETE FROM public.saved_searches WHERE id = $1`, params.data.id),
      );
      return reply.send({ data: { id: params.data.id }, error: null });
    } catch (error) {
      const mapped = fromThrown(error, (m) => req.log.error(m));
      return reply.code(mapped.status).send(mapped.body);
    }
  });
}
