/**
 * S3.1: the database half, as the roles that will run it. Row security decides which rows a caller sees, column grants decide
 * what they may write, the status guard decides which moves are legal, and `current_actor()` is how the service learns who is
 * calling (`authenticated` has no grant on `profiles`).
 */
import { describe, expect, it } from 'vitest';

import { LISTING_STATUSES } from '../rules';
import { hasDatabase, inWorld, type World } from '../../../__tests__/module-harness';

const d = describe.skipIf(!hasDatabase);

const sqlOf = (w: World, sql: string, ...params: unknown[]) => w.refusal(() => w.rows(sql, ...params));

d('current_actor(): the S0.3 gap', () => {
  it('returns the caller\'s own profile, and nothing for a session with no profile or no claims', () =>
    inWorld(async (w) => {
      const me = await w.profile('moderator');
      await w.asUser(me);
      expect(await w.rows(`SELECT id, role, status FROM current_actor()`)).toEqual([{ id: me, role: 'moderator', status: 'active' }]);
      await w.asUser(me);
      await w.tx.$queryRawUnsafe(`SELECT set_config('request.jwt.claims', $1, true)`, JSON.stringify({ sub: '00000000-0000-4000-8000-0000000000ff' }));
      expect(await w.rows(`SELECT id FROM current_actor()`)).toEqual([]);
      await w.tx.$queryRawUnsafe(`SELECT set_config('request.jwt.claims', '', true)`);
      expect(await w.rows(`SELECT id FROM current_actor()`)).toEqual([]);
    }));

  it('is why loadActor cannot run there: a direct read of profiles is denied to authenticated', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      await w.asUser(me);
      expect(await sqlOf(w, `SELECT id FROM profiles WHERE id = $1::uuid`, me)).toMatch(/permission denied for table profiles/);
    }));

  it('reports a soft-deleted profile with its deleted_at, so the actor is refused everywhere', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      await w.rows(`UPDATE profiles SET deleted_at = now() WHERE id = $1::uuid`, me);
      const actor = await w.asUser(me);
      expect(actor.status).toBe('deleted');
    }));

  it('is not callable by anon', () =>
    inWorld(async (w) => {
      await w.tx.$executeRawUnsafe(`SET LOCAL ROLE anon`);
      expect(await sqlOf(w, `SELECT id FROM current_actor()`)).toMatch(/permission denied for function current_actor/);
    }));
});

d('row security on the listing tables', () => {
  it('a lister sees their own listings and nobody else\'s; admin and moderator see all; finance sees only those awaiting payment', () =>
    inWorld(async (w) => {
      const a = await w.lister();
      const b = await w.lister();
      const mod = await w.profile('moderator');
      const admin = await w.profile('admin');
      const finance = await w.profile('finance');
      const la = await w.listing(a, { status: 'draft' });
      const lb = await w.listing(b, { status: 'active' });
      const lp = await w.listing(b, { status: 'pending_payment' });
      const seen = async (who: string) => {
        await w.asUser(who);
        return (await w.rows<{ id: string }>(`SELECT id FROM listings WHERE id = ANY($1::uuid[])`, [la, lb, lp])).map((r) => r.id).sort();
      };
      expect(await seen(a)).toEqual([la]);
      expect(await seen(b)).toEqual([lb, lp].sort());
      expect(await seen(mod)).toEqual([la, lb, lp].sort());
      expect(await seen(admin)).toEqual([la, lb, lp].sort());
      expect(await seen(finance)).toEqual([lp]);
    }));

  it('the dependent tables follow the listing: metadata, media, price history, revisions, verifications', () =>
    inWorld(async (w) => {
      const a = await w.lister();
      const b = await w.lister();
      const la = await w.listing(a, { status: 'active', photos: 2 });
      await w.rows(`UPDATE listings SET price = 50000 WHERE id = $1::uuid`, la);
      await w.rows(`INSERT INTO listing_revisions (listing_id, requested_by, changes, reasons) VALUES ($1::uuid, $2::uuid, '{"listing":{"price":1}}', ARRAY['price_change'])`, la, a);
      const counts = async (who: string) => {
        await w.asUser(who);
        const c = async (t: string, col: string) => Number((await w.one<{ n: string }>(`SELECT count(*)::text AS n FROM ${t} WHERE ${col} = $1::uuid`, la)).n);
        return {
          metadata: await c('property_metadata', 'id'),
          media: await c('listing_media', 'listing_id'),
          history: await c('listing_price_history', 'listing_id'),
          revisions: await c('listing_revisions', 'listing_id'),
        };
      };
      expect(await counts(a)).toEqual({ metadata: 1, media: 2, history: 1, revisions: 1 });
      expect(await counts(b)).toEqual({ metadata: 0, media: 0, history: 0, revisions: 0 });
      // each reads their own phone verification and nobody else's
      await w.asUser(a);
      expect((await w.rows<{ profile_id: string }>(`SELECT profile_id FROM verifications`)).map((r) => r.profile_id)).toEqual([a]);
      await w.asUser(b);
      expect((await w.rows<{ profile_id: string }>(`SELECT profile_id FROM verifications`)).map((r) => r.profile_id)).toEqual([b]);
    }));

  it('anon reads none of it', () =>
    inWorld(async (w) => {
      await w.tx.$executeRawUnsafe(`SET LOCAL ROLE anon`);
      for (const t of ['listings', 'property_metadata', 'listing_media', 'listing_price_history', 'listing_revisions', 'verifications']) {
        expect(await sqlOf(w, `SELECT 1 FROM ${t} LIMIT 1`), t).toMatch(/permission denied/);
      }
    }));
});

d('column grants: the lifecycle columns are not the lister\'s to write', () => {
  const owned = async (w: World) => {
    const me = await w.lister();
    const id = await w.listing(me, { status: 'draft' });
    await w.asUser(me);
    return { me, id };
  };

  it.each([
    'status', 'published_at', 'ranked_at', 'expires_at', 'activated_at', 'last_renewed_at', 'rejection_reason',
    'archived_at', 'deleted_at', 'show_map', 'owner_id', 'reviewed_hash',
  ])('a lister cannot UPDATE %s', (column) =>
    inWorld(async (w) => {
      const { id } = await owned(w);
      const value = { status: `'active'`, show_map: 'true', owner_id: 'gen_random_uuid()', rejection_reason: `'x'`, reviewed_hash: `'x'` }[column] ?? 'now()';
      expect(await sqlOf(w, `UPDATE listings SET ${column} = ${value} WHERE id = $1::uuid`, id)).toMatch(/permission denied for table listings|violates foreign key/);
    }));

  it('a lister can UPDATE the content columns of their own listing and not those of another', () =>
    inWorld(async (w) => {
      const { me, id } = await owned(w);
      await w.asService();
      const other = await w.listing(await w.lister(), { status: 'draft' });
      await w.asUser(me);
      expect(await w.rows(`UPDATE listings SET title = 'Another good long title' WHERE id = $1::uuid RETURNING id`, id)).toHaveLength(1);
      expect(await w.rows(`UPDATE listings SET title = 'Another good long title' WHERE id = $1::uuid RETURNING id`, other)).toHaveLength(0);
    }));

  it('a lister cannot insert a listing that starts anywhere but at draft, with the map shown, as someone else, or already deleted', () =>
    inWorld(async (w) => {
      const sub = await w.subCity();
      const me = await w.lister();
      const someone = await w.lister();
      await w.asUser(me);
      const insert = (cols: string, vals: string) =>
        sqlOf(w, `INSERT INTO listings (title, price, property_type, purpose, sub_city_id, updated_at, ${cols}) VALUES ('A long enough title', 1, 'house', 'rent', '${sub}', now(), ${vals})`);
      const first = await insert('owner_id', `'${me}'`);
      expect(first, String(first)).toBeNull();
      expect(await insert('owner_id, status', `'${me}', 'active'`)).toMatch(/row-level security/);
      expect(await insert('owner_id, show_map', `'${me}', true`)).toMatch(/row-level security/);
      expect(await insert('owner_id', `'${someone}'`)).toMatch(/row-level security/);
      expect(await insert('owner_id, deleted_at', `'${me}', now()`)).toMatch(/permission denied|row-level security/);
      expect(await insert('owner_id, expires_at', `'${me}', now()`)).toMatch(/permission denied/);
    }));

  it('nobody but service_role can DELETE a listing', () =>
    inWorld(async (w) => {
      const { id } = await owned(w);
      expect(await sqlOf(w, `DELETE FROM listings WHERE id = $1::uuid`, id)).toMatch(/permission denied/);
    }));

  it('the lister cannot write a price-history row, a revision status, or the media status / provider columns', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const id = await w.listing(me, { status: 'active', photos: 1 });
      await w.asUser(me);
      expect(await sqlOf(w, `INSERT INTO listing_price_history (listing_id, old_price, new_price) VALUES ($1::uuid, 1, 2)`, id)).toMatch(/permission denied/);
      expect(await sqlOf(w, `UPDATE listing_media SET status = 'failed' WHERE listing_id = $1::uuid`, id)).toMatch(/permission denied/);
      expect(await sqlOf(w, `UPDATE listing_media SET provider = 'stream' WHERE listing_id = $1::uuid`, id)).toMatch(/permission denied/);
      expect(await sqlOf(w, `UPDATE listing_revisions SET status = 'applied'`)).toMatch(/permission denied/);
    }));

  it('media rows are only insertable by the listing\'s lister, as themselves', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const other = await w.lister();
      const mine = await w.listing(me, { status: 'draft' });
      await w.asUser(other);
      const insert = (listing: string, uploader: string) =>
        sqlOf(w, `INSERT INTO listing_media (listing_id, storage_url, upload_source, uploaded_by_id) VALUES ($1::uuid, 'listings/x.webp', 'owner_upload', $2::uuid)`, listing, uploader);
      expect(await insert(mine, other)).toMatch(/row-level security/);
      expect(await insert(mine, me)).toMatch(/row-level security/);
      await w.asUser(me);
      expect(await insert(mine, me)).toBeNull();
      expect(await insert(mine, other)).toMatch(/row-level security/);
    }));
});

d('the status guard and the doors', () => {
  it('a bare status UPDATE is refused with illegal_transition for any writer that can reach the column (service role)', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const id = await w.listing(me, { status: 'draft' });
      expect(await sqlOf(w, `UPDATE listings SET status = 'pending_review' WHERE id = $1::uuid`, id)).toMatch(/illegal_transition/);
      expect(await sqlOf(w, `UPDATE listings SET status = 'active' WHERE id = $1::uuid`, id)).toMatch(/illegal_transition/);
    }));

  it('the legacy service-role door is closed to authenticated; _move_listing is the only door it has', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const id = await w.listing(me, { status: 'draft' });
      await w.asUser(me);
      expect(await sqlOf(w, `SELECT public._transition_listing($1::uuid, 'pending_review'::"ListingStatus")`, id)).toMatch(/permission denied for function _transition_listing/);
      expect(await sqlOf(w, `SELECT public._transition_listings(ARRAY[$1::uuid], 'pending_review'::"ListingStatus", 'draft'::"ListingStatus")`, id)).toMatch(/permission denied/);
      expect(await w.rows(`SELECT public._move_listing($1::uuid, 'pending_review'::"ListingStatus", 'draft'::"ListingStatus") AS moved`, id)).toEqual([{ moved: true }]);
    }));

  it('_move_listing for a stranger is forbidden, with no session unauthenticated, and a missing id is listing_not_found', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const stranger = await w.lister();
      const id = await w.listing(me, { status: 'draft' });
      await w.asUser(stranger);
      expect(await sqlOf(w, `SELECT public._move_listing($1::uuid, 'pending_review'::"ListingStatus")`, id)).toMatch(/listing_not_found|forbidden/);
      // a stranger who somehow knew the id of a row they cannot read still hits the owner check: the door runs as its owner
      await w.tx.$queryRawUnsafe(`SELECT set_config('request.jwt.claims', '', true)`);
      expect(await sqlOf(w, `SELECT public._move_listing($1::uuid, 'pending_review'::"ListingStatus")`, id)).toMatch(/unauthenticated/);
      await w.asUser(me);
      expect(await sqlOf(w, `SELECT public._move_listing('00000000-0000-4000-8000-000000000999'::uuid, 'pending_review'::"ListingStatus")`)).toMatch(/listing_not_found/);
    }));

  it('every one of the 132 (from, to) pairs: the door succeeds exactly on an edge of workflow_transitions, and says illegal_transition otherwise', () =>
    inWorld(async (w) => {
      const edges = new Set((await w.rows<{ f: string; t: string }>(`SELECT from_status AS f, to_status AS t FROM workflow_transitions WHERE entity = 'listing'`)).map((r) => `${r.f}>${r.t}`));
      expect(edges.size).toBe(38); // S4.4 added rejected -> pending_payment
      const me = await w.lister();
      const mod = await w.profile('moderator'); // staff take every edge, so the guard is the only thing in the way
      const fixtures = new Map<string, string>();
      for (const from of LISTING_STATUSES) fixtures.set(from, await w.listing(me, { status: from }));
      await w.asUser(mod);
      let legal = 0;
      for (const from of LISTING_STATUSES) {
        for (const to of LISTING_STATUSES) {
          if (from === to) continue;
          const id = fixtures.get(from)!;
          const msg = await w.refusal(() => w.rows(`SELECT public._move_listing($1::uuid, $2::"ListingStatus", $3::"ListingStatus")`, id, to, from));
          if (edges.has(`${from}>${to}`)) {
            expect(msg, `${from} -> ${to} is an edge`).toBeNull();
            legal++;
          } else {
            expect(msg, `${from} -> ${to} is not an edge`).toMatch(/illegal_transition/);
          }
        }
      }
      expect(legal).toBe(38);
    }));

  it('a terminal listing has no way out, whoever asks', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const mod = await w.profile('moderator');
      for (const terminal of ['rented', 'sold', 'removed', 'archived']) {
        const id = await w.listing(me, { status: terminal });
        for (const who of [me, mod]) {
          await w.asUser(who);
          for (const to of LISTING_STATUSES.filter((s) => s !== terminal)) {
            // the lister is refused a staff edge before the guard is asked; either way nothing moves
            const expected = who === mod ? /illegal_transition/ : /illegal_transition|forbidden/;
            expect(await sqlOf(w, `SELECT public._move_listing($1::uuid, $2::"ListingStatus")`, id, to), `${terminal} -> ${to}`).toMatch(expected);
          }
        }
        await w.asService();
      }
    }));

  it('the revision door: one writer, three edges, and only a lister or moderator may use it', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const stranger = await w.lister();
      const mod = await w.profile('moderator');
      const id = await w.listing(me, { status: 'active' });
      const rev = (await w.one<{ id: string }>(`INSERT INTO listing_revisions (listing_id, requested_by, changes, reasons) VALUES ($1::uuid, $2::uuid, '{}', ARRAY['purpose']) RETURNING id`, id, me)).id;
      expect(await sqlOf(w, `UPDATE listing_revisions SET status = 'applied' WHERE id = $1::uuid`, rev)).toMatch(/illegal_transition/);
      await w.asUser(stranger);
      expect(await sqlOf(w, `SELECT public._move_revision($1::uuid, 'withdrawn'::"ListingRevisionStatus")`, rev)).toMatch(/revision_not_found|forbidden/);
      await w.asUser(me);
      expect(await w.rows(`SELECT public._move_revision($1::uuid, 'withdrawn'::"ListingRevisionStatus", 'pending'::"ListingRevisionStatus") AS moved`, rev)).toEqual([{ moved: true }]);
      // terminal: nothing leaves withdrawn, not even for a moderator
      await w.asUser(mod);
      expect(await sqlOf(w, `SELECT public._move_revision($1::uuid, 'applied'::"ListingRevisionStatus")`, rev)).toMatch(/illegal_transition/);
    }));

  it('a lister cannot take a staff edge on their own listing, even through the door (approve, reject, remove)', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const review = await w.listing(me, { status: 'pending_review' });
      const live = await w.listing(me, { status: 'active' });
      await w.asUser(me);
      const move = (id: string, to: string) => sqlOf(w, `SELECT public._move_listing($1::uuid, $2::"ListingStatus")`, id, to);
      expect(await move(review, 'active')).toMatch(/forbidden/);
      expect(await move(review, 'rejected')).toMatch(/forbidden/);
      expect(await move(review, 'removed')).toMatch(/forbidden/);
      expect(await move(live, 'removed')).toMatch(/forbidden/);
      // what the lister may do is untouched
      expect(await move(review, 'archived')).toBeNull();
      expect(await move(live, 'paused')).toBeNull();
    }));

  it('a moderator and an admin take every edge the guard allows; finance takes exactly one', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const mod = await w.profile('moderator');
      const admin = await w.profile('admin');
      const finance = await w.profile('finance');
      const review = await w.listing(me, { status: 'pending_review' });
      const paying = await w.listing(me, { status: 'pending_payment' });
      const paying2 = await w.listing(me, { status: 'pending_payment' });
      await w.asUser(mod);
      expect(await sqlOf(w, `SELECT public._move_listing($1::uuid, 'rejected'::"ListingStatus")`, review)).toBeNull();
      await w.asUser(admin);
      expect(await sqlOf(w, `SELECT public._move_listing($1::uuid, 'removed'::"ListingStatus")`, review)).toBeNull();
      await w.asUser(finance);
      expect(await sqlOf(w, `SELECT public._move_listing($1::uuid, 'draft'::"ListingStatus")`, paying)).toMatch(/forbidden/);
      expect(await sqlOf(w, `SELECT public._move_listing($1::uuid, 'removed'::"ListingStatus")`, paying)).toMatch(/forbidden/);
      expect(await sqlOf(w, `SELECT public._move_listing($1::uuid, 'pending_review'::"ListingStatus")`, paying2)).toBeNull();
    }));

  it('a lister can withdraw their own pending edit through the door, and can neither apply nor reject it', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const id = await w.listing(me, { status: 'active' });
      const mk = async () => (await w.one<{ id: string }>(`INSERT INTO listing_revisions (listing_id, requested_by, changes, reasons, status) VALUES ($1::uuid, $2::uuid, '{}', ARRAY['purpose'], 'pending') ON CONFLICT DO NOTHING RETURNING id`, id, me)).id;
      const rev = await mk();
      await w.asUser(me);
      expect(await sqlOf(w, `SELECT public._move_revision($1::uuid, 'applied'::"ListingRevisionStatus")`, rev)).toMatch(/forbidden/);
      expect(await sqlOf(w, `SELECT public._move_revision($1::uuid, 'rejected'::"ListingRevisionStatus")`, rev)).toMatch(/forbidden/);
      expect(await sqlOf(w, `SELECT public._move_revision($1::uuid, 'withdrawn'::"ListingRevisionStatus")`, rev)).toBeNull();
    }));

  it('a lister cannot stamp a review, and a moderator can', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const mod = await w.profile('moderator');
      const id = await w.listing(me, { status: 'active', reviewed: false });
      await w.asUser(me);
      expect(await sqlOf(w, `SELECT public._stamp_listing_review($1::uuid)::text`, id)).toMatch(/forbidden/);
      await w.asUser(mod);
      expect(await sqlOf(w, `SELECT public._stamp_listing_review($1::uuid)::text`, id)).toBeNull();
    }));
});
