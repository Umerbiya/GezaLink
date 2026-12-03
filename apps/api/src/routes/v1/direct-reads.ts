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

/** The column list `mobile_listing_media` is read with, verbatim from the app. */
const MEDIA_COLUMNS = 'listing_id, storage_url, is_primary, sort_order, media_type';

const uuid = z.string().uuid();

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
    const query = z
      .object({
        // PostgREST capped at 1000 rows; the app relied on that implicitly. Made
        // explicit here so a client cannot ask for the whole table, and defaulted
        // to the same 1000 so the feed does not change size at cutover.
        limit: z.coerce.number().int().min(1).max(1000).default(1000),
        offset: z.coerce.number().int().min(0).default(0),
      })
      .safeParse(req.query ?? {});
    if (!query.success) {
      return reply.code(422).send({ data: null, error: 'invalid_input', message: 'invalid_input' });
    }

    try {
      const rows = await withUser(toRpcIdentity(req.identity), (tx) =>
        tx.$queryRawUnsafe<Array<Record<string, unknown>>>(
          // "Recommended" (S4.5): the rank clock (set at publish, renew and Refresh), then the quality score, then newest. Boosts are
          // not a sort key: Premium and Featured placement are strips the app cuts from this order. `id` makes the page order total.
          `SELECT * FROM public.mobile_listings
             ORDER BY ranked_at DESC NULLS LAST, quality_score DESC, created_at DESC, id
             LIMIT $1 OFFSET $2`,
          query.data.limit,
          query.data.offset,
        ),
      );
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
