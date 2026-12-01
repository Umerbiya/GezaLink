/**
 * S3.2: the database half of the automated checks, as the roles that run it: the cross-owner questions answered as counts,
 * the recorder, the auto-publish door and its second wall, row security, column grants, the enqueue trigger and the config.
 */
import { describe, expect, it } from 'vitest';

import { hammingDistance } from '../media-analysis';
import { DEFAULT_TEXT_POLICY } from '../checks/text-policy';
import { hasDatabase, inWorld, type World } from '../../../__tests__/module-harness';
import { addPhotos, CHECK_NAMES_SQL, configVersion, nearHash, randomHash, recordRun, trustedLister } from './checks-fixtures';

const d = describe.skipIf(!hasDatabase);
const sqlOf = (w: World, sql: string, ...params: unknown[]) => w.refusal(() => w.rows(sql, ...params));
const counts = (w: World, listing: string) =>
  w.rows<{ media_id: string; matches: number }>(`SELECT media_id, matches FROM public._photo_duplicate_counts($1::uuid)`, listing);

d('_photo_duplicate_counts', () => {
  it('counts the photos of other owners\' non-terminal listings within 6 bits, per own photo, and returns no other id', () =>
    inWorld(async (w) => {
      const a = await trustedLister(w, { trusted: false });
      const b = await trustedLister(w, { trusted: false });
      const h = randomHash();
      const mine = await w.listing(a, { status: 'pending_review' });
      const [m0, m1] = await addPhotos(w, mine, a, 2, [{ hash: h }, { hash: randomHash() }]);
      const theirs = await w.listing(b, { status: 'active' });
      await addPhotos(w, theirs, b, 2, [{ hash: nearHash(h, 6) }, { hash: nearHash(h, 2) }]);

      await w.asUser(a);
      const rows = await counts(w, mine);
      expect(rows).toEqual([{ media_id: m0, matches: 2 }]); // m1 matches nothing and is absent
      expect(Object.keys(rows[0]!).sort()).toEqual(['matches', 'media_id']);
      expect(m1).toBeDefined();
    }));

  it('does not match beyond 6 bits, a removed or archived listing, the owner\'s own other listing, or an unhashed photo', () =>
    inWorld(async (w) => {
      const a = await trustedLister(w, { trusted: false });
      const b = await trustedLister(w, { trusted: false });
      const h = randomHash();
      const mine = await w.listing(a, { status: 'pending_review' });
      await addPhotos(w, mine, a, 1, { hash: h });

      const far = await w.listing(b, { status: 'active' });
      await addPhotos(w, far, b, 1, { hash: nearHash(h, 7) });
      for (const status of ['removed', 'archived', 'rented', 'sold']) {
        const gone = await w.listing(b, { status });
        await addPhotos(w, gone, b, 1, { hash: h });
      }
      const pending = await w.listing(b, { status: 'active' });
      await addPhotos(w, pending, b, 1, { pending: true });
      const sameOwner = await w.listing(a, { status: 'active' });
      await addPhotos(w, sameOwner, a, 1, { hash: h });

      await w.asUser(a);
      expect(await counts(w, mine)).toEqual([]);
    }));

  it('counts another owner\'s draft and in-review listings (non-terminal), once per matching photo', () =>
    inWorld(async (w) => {
      const a = await trustedLister(w, { trusted: false });
      const b = await trustedLister(w, { trusted: false });
      const h = randomHash();
      const mine = await w.listing(a, { status: 'pending_review' });
      const [m0] = await addPhotos(w, mine, a, 1, { hash: h });
      for (const status of ['draft', 'pending_review', 'paused', 'expired']) {
        const l = await w.listing(b, { status });
        await addPhotos(w, l, b, 1, { hash: h });
      }
      await w.asUser(a);
      expect(await counts(w, mine)).toEqual([{ media_id: m0, matches: 4 }]);
    }));

  it('agrees with the TypeScript Hamming distance', () =>
    inWorld(async (w) => {
      for (let i = 0; i < 25; i++) {
        const x = randomHash();
        const y = i % 2 ? nearHash(x, i % 9) : randomHash();
        const [row] = await w.rows<{ d: number }>(`SELECT bit_count(('x' || $1)::bit(64) # ('x' || $2)::bit(64))::int AS d`, x, y);
        expect(row!.d).toBe(hammingDistance(x, y));
      }
    }));

  it('is the owner\'s and the staff\'s to ask: a stranger is forbidden, a moderator may, an unknown listing is not found', () =>
    inWorld(async (w) => {
      const a = await trustedLister(w, { trusted: false });
      const stranger = await trustedLister(w, { trusted: false });
      const mod = await w.profile('moderator');
      const mine = await w.listing(a, { status: 'pending_review' });
      await w.asUser(stranger);
      expect(await sqlOf(w, `SELECT * FROM public._photo_duplicate_counts($1::uuid)`, mine)).toMatch(/forbidden/);
      await w.asUser(mod);
      expect(await sqlOf(w, `SELECT * FROM public._photo_duplicate_counts($1::uuid)`, mine)).toBeNull();
      expect(await sqlOf(w, `SELECT * FROM public._photo_duplicate_counts($1::uuid)`, crypto.randomUUID())).toMatch(/listing_not_found/);
    }));

  it('needs a signed-in caller', () =>
    inWorld(async (w) => {
      const a = await trustedLister(w, { trusted: false });
      const mine = await w.listing(a, { status: 'pending_review' });
      await w.asUser(a);
      await w.tx.$queryRawUnsafe(`SELECT set_config('request.jwt.claims', '', true)`);
      expect(await sqlOf(w, `SELECT * FROM public._photo_duplicate_counts($1::uuid)`, mine)).toMatch(/unauthenticated/);
    }));
});

d('_price_band', () => {
  it('is the distribution of live listings of the same city, purpose and type, not counting the listing itself', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w, { trusted: false });
      const me = await w.listing(owner, { status: 'pending_review', price: 50000 });
      for (let i = 1; i <= 11; i++) await w.listing(owner, { status: 'active', price: i * 10000 });
      // not in the market: other purpose, other type, not live, deleted
      await w.listing(owner, { status: 'active', price: 9_000_000, purpose: 'sale' });
      await w.listing(owner, { status: 'active', price: 9_000_000, type: 'house' });
      await w.listing(owner, { status: 'paused', price: 9_000_000 });
      await w.listing(owner, { status: 'pending_review', price: 9_000_000 });
      const sub = await w.subCity();
      await w.asUser(owner);
      const [band] = await w.rows<{ n: number; p5: number; p95: number }>(
        `SELECT n, p5::float8 AS p5, p95::float8 AS p95 FROM public._price_band($1::uuid, 'rent'::"ListingPurpose", 'apartment'::"PropertyType", $2::uuid)`, sub, me);
      expect(band!.n).toBe(11);
      expect(band!.p5).toBeCloseTo(15000, 0); // 5th percentile of 10k..110k
      expect(band!.p95).toBeCloseTo(105000, 0);
    }));

  it('another city is another market', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w, { trusted: false });
      await w.listing(owner, { status: 'active', price: 10000 });
      const otherCity = await w.one<{ id: string }>(`INSERT INTO cities (name) VALUES ('Other ' || gen_random_uuid()) RETURNING id`);
      const otherSub = await w.one<{ id: string }>(`INSERT INTO sub_cities (city_id, name) VALUES ($1::uuid, 'S') RETURNING id`, otherCity.id);
      await w.asUser(owner);
      const [band] = await w.rows<{ n: number }>(`SELECT n FROM public._price_band($1::uuid, 'rent'::"ListingPurpose", 'apartment'::"PropertyType")`, otherSub.id);
      expect(band!.n).toBe(0);
    }));

  it('gives nothing to a caller who is not signed in', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w, { trusted: false });
      await w.listing(owner, { status: 'active', price: 10000 });
      const sub = await w.subCity();
      await w.asUser(owner);
      await w.tx.$queryRawUnsafe(`SELECT set_config('request.jwt.claims', '', true)`);
      const [band] = await w.rows<{ n: number }>(`SELECT n FROM public._price_band($1::uuid, 'rent'::"ListingPurpose", 'apartment'::"PropertyType")`, sub);
      expect(band!.n).toBe(0);
    }));
});

d('listing_moderation_checks: who writes, who reads', () => {
  it('the owner records a run through the door; a stranger is forbidden; a moderator may; nobody inserts directly', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w, { trusted: false });
      const stranger = await trustedLister(w, { trusted: false });
      const mod = await w.profile('moderator');
      const id = await w.listing(owner, { status: 'pending_review' });

      await w.asUser(owner);
      const run = await recordRun(w, id);
      expect(await w.rows(`SELECT check_name::text FROM listing_moderation_checks WHERE run_id = $1::uuid ORDER BY check_name`, run)).toHaveLength(6);

      await w.asUser(stranger);
      expect(await sqlOf(w, `SELECT public._record_listing_check_run($1::uuid, gen_random_uuid(), 'submit', NULL, '[]'::jsonb)`, id)).toMatch(/forbidden/);
      await w.asUser(mod);
      expect(await sqlOf(w, `SELECT public._record_listing_check_run($1::uuid, gen_random_uuid(), 'recheck', NULL, '[]'::jsonb)`, id)).toBeNull();

      await w.asUser(owner);
      expect(await sqlOf(w, `INSERT INTO listing_moderation_checks (listing_id, run_id, trigger, check_name, status) VALUES ($1::uuid, gen_random_uuid(), 'submit', 'text_policy', 'pass')`, id))
        .toMatch(/permission denied for table listing_moderation_checks/);
      expect(await sqlOf(w, `UPDATE listing_moderation_checks SET status = 'pass' WHERE listing_id = $1::uuid`, id)).toMatch(/permission denied/);
      expect(await sqlOf(w, `DELETE FROM listing_moderation_checks WHERE listing_id = $1::uuid`, id)).toMatch(/permission denied/);
    }));

  it('rejects an unknown check name, an unknown status, an unknown trigger, and the same check twice in a run', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w, { trusted: false });
      const id = await w.listing(owner, { status: 'pending_review' });
      await w.asUser(owner);
      const call = (results: unknown, trigger = 'submit', run = crypto.randomUUID()) =>
        sqlOf(w, `SELECT public._record_listing_check_run($1::uuid, $2::uuid, $3, NULL, $4::jsonb)`, id, run, trigger, JSON.stringify(results));
      expect(await call([{ check: 'vibes', status: 'pass' }])).toMatch(/invalid input value for enum/);
      expect(await call([{ check: 'text_policy', status: 'maybe' }])).toMatch(/invalid input value for enum/);
      expect(await call([{ check: 'text_policy', status: 'pass' }], 'whenever')).toMatch(/ck_listing_check_trigger/);
      const run = crypto.randomUUID();
      expect(await call([{ check: 'text_policy', status: 'pass' }, { check: 'text_policy', status: 'warn' }], 'submit', run)).toMatch(/duplicate key|unique/);
    }));

  it('a lister reads the checks of their own listing only; staff read all', () =>
    inWorld(async (w) => {
      const a = await trustedLister(w, { trusted: false });
      const b = await trustedLister(w, { trusted: false });
      const mod = await w.profile('moderator');
      const finance = await w.profile('finance');
      const la = await w.listing(a, { status: 'pending_review' });
      await w.asUser(a);
      await recordRun(w, la);
      await w.asUser(a);
      expect(await w.rows(`SELECT 1 FROM listing_moderation_checks WHERE listing_id = $1::uuid`, la)).toHaveLength(6);
      await w.asUser(b);
      expect(await w.rows(`SELECT 1 FROM listing_moderation_checks`)).toHaveLength(0);
      await w.asUser(mod);
      expect(await w.rows(`SELECT 1 FROM listing_moderation_checks WHERE listing_id = $1::uuid`, la)).toHaveLength(6);
      await w.asUser(finance);
      expect(await w.rows(`SELECT 1 FROM listing_moderation_checks`)).toHaveLength(0);
    }));
});

d('_auto_publish_listing: the second wall', () => {
  const publish = (w: World, id: string, run: string, spot = false) =>
    w.rows<{ p: boolean }>(`SELECT public._auto_publish_listing($1::uuid, $2::uuid, now() + interval '30 days', $3::boolean) AS p`, id, run, spot);

  it('publishes a pending_review listing whose newest run is clean, with the columns the approve door sets and its own audit row', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w);
      const id = await w.listing(owner, { status: 'pending_review' });
      await w.asUser(owner);
      const run = await recordRun(w, id);
      expect((await publish(w, id, run))[0]!.p).toBe(true);
      await w.asService();
      const row = await w.one<Record<string, unknown>>(
        `SELECT status::text, published_at IS NOT NULL AS pub, ranked_at IS NOT NULL AS ranked, activated_at IS NOT NULL AS act,
                expires_at > now() + interval '29 days' AS exp, reviewed_hash = public._listing_content_hash(l) AS hashed
           FROM listings l WHERE id = $1::uuid`, id);
      expect(row).toEqual({ status: 'active', pub: true, ranked: true, act: true, exp: true, hashed: true });
      const audit = await w.one<{ action: string; actor_id: string; note: string }>(
        `SELECT action, actor_id, note FROM audit_logs WHERE entity_id = $1::uuid`, id);
      expect(audit).toEqual({ action: 'listing_auto_published', actor_id: owner, note: 'auto_publish' });
    }));

  it('sets the same lifecycle columns as a moderator\'s approval', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w);
      const mod = await w.profile('moderator');
      const auto = await w.listing(owner, { status: 'pending_review' });
      const manual = await w.listing(owner, { status: 'pending_review' });
      await w.asUser(owner);
      const run = await recordRun(w, auto);
      await publish(w, auto, run);
      await w.asUser(mod);
      await w.rows(`SELECT public._move_listing($1::uuid, 'active'::"ListingStatus", 'pending_review'::"ListingStatus", now() + interval '30 days')`, manual);
      await w.asService();
      const cols = `status::text, published_at IS NOT NULL AS p, ranked_at IS NOT NULL AS r, activated_at IS NOT NULL AS a, expires_at IS NOT NULL AS e,
                    last_renewed_at IS NULL AS lr, rejection_reason IS NULL AS rr, reviewed_hash IS NOT NULL AS h`;
      const [x] = await w.rows(`SELECT ${cols} FROM listings WHERE id = $1::uuid`, auto);
      const [y] = await w.rows(`SELECT ${cols} FROM listings WHERE id = $1::uuid`, manual);
      expect(x).toEqual(y);
    }));

  it('queues a spot check only when asked, once per run', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w);
      const a = await w.listing(owner, { status: 'pending_review' });
      const b = await w.listing(owner, { status: 'pending_review' });
      await w.asUser(owner);
      const ra = await recordRun(w, a);
      const rb = await recordRun(w, b);
      await publish(w, a, ra, true);
      await publish(w, b, rb, false);
      await w.asService();
      expect(await w.rows(`SELECT listing_id::text, run_id::text, reviewed_at FROM listing_spot_checks`)).toEqual([{ listing_id: a, run_id: ra, reviewed_at: null }]);
    }));

  const refuses = (name: string, setup: (w: World, owner: string, id: string) => Promise<string | void>, message: RegExp) =>
    it(`refuses ${name}`, () =>
      inWorld(async (w) => {
        const owner = await trustedLister(w);
        const id = await w.listing(owner, { status: 'pending_review' });
        const run = (await setup(w, owner, id)) || (await (async () => { await w.asUser(owner); return recordRun(w, id); })());
        await w.asUser(owner);
        expect(await w.refusal(() => publish(w, id, run))).toMatch(message);
        await w.asService();
        expect((await w.one<{ status: string }>(`SELECT status::text FROM listings WHERE id = $1::uuid`, id)).status).toBe('pending_review');
      }));

  refuses('a run with a fail', async (w, o, id) => { await w.asUser(o); return recordRun(w, id, { text_policy: 'fail' }); }, /not_eligible/);
  refuses('a run with two warnings', async (w, o, id) => { await w.asUser(o); return recordRun(w, id, { text_policy: 'warn', image_quality: 'warn' }); }, /not_eligible/);
  refuses('an incomplete run', async (w, o, id) => {
    await w.asUser(o);
    const run = crypto.randomUUID();
    const five = CHECK_NAMES_SQL.slice(0, 5).map((check) => ({ check, status: 'pass', details: {} }));
    await w.rows(`SELECT public._record_listing_check_run($1::uuid, $2::uuid, 'submit', NULL, $3::jsonb)`, id, run, JSON.stringify(five));
    return run;
  }, /not_eligible/);
  refuses('a run that is not the newest', async (w, o, id) => {
    await w.asUser(o);
    const old = await recordRun(w, id);
    await recordRun(w, id, { text_policy: 'warn' });
    return old;
  }, /checks_stale/);
  refuses('a run that belongs to no listing of this owner', async () => crypto.randomUUID(), /checks_stale/);
  refuses('an owner with a take-down inside 90 days', async (w, o) => {
    await w.asService();
    await w.listing(o, { status: 'removed' });
  }, /not_eligible/);

  it('a take-down older than 90 days does not count', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w);
      const old = await w.listing(owner, { status: 'removed' });
      await w.rows(`UPDATE listings SET updated_at = now() - interval '91 days' WHERE id = $1::uuid`, old);
      const id = await w.listing(owner, { status: 'pending_review' });
      await w.asUser(owner);
      expect((await publish(w, id, await recordRun(w, id)))[0]!.p).toBe(true);
    }));

  it('does nothing to a listing that is not in review (false, not an error)', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w);
      for (const status of ['draft', 'active', 'rejected', 'removed']) {
        const id = await w.listing(owner, { status });
        await w.asUser(owner);
        const run = await recordRun(w, id);
        expect((await publish(w, id, run))[0]!.p, status).toBe(false);
        await w.asService();
        expect((await w.one<{ status: string }>(`SELECT status::text FROM listings WHERE id = $1::uuid`, id)).status).toBe(status);
      }
    }));

  it('is not a way for a stranger to publish, and not for a signed-out caller', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w);
      const stranger = await trustedLister(w);
      const id = await w.listing(owner, { status: 'pending_review' });
      await w.asUser(owner);
      const run = await recordRun(w, id);
      await w.asUser(stranger);
      expect(await w.refusal(() => publish(w, id, run))).toMatch(/forbidden/);
      await w.asUser(owner);
      await w.tx.$queryRawUnsafe(`SELECT set_config('request.jwt.claims', '', true)`);
      expect(await w.refusal(() => publish(w, id, run))).toMatch(/unauthenticated/);
    }));

  it('_move_listing still refuses the lister that edge (the door is the only other way in)', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w);
      const id = await w.listing(owner, { status: 'pending_review' });
      await w.asUser(owner);
      expect(await sqlOf(w, `SELECT public._move_listing($1::uuid, 'active'::"ListingStatus", 'pending_review'::"ListingStatus")`, id)).toMatch(/forbidden/);
    }));

  it('a bare UPDATE of the status still fails the guard', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w);
      const id = await w.listing(owner, { status: 'pending_review' });
      expect(await sqlOf(w, `UPDATE listings SET status = 'active' WHERE id = $1::uuid`, id)).toMatch(/illegal_transition/);
    }));
});

d('listing_spot_checks', () => {
  it('is visible to moderators and admins only, and written by nobody but the door', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w);
      const mod = await w.profile('moderator');
      const id = await w.listing(owner, { status: 'pending_review' });
      await w.asUser(owner);
      await w.rows(`SELECT public._auto_publish_listing($1::uuid, $2::uuid, NULL, true)`, id, await recordRun(w, id));
      await w.asUser(owner);
      expect(await w.rows(`SELECT 1 FROM listing_spot_checks`)).toHaveLength(0);
      expect(await sqlOf(w, `INSERT INTO listing_spot_checks (listing_id, run_id) VALUES ($1::uuid, gen_random_uuid())`, id)).toMatch(/permission denied/);
      await w.asUser(mod);
      expect(await w.rows(`SELECT 1 FROM listing_spot_checks`)).toHaveLength(1);
    }));

  it('a review needs both a time and an outcome, and the outcome is one of two', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w);
      const id = await w.listing(owner, { status: 'active' });
      const mk = (cols: string, vals: string) => sqlOf(w, `INSERT INTO listing_spot_checks (listing_id, run_id, ${cols}) VALUES ($1::uuid, gen_random_uuid(), ${vals})`, id);
      expect(await mk('reviewed_at', 'now()')).toMatch(/ck_listing_spot_check_reviewed/);
      expect(await mk('outcome', `'confirmed'`)).toMatch(/ck_listing_spot_check_reviewed/);
      expect(await mk('reviewed_at, outcome', `now(), 'shrug'`)).toMatch(/ck_listing_spot_check_outcome/);
      expect(await mk('reviewed_at, outcome', `now(), 'removed'`)).toBeNull();
    }));
});

d('listing_media analysis columns and the enqueue trigger', () => {
  it('a photo insert enqueues one analysis job; a video does not', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w, { trusted: false });
      const id = await w.listing(owner);
      const photo = await w.photo(id, owner, 0);
      await w.rows(
        `INSERT INTO listing_media (listing_id, storage_url, watermark_status, upload_source, sort_order, uploaded_by_id, media_type, provider, status)
         VALUES ($1::uuid, 'videos/x.mp4', 'applied', 'owner_upload', -1, $2::uuid, 'video', 'r2', 'pending')`, id, owner);
      const jobs = await w.rows<{ kind: string; payload: { media_id: string; listing_id: string } }>(
        `SELECT kind, payload FROM job_outbox WHERE payload ->> 'listing_id' = $1`, id);
      expect(jobs).toEqual([{ kind: 'listing_media.analyze', payload: { media_id: photo, listing_id: id } }]);
    }));

  it('a lister cannot write the analysis, on insert or on update', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w, { trusted: false });
      const id = await w.listing(owner);
      const photo = await w.photo(id, owner, 0);
      await w.asUser(owner);
      for (const col of ['phash', 'width', 'height', 'is_blank', 'analyzed_at']) {
        const value = col === 'phash' ? `'${randomHash()}'` : col === 'is_blank' ? 'false' : col === 'analyzed_at' ? 'now()' : '1600';
        expect(await sqlOf(w, `UPDATE listing_media SET ${col} = ${value} WHERE id = $1::uuid`, photo), col).toMatch(/permission denied for table listing_media/);
      }
      expect(await sqlOf(w, `INSERT INTO listing_media (listing_id, storage_url, watermark_status, upload_source, uploaded_by_id, phash)
                              VALUES ($1::uuid, 'x', 'applied', 'owner_upload', $2::uuid, $3)`, id, owner, randomHash())).toMatch(/permission denied/);
    }));

  it('a hash is 16 hex characters or nothing', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w, { trusted: false });
      const id = await w.listing(owner);
      const photo = await w.photo(id, owner, 0);
      for (const bad of ['xyz', 'ABCDEF0123456789', '0123456789abcde']) {
        expect(await sqlOf(w, `UPDATE listing_media SET phash = $2 WHERE id = $1::uuid`, photo, bad), bad).toMatch(/ck_listing_media_phash/);
      }
      expect(await sqlOf(w, `UPDATE listing_media SET phash = $2 WHERE id = $1::uuid`, photo, randomHash())).toBeNull();
    }));
});

d('system_configuration: the spot-check rate and the word lists', () => {
  it('spot_check_rate defaults to 0.2 through _cfg, with or without a configuration row, and the newest version wins', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w, { trusted: false });
      await w.asUser(owner);
      const rate = async () => Number((await w.one<{ r: string }>(`SELECT public._cfg('spot_check_rate')::text AS r`)).r);
      expect(await rate()).toBe(0.2);
      await w.asService();
      await configVersion(w, {});
      await w.asUser(owner);
      expect(await rate()).toBe(0.2);
      await w.asService();
      await configVersion(w, { spot_check_rate: 0.55 });
      await w.rows(`UPDATE system_configuration SET created_at = now() + interval '1 second' WHERE spot_check_rate = 0.55`);
      await w.asUser(owner);
      expect(await rate()).toBe(0.55);
      expect(await sqlOf(w, `SELECT public._cfg('nonsense')`)).toMatch(/unknown_setting/);
    }));

  it('the rate must be between 0 and 1', () =>
    inWorld(async (w) => {
      for (const bad of ['-0.1', '1.01']) {
        expect(await sqlOf(w, `INSERT INTO system_configuration (id, spot_check_rate) VALUES (gen_random_uuid()::text, ${bad})`), bad).toMatch(/ck_sysconfig_spot_check_rate/);
      }
      expect(await sqlOf(w, `INSERT INTO system_configuration (id, spot_check_rate) VALUES (gen_random_uuid()::text, 1)`)).toBeNull();
    }));

  it('the column defaults are the lists the service falls back on', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w, { trusted: false });
      expect((await w.one<{ p: unknown }>(`SELECT public.moderation_text_policy() AS p`)).p).toBeNull(); // no row yet
      await w.rows(`INSERT INTO system_configuration (id) VALUES (gen_random_uuid()::text)`);
      await w.asUser(owner);
      const row = await w.one<{ p: Record<string, string[]> }>(`SELECT public.moderation_text_policy() AS p`);
      expect(row.p).toEqual(DEFAULT_TEXT_POLICY);
    }));

  it('a lister cannot read the table itself, only the function', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w, { trusted: false });
      await w.asUser(owner);
      expect(await sqlOf(w, `SELECT banned_words_en FROM system_configuration`)).toMatch(/permission denied for table system_configuration/);
    }));
});

d('job_outbox', () => {
  it('is service_role only: a lister can neither read nor write the queue', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w, { trusted: false });
      await w.asUser(owner);
      expect(await sqlOf(w, `SELECT * FROM job_outbox`)).toMatch(/permission denied for table job_outbox/);
      expect(await sqlOf(w, `INSERT INTO job_outbox (kind, payload) VALUES ('x', '{}')`)).toMatch(/permission denied/);
    }));
});
