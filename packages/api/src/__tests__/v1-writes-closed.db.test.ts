/**
 * dec-22 SEC-01: the nine v1 `owner_*` write functions are `gone_upgrade_required` stubs.
 *
 * Each of them wrote a listing or its media with no revision, no checks, no fee and no boost, next to the v2 doors. The first three
 * tests are the audit's reproductions (`docs/dec_22/audit/06-security-audit.md`), run as the member who owns the listing.
 */
import { describe, expect, it } from 'vitest';

import { hasDatabase, inWorld, type World } from './module-harness';

const d = describe.skipIf(!hasDatabase);

const snapshot = (w: World, id: string) =>
  w.one<Record<string, unknown>>(
    `SELECT l.title, l.price::text, l.property_type::text, l.purpose::text, l.status::text, l.ranked_at, l.expires_at, l.deleted_at,
            (SELECT count(*)::int FROM listing_revisions r WHERE r.listing_id = l.id) AS revisions,
            (SELECT count(*)::int FROM listing_boosts b WHERE b.listing_id = l.id) AS boosts,
            (SELECT json_agg(json_build_array(m.id, m.is_primary, m.sort_order) ORDER BY m.id)::text FROM listing_media m WHERE m.listing_id = l.id) AS media
     FROM listings l WHERE l.id = $1::uuid`,
    id,
  );

/** Runs `sql` as the owner, expects the stub's refusal, and expects the listing to be exactly as it was. */
async function refused(w: World, owner: string, listing: string, sql: string, ...params: unknown[]): Promise<void> {
  await w.asService();
  const before = await snapshot(w, listing);
  await w.asUser(owner);
  expect(await w.refusal(() => w.rows(sql, ...params)), sql).toContain('gone_upgrade_required');
  await w.asService();
  expect(await snapshot(w, listing), sql).toEqual(before);
}

d('the audit reproductions', () => {
  it('owner_update_listing cannot rewrite a live listing', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const id = await w.listing(me, { status: 'active', price: 10000 });
      const sub = await w.subCity();
      await refused(
        w, me, id,
        `SELECT public.owner_update_listing($1::uuid, 'Call me on 0911223344 today', 'x', 999999::numeric, 'house', 'sale', $2::uuid)`,
        id, sub,
      );
    }));

  it('owner_renew_listing cannot move a listing up the ranking', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const id = await w.listing(me, { status: 'active' });
      await w.rows(`UPDATE listings SET ranked_at = now() - interval '10 days' WHERE id = $1::uuid`, id);
      await refused(w, me, id, `SELECT public.owner_renew_listing($1::uuid)`, id);
    }));

  it('owner_submit_listing cannot skip the phone check, the fee and the review', () =>
    inWorld(async (w) => {
      await w.rows(
        `INSERT INTO system_configuration (id, billing_enforce, created_at) VALUES (gen_random_uuid()::text, true, clock_timestamp())`,
      );
      const me = await w.lister({ phone: false });
      const id = await w.listing(me, { status: 'draft' });
      await refused(w, me, id, `SELECT public.owner_submit_listing($1::uuid)`, id);
    }));
});

d('every retired v1 write', () => {
  it('refuses the owner and changes nothing', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const id = await w.listing(me, { status: 'active', photos: 3 });
      const sub = await w.subCity();
      const media = (await w.rows<{ id: string }>(`SELECT id FROM listing_media WHERE listing_id = $1::uuid ORDER BY sort_order`, id)).map((r) => r.id);
      const create = `SELECT public.owner_create_listing('A brand new listing title', 'x', 1::numeric, 'apartment', 'rent', $1::uuid)`;
      await refused(w, me, id, create, sub);
      await refused(w, me, id, `SELECT public.owner_delete_listing($1::uuid)`, id);
      await refused(w, me, id, `SELECT public.owner_delete_listing_media($1::uuid)`, media[0]);
      await refused(w, me, id, `SELECT public.owner_delete_listing_video($1::uuid)`, media[0]);
      await refused(w, me, id, `SELECT public.owner_set_primary_media($1::uuid)`, media[2]);
      await refused(w, me, id, `SELECT public.owner_set_media_order($1::uuid, $2::uuid[])`, id, [...media].reverse());
      expect((await w.one<{ n: number }>(`SELECT count(*)::int AS n FROM listings WHERE owner_id = $1::uuid`, me)).n).toBe(1);
    }));

  it('each has one signature, so no overload is left writing', () =>
    inWorld(async (w) => {
      const rows = await w.rows<{ proname: string; n: number; stubs: number }>(
        `SELECT proname, count(*)::int AS n, count(*) FILTER (WHERE prosrc ~ '^\\s*BEGIN\\s+RAISE EXCEPTION ''gone_upgrade_required'';\\s+END;\\s*$')::int AS stubs
         FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname = ANY ($1::text[]) GROUP BY 1 ORDER BY 1`,
        [
          'owner_create_listing', 'owner_update_listing', 'owner_submit_listing', 'owner_renew_listing', 'owner_delete_listing',
          'owner_delete_listing_media', 'owner_delete_listing_video', 'owner_set_primary_media', 'owner_set_media_order',
        ],
      );
      expect(rows).toHaveLength(9);
      for (const r of rows) expect([r.n, r.stubs], r.proname).toEqual([1, 1]);
    }));
});
