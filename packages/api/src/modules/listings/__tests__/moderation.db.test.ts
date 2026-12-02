/**
 * S3.3: the moderation console against a real database, as the real roles (`authenticated` with the caller's claims, so row
 * security, grants and the staff-only SQL functions are all in play): the queue and its four tabs, the detail view with its
 * duplicate-photo comparison, the spot-check verdict, and the lister's notice that each decision queues.
 */
import { describe, expect, it } from 'vitest';

import { hasDatabase, inWorld, type World } from '../../../__tests__/module-harness';
import {
  getModerationCounts,
  getModerationDetail,
  listModerationQueue,
  reviewSpotCheck,
} from '../moderation';
import { approveListing, rejectListing, removeListing, submitListing } from '../transitions';

const d = describe.skipIf(!hasDatabase);

const CHECKS = ['required_fields', 'text_policy', 'duplicate_photos', 'duplicate_listing', 'price_sanity', 'image_quality'] as const;

/** A recorded run of the six checks with the given statuses (service role; the writer is `_record_listing_check_run`). */
async function run(w: World, listing: string, statuses: ('pass' | 'warn' | 'fail')[]): Promise<string> {
  const runId = crypto.randomUUID();
  for (let i = 0; i < CHECKS.length; i++) {
    await w.rows(
      `INSERT INTO listing_moderation_checks (listing_id, run_id, trigger, check_name, status)
       VALUES ($1::uuid, $2::uuid, 'submit', $3::"ListingCheckName", $4::"ListingCheckStatus")`,
      listing, runId, CHECKS[i], statuses[i] ?? 'pass',
    );
  }
  return runId;
}

async function jobs(w: World, listing: string) {
  await w.asService();
  return w.rows<{ kind: string; payload: { key: string; recipient_id: string; listing_id: string; vars: Record<string, unknown> } }>(
    `SELECT kind, payload FROM job_outbox WHERE kind = 'notification.send' AND payload->>'listing_id' = $1 ORDER BY id`, listing);
}

d('the queue', () => {
  it('lists pending listings oldest first, with the lister, trust kinds and check counts', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      await w.rows(`UPDATE profiles SET full_name = 'Abebe Kebede', account_type = 'individual' WHERE id = $1::uuid`, owner);
      await w.rows(`INSERT INTO verifications (profile_id, kind, status) VALUES ($1::uuid, 'identity', 'approved')`, owner);
      const older = await w.listing(owner, { status: 'pending_review', title: 'Older one', photos: 2 });
      const newer = await w.listing(owner, { status: 'pending_review', title: 'Newer one' });
      await w.rows(`UPDATE listings SET updated_at = now() - interval '3 days' WHERE id = $1::uuid`, older);
      await run(w, older, ['pass', 'warn', 'pass', 'pass', 'fail', 'pass']);
      const mod = await w.asUser(await w.profile('moderator'));
      const q = await listModerationQueue(w.tx, mod, { tab: 'pending' });
      const mine = q.rows.filter((r) => [older, newer].includes(r.listing_id));
      expect(mine.map((r) => r.title)).toEqual(['Older one', 'Newer one']);
      const first = mine[0]!;
      expect(first.owner_name).toBe('Abebe Kebede');
      expect(first.owner_account_type).toBe('individual');
      expect(first.trust_kinds).toEqual(['identity', 'phone']);
      expect(first.checks).toEqual({ pass: 4, warn: 1, fail: 1 });
      expect(first.photo_count).toBe(2);
      expect(first.cover_key).toMatch(/^listings\//);
      expect(Date.now() - Date.parse(first.queued_at)).toBeGreaterThan(2.9 * 86_400_000);
      expect(mine[1]!.checks).toEqual({ pass: 0, warn: 0, fail: 0 }); // never checked
      expect(q.total).toBeGreaterThanOrEqual(2);
    }));

  it('an expired verification is not a trust kind', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      await w.rows(
        `INSERT INTO verifications (profile_id, kind, status, expires_on) VALUES ($1::uuid, 'business_license', 'approved', current_date - 1)`, owner);
      const id = await w.listing(owner, { status: 'pending_review' });
      const q = await listModerationQueue(w.tx, await w.asUser(await w.profile('moderator')), { tab: 'pending' });
      expect(q.rows.find((r) => r.listing_id === id)!.trust_kinds).toEqual(['phone']);
    }));

  it('the moment a listing enters review is stamped by the trigger, whichever way it gets there', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const id = await w.listing(owner, { status: 'draft', photos: 3 });
      expect((await w.one<{ t: Date | null }>(`SELECT review_queued_at AS t FROM listings WHERE id = $1::uuid`, id)).t).toBeNull();
      const before = Date.now();
      const out = await submitListing(w.tx, await w.asUser(owner), { id });
      expect(out.status).toBe('pending_review'); // no badge: the auto-publish rule keeps it for a moderator
      await w.asService();
      const stamped = (await w.one<{ t: Date }>(`SELECT review_queued_at AS t FROM listings WHERE id = $1::uuid`, id)).t;
      expect(stamped.getTime()).toBeGreaterThanOrEqual(before - 2000);
      // an edit that is not a move does not re-stamp it
      await w.rows(`UPDATE listings SET title = 'Renamed' WHERE id = $1::uuid`, id);
      expect((await w.one<{ t: Date }>(`SELECT review_queued_at AS t FROM listings WHERE id = $1::uuid`, id)).t).toEqual(stamped);
    }));

  it('the Rejected and Removed tabs show the decision, who took it and why, newest first', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const modId = await w.profile('moderator', { name: 'Mulu Moderator' });
      const a = await w.listing(owner, { status: 'pending_review', title: 'Rejected A' });
      const b = await w.listing(owner, { status: 'pending_review', title: 'Rejected B' });
      const c = await w.listing(owner, { status: 'active', title: 'Removed C' });
      const mod = await w.asUser(modId);
      await rejectListing(w.tx, mod, { id: a, reason_code: 'poor_photos' });
      await rejectListing(w.tx, mod, { id: b, reason_code: 'other', note: 'Add the floor plan' });
      await removeListing(w.tx, mod, { id: c, reason: 'Photos are of another property' });
      // one transaction has one now(): spread the decisions the way real requests are
      await w.asService();
      await w.rows(`UPDATE audit_logs SET created_at = now() - interval '2 hours' WHERE entity_id = $1::uuid AND action = 'listing_rejected'`, a);
      await w.rows(`UPDATE audit_logs SET created_at = now() - interval '1 hour' WHERE entity_id = $1::uuid AND action = 'listing_rejected'`, b);
      await w.asUser(modId);
      const rejected = await listModerationQueue(w.tx, mod, { tab: 'rejected' });
      const mine = rejected.rows.filter((r) => [a, b].includes(r.listing_id));
      expect(mine.map((r) => r.title)).toEqual(['Rejected B', 'Rejected A']);
      expect(mine[0]).toMatchObject({ decided_by_name: 'Mulu Moderator', decision_reason: 'other: Add the floor plan', status: 'rejected' });
      expect(mine[1]!.decision_reason).toBe('poor_photos');
      const removed = await listModerationQueue(w.tx, mod, { tab: 'removed' });
      expect(removed.rows.find((r) => r.listing_id === c)).toMatchObject({
        decided_by_name: 'Mulu Moderator', decision_reason: 'Photos are of another property', status: 'removed',
      });
      // a decided listing leaves the pending tab
      const pending = await listModerationQueue(w.tx, mod, { tab: 'pending' });
      expect(pending.rows.some((r) => [a, b].includes(r.listing_id))).toBe(false);
    }));

  it('the Spot-check tab lists sampled listings that nobody has reviewed', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const open = await w.listing(owner, { status: 'active', title: 'Sampled' });
      const done = await w.listing(owner, { status: 'active', title: 'Reviewed' });
      const never = await w.listing(owner, { status: 'active', title: 'Not sampled' });
      const r1 = await run(w, open, []);
      const r2 = await run(w, done, []);
      const s1 = await w.one<{ id: string }>(`INSERT INTO listing_spot_checks (listing_id, run_id) VALUES ($1::uuid, $2::uuid) RETURNING id`, open, r1);
      await w.rows(
        `INSERT INTO listing_spot_checks (listing_id, run_id, reviewed_at, outcome) VALUES ($1::uuid, $2::uuid, now(), 'confirmed')`, done, r2);
      const q = await listModerationQueue(w.tx, await w.asUser(await w.profile('moderator')), { tab: 'spot_check' });
      const ids = q.rows.map((r) => r.listing_id);
      expect(ids).toContain(open);
      expect(ids).not.toContain(done);
      expect(ids).not.toContain(never);
      expect(q.rows.find((r) => r.listing_id === open)!.spot_check_id).toBe(s1.id);
    }));

  it('counts the tabs and the reports waiting', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const mod = await w.asUser(await w.profile('moderator'));
      const before = await getModerationCounts(w.tx, mod);
      await w.asService();
      const id = await w.listing(owner, { status: 'pending_review' });
      await w.listing(owner, { status: 'removed' });
      await w.rows(`INSERT INTO listing_reports (listing_id, reasons) VALUES ($1::uuid, ARRAY['scam'])`, id);
      await w.asUser((await w.one<{ id: string }>(`SELECT id FROM profiles WHERE role = 'moderator' ORDER BY created_at DESC LIMIT 1`)).id);
      const after = await getModerationCounts(w.tx, mod);
      expect(after.pending).toBe(before.pending + 1);
      expect(after.removed).toBe(before.removed + 1);
      expect(after.open_reports).toBe(before.open_reports + 1);
    }));

  it('pages the result and reports the total', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const mod = await w.asUser(await w.profile('moderator'));
      await w.asService();
      for (let i = 0; i < 3; i++) await w.listing(owner, { status: 'pending_review' });
      await w.asUser(mod.id);
      const one = await listModerationQueue(w.tx, mod, { tab: 'pending', page: 1, page_size: 2 });
      const two = await listModerationQueue(w.tx, mod, { tab: 'pending', page: 2, page_size: 2 });
      expect(one.rows).toHaveLength(2);
      expect(one.total).toBeGreaterThanOrEqual(3);
      expect(two.rows.length).toBeGreaterThanOrEqual(1);
      expect(two.rows.map((r) => r.listing_id)).not.toContain(one.rows[0]!.listing_id);
    }));

  it('refuses a tab it does not know', () =>
    inWorld(async (w) => {
      const mod = await w.asUser(await w.profile('moderator'));
      expect(await w.refusal(() => listModerationQueue(w.tx, mod, { tab: 'everything' as never }))).toBe('invalid_input');
    }));
});

d('who can open the console', () => {
  for (const role of ['user', 'finance'] as const) {
    it(`refuses a ${role} (matrix), and the SQL functions refuse them too`, () =>
      inWorld(async (w) => {
        const id = await w.profile(role);
        const owner = await w.lister();
        const listing = await w.listing(owner, { status: 'pending_review' });
        const actor = await w.asUser(id);
        expect(await w.refusal(() => listModerationQueue(w.tx, actor, { tab: 'pending' }))).toBe('forbidden');
        expect(await w.refusal(() => getModerationCounts(w.tx, actor))).toBe('forbidden');
        expect(await w.refusal(() => getModerationDetail(w.tx, actor, { id: listing }))).toBe('forbidden');
        // past the matrix: the database's own wall
        for (const sql of [
          `SELECT * FROM public.moderation_queue('pending', 10, 0)`,
          `SELECT * FROM public.moderation_tab_counts()`,
          `SELECT * FROM public.moderation_lister_summary('${owner}'::uuid)`,
          `SELECT * FROM public.moderation_photo_matches('${listing}'::uuid, 6)`,
          `SELECT * FROM public.moderation_decisions('${listing}'::uuid)`,
          `SELECT * FROM public.moderation_listing_reports('${listing}'::uuid)`,
          `SELECT public._review_spot_check(gen_random_uuid(), 'confirmed', NULL)`,
          `SELECT public._enqueue_listing_notification('${listing}'::uuid, 'listing.approved', '{}'::jsonb)`,
        ]) {
          expect(await w.refusal(() => w.rows(sql)), sql).toContain('forbidden');
        }
      }));
  }

  it('refuses a suspended moderator', () =>
    inWorld(async (w) => {
      const mod = await w.asUser(await w.profile('moderator', { status: 'suspended' }));
      expect(await w.refusal(() => listModerationQueue(w.tx, mod, { tab: 'pending' }))).toBe('account_suspended');
    }));

  it('a suspended moderator cannot take any decision (account_suspended), and nothing is queued', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const a = await w.listing(owner, { status: 'pending_review' });
      const b = await w.listing(owner, { status: 'pending_review' });
      const c = await w.listing(owner, { status: 'active' });
      const mod = await w.asUser(await w.profile('moderator', { status: 'suspended' }));
      expect(await w.refusal(() => approveListing(w.tx, mod, { id: a }))).toBe('account_suspended');
      expect(await w.refusal(() => rejectListing(w.tx, mod, { id: b, reason_code: 'duplicate' }))).toBe('account_suspended');
      expect(await w.refusal(() => removeListing(w.tx, mod, { id: c, reason: 'x' }))).toBe('account_suspended');
      for (const id of [a, b, c]) expect(await jobs(w, id)).toEqual([]);
    }));

  it('admits an admin', () =>
    inWorld(async (w) => {
      const admin = await w.asUser(await w.profile('admin'));
      expect((await listModerationQueue(w.tx, admin, { tab: 'pending' })).tab).toBe('pending');
    }));

  it('a guest has no identity at all', () =>
    inWorld(async (w) => {
      await w.tx.$executeRawUnsafe(`SET LOCAL ROLE anon`);
      expect(await w.refusal(() => w.rows(`SELECT * FROM public.moderation_tab_counts()`))).toMatch(/permission denied|unauthenticated/);
    }));
});

d('the detail view', () => {
  it('shows the other owner\'s listing next to a duplicated photo, and nothing of the lister\'s own', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const thief = await w.lister();
      const original = await w.lister();
      await w.rows(`UPDATE profiles SET full_name = 'Original Owner' WHERE id = $1::uuid`, original);
      const mine = await w.listing(owner, { status: 'pending_review', photos: 2 });
      const other = await w.listing(original, { status: 'active', photos: 1, title: 'The original ad' });
      const sameOwner = await w.listing(owner, { status: 'active', photos: 1, title: 'My other ad' });
      const gone = await w.listing(thief, { status: 'removed', photos: 1, title: 'Taken down' });
      const [m1, m2] = (await w.rows<{ id: string }>(`SELECT id FROM listing_media WHERE listing_id = $1::uuid ORDER BY sort_order`, mine)).map((r) => r.id);
      const [o1] = (await w.rows<{ id: string }>(`SELECT id FROM listing_media WHERE listing_id = $1::uuid`, other)).map((r) => r.id);
      const [s1] = (await w.rows<{ id: string }>(`SELECT id FROM listing_media WHERE listing_id = $1::uuid`, sameOwner)).map((r) => r.id);
      const [g1] = (await w.rows<{ id: string }>(`SELECT id FROM listing_media WHERE listing_id = $1::uuid`, gone)).map((r) => r.id);
      await w.rows(`UPDATE listing_media SET phash = 'ffff0000ffff0000' WHERE id = $1::uuid`, m1);
      await w.rows(`UPDATE listing_media SET phash = 'ffff0000ffff0003' WHERE id = $1::uuid`, o1); // 2 bits away
      await w.rows(`UPDATE listing_media SET phash = 'ffff0000ffff0000' WHERE id = $1::uuid`, s1); // same owner: not theft
      await w.rows(`UPDATE listing_media SET phash = 'ffff0000ffff0000' WHERE id = $1::uuid`, g1); // a removed listing: not live
      await w.rows(`UPDATE listing_media SET phash = '0000ffff0000ffff' WHERE id = $1::uuid`, m2); // far from everything
      const detail = await getModerationDetail(w.tx, await w.asUser(await w.profile('moderator')), { id: mine });
      expect(detail.photo_matches).toHaveLength(1);
      expect(detail.photo_matches[0]).toMatchObject({
        media_id: m1, other_media_id: o1, distance: 2, other_listing_id: other, other_title: 'The original ad',
        other_status: 'active', other_owner_name: 'Original Owner',
      });
    }));

  it('carries the listing, photos, check run, lister history, decisions, reports, revision and price history', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      await w.rows(`UPDATE profiles SET full_name = 'Hana Tadesse', account_type = 'agency' WHERE id = $1::uuid`, owner);
      await w.rows(`INSERT INTO agency_profiles (profile_id, business_name, slug) VALUES ($1::uuid, 'Hana Homes', 'hana-homes')`, owner);
      const modId = await w.profile('moderator', { name: 'Mulu Moderator' });
      const past = await w.listing(owner, { status: 'pending_review', title: 'Earlier ad' });
      const id = await w.listing(owner, { status: 'pending_review', title: 'Studio near the airport', photos: 3 });
      await run(w, id, ['pass', 'pass', 'warn', 'pass', 'pass', 'pass']);
      await w.rows(`INSERT INTO listing_reports (listing_id, reasons, note) VALUES ($1::uuid, ARRAY['scam'], 'Asks for a deposit first')`, id);
      const mod = await w.asUser(modId);
      await rejectListing(w.tx, mod, { id: past, reason_code: 'duplicate' });
      await w.asService();
      await w.rows(
        `INSERT INTO listing_price_history (listing_id, old_price, new_price) VALUES ($1::uuid, 100000, 90000)`, id);
      await w.asUser(modId);
      const d1 = await getModerationDetail(w.tx, mod, { id });
      expect(d1.listing).toMatchObject({ id, title: 'Studio near the airport', status: 'pending_review' });
      expect(d1.media).toHaveLength(3);
      expect(d1.media[0]).toMatchObject({ analyzed: false, is_primary: true });
      expect(d1.checks.summary).toEqual({ pass: 5, warn: 1, fail: 0 });
      expect(d1.checks.results.map((c) => c.check)).toEqual([...CHECKS]);
      expect(d1.lister).toMatchObject({
        full_name: 'Hana Tadesse', account_type: 'agency', agency_name: 'Hana Homes', trust_kinds: ['phone'],
        listings_total: 2, rejections: 1, removals: 0, open_reports: 1,
      });
      expect(d1.reports).toEqual([expect.objectContaining({ reasons: ['scam'], note: 'Asks for a deposit first', status: 'pending' })]);
      expect(d1.price_history).toEqual([expect.objectContaining({ old_price: '100000.00', new_price: '90000.00' })]);
      expect(d1.sub_city_name).toBe('T Sub');
      expect(d1.spot_check).toBeNull();
      expect(d1.decision).toBeNull();
      // the earlier decision shows on that listing, with who took it
      const d2 = await getModerationDetail(w.tx, mod, { id: past });
      expect(d2.decision).toEqual({ code: 'duplicate', note: null });
      expect(d2.decisions[0]).toMatchObject({ action: 'listing_rejected', actor_name: 'Mulu Moderator' });
    }));

  it('splits a removal reason (free text) from a rejection (code and note)', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const a = await w.listing(owner, { status: 'active' });
      const b = await w.listing(owner, { status: 'pending_review' });
      const mod = await w.asUser(await w.profile('moderator'));
      await removeListing(w.tx, mod, { id: a, reason: 'Fake: not the owner' });
      await rejectListing(w.tx, mod, { id: b, reason_code: 'other', note: 'Add: a floor plan' });
      expect((await getModerationDetail(w.tx, mod, { id: a })).decision).toEqual({ code: 'removed', note: 'Fake: not the owner' });
      expect((await getModerationDetail(w.tx, mod, { id: b })).decision).toEqual({ code: 'other', note: 'Add: a floor plan' });
    }));

  it('a pending edit and the open spot check show up', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const id = await w.listing(owner, { status: 'active' });
      const runId = await run(w, id, []);
      const sc = await w.one<{ id: string }>(`INSERT INTO listing_spot_checks (listing_id, run_id) VALUES ($1::uuid, $2::uuid) RETURNING id`, id, runId);
      await w.rows(
        `INSERT INTO listing_revisions (listing_id, requested_by, changes, reasons) VALUES ($1::uuid, $2::uuid, '{"listing":{"price":"1"}}'::jsonb, ARRAY['price'])`,
        id, owner);
      const detail = await getModerationDetail(w.tx, await w.asUser(await w.profile('moderator')), { id });
      expect(detail.spot_check?.id).toBe(sc.id);
      expect(detail.pending_revision?.reasons).toEqual(['price']);
    }));

  it('a listing that does not exist is not_found, and so is an archived one', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const archived = await w.listing(owner, { status: 'archived' });
      await w.rows(`UPDATE listings SET deleted_at = now() WHERE id = $1::uuid`, archived);
      const mod = await w.asUser(await w.profile('moderator'));
      expect(await w.refusal(() => getModerationDetail(w.tx, mod, { id: crypto.randomUUID() }))).toBe('not_found');
      expect(await w.refusal(() => getModerationDetail(w.tx, mod, { id: archived }))).toBe('not_found');
    }));
});

d('the notice to the lister', () => {
  it('approve queues listing.approved for the lister, with the listing\'s title', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const id = await w.listing(owner, { status: 'pending_review', title: '2-bed apartment, Bole' });
      await approveListing(w.tx, await w.asUser(await w.profile('moderator')), { id });
      expect(await jobs(w, id)).toEqual([
        { kind: 'notification.send', payload: { key: 'listing.approved', recipient_id: owner, listing_id: id, vars: { listing_title: '2-bed apartment, Bole' } } },
      ]);
    }));

  it('reject queues listing.rejected with the reason code and note', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const id = await w.listing(owner, { status: 'pending_review' });
      await rejectListing(w.tx, await w.asUser(await w.profile('moderator')), { id, reason_code: 'other', note: '  Add the floor plan ' });
      const [job] = await jobs(w, id);
      expect(job!.payload).toMatchObject({
        key: 'listing.rejected', recipient_id: owner, vars: { reason_code: 'other', note: 'Add the floor plan' },
      });
    }));

  it('remove queues listing.removed with the reason', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const id = await w.listing(owner, { status: 'active' });
      await removeListing(w.tx, await w.asUser(await w.profile('admin')), { id, reason: 'Photos are of another property' });
      const [job] = await jobs(w, id);
      expect(job!.payload).toMatchObject({ key: 'listing.removed', recipient_id: owner, vars: { reason: 'Photos are of another property' } });
    }));

  it('a refused decision queues nothing', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const id = await w.listing(owner, { status: 'active' }); // approve needs pending_review
      const pending = await w.listing(owner, { status: 'pending_review' });
      const mod = await w.asUser(await w.profile('moderator'));
      expect(await w.refusal(() => approveListing(w.tx, mod, { id }))).toBe('invalid_status');
      expect(await w.refusal(() => rejectListing(w.tx, mod, { id, reason_code: 'nonsense' }))).toBe('invalid_status');
      expect(await w.refusal(() => rejectListing(w.tx, mod, { id: pending, reason_code: 'other' }))).toBe('reason_required');
      expect(await w.refusal(() => removeListing(w.tx, mod, { id, reason: '  ' }))).toBe('reason_required');
      expect(await jobs(w, id)).toEqual([]);
      expect(await jobs(w, pending)).toEqual([]);
    }));

  it('a lister cannot queue a notice (not even to themselves), and a moderator cannot send the wrong one', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const id = await w.listing(owner, { status: 'active' });
      const modId = await w.profile('moderator');
      await w.asUser(owner);
      expect(await w.refusal(() => w.rows(`SELECT public._enqueue_listing_notification('${id}'::uuid, 'listing.approved', '{}'::jsonb)`))).toContain('forbidden');
      await w.asUser(modId);
      // the key must match where the listing is: an active listing was not rejected
      expect(await w.refusal(() => w.rows(`SELECT public._enqueue_listing_notification('${id}'::uuid, 'listing.rejected', '{}'::jsonb)`))).toContain('invalid_status');
      expect(await w.refusal(() => w.rows(`SELECT public._enqueue_listing_notification('${id}'::uuid, 'listing.marketing', '{}'::jsonb)`))).toContain('invalid_input');
      expect(await jobs(w, id)).toEqual([]);
    }));

  it('authenticated cannot read or write the job queue directly', () =>
    inWorld(async (w) => {
      const lister = await w.lister();
      const modId = await w.profile('moderator');
      await w.asUser(lister);
      expect(await w.refusal(() => w.rows(`INSERT INTO job_outbox (kind, payload) VALUES ('notification.send', '{}'::jsonb)`))).toMatch(/permission denied/);
      await w.asUser(modId);
      expect(await w.refusal(() => w.rows(`SELECT * FROM job_outbox`))).toMatch(/permission denied/);
    }));
});

d('spot checks', () => {
  async function sampled(w: World, owner: string) {
    const id = await w.listing(owner, { status: 'active' });
    const runId = await run(w, id, []);
    const sc = await w.one<{ id: string }>(`INSERT INTO listing_spot_checks (listing_id, run_id) VALUES ($1::uuid, $2::uuid) RETURNING id`, id, runId);
    return { listing: id, spot: sc.id };
  }

  it('confirmed: the sample is closed, the listing stays live, nobody is notified, the audit log says who looked', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const { listing, spot } = await sampled(w, owner);
      const modId = await w.profile('moderator');
      const out = await reviewSpotCheck(w.tx, await w.asUser(modId), { id: spot, outcome: 'confirmed', note: 'Looks right' });
      expect(out).toEqual({ id: spot, outcome: 'confirmed', listing_id: listing });
      await w.asService();
      expect(await w.one(`SELECT outcome, reviewed_by, note FROM listing_spot_checks WHERE id = $1::uuid`, spot)).toEqual({
        outcome: 'confirmed', reviewed_by: modId, note: 'Looks right',
      });
      expect((await w.one<{ status: string }>(`SELECT status::text FROM listings WHERE id = $1::uuid`, listing)).status).toBe('active');
      expect((await jobs(w, listing))).toEqual([]);
      expect(await w.rows(`SELECT action, actor_id FROM audit_logs WHERE entity_id = $1::uuid`, listing)).toEqual([
        { action: 'listing_spot_checked', actor_id: modId },
      ]);
    }));

  it('removed: the listing is taken down with the reason, the lister is told, the sample is closed', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const { listing, spot } = await sampled(w, owner);
      const mod = await w.asUser(await w.profile('moderator'));
      await reviewSpotCheck(w.tx, mod, { id: spot, outcome: 'removed', reason: 'Not the lister\'s property' });
      await w.asService();
      expect((await w.one<{ status: string; r: string }>(`SELECT status::text, rejection_reason AS r FROM listings WHERE id = $1::uuid`, listing)))
        .toEqual({ status: 'removed', r: 'Not the lister\'s property' });
      expect((await w.one<{ outcome: string }>(`SELECT outcome FROM listing_spot_checks WHERE id = $1::uuid`, spot)).outcome).toBe('removed');
      expect((await jobs(w, listing)).map((j) => j.payload.key)).toEqual(['listing.removed']);
    }));

  it('removed without a reason is refused and leaves the sample open', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const { listing, spot } = await sampled(w, owner);
      const mod = await w.asUser(await w.profile('moderator'));
      expect(await w.refusal(() => reviewSpotCheck(w.tx, mod, { id: spot, outcome: 'removed' }))).toBe('reason_required');
      await w.asService();
      expect((await w.one<{ r: Date | null }>(`SELECT reviewed_at AS r FROM listing_spot_checks WHERE id = $1::uuid`, spot)).r).toBeNull();
      expect((await w.one<{ status: string }>(`SELECT status::text FROM listings WHERE id = $1::uuid`, listing)).status).toBe('active');
    }));

  it('a sample can be closed once', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const { spot } = await sampled(w, owner);
      const mod = await w.asUser(await w.profile('moderator'));
      await reviewSpotCheck(w.tx, mod, { id: spot, outcome: 'confirmed' });
      expect(await w.refusal(() => reviewSpotCheck(w.tx, mod, { id: spot, outcome: 'confirmed' }))).toBe('invalid_status');
    }));

  it('an unknown sample is not_found; a lister and finance cannot close one; an unknown outcome is invalid', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      const { spot } = await sampled(w, owner);
      const finance = await w.profile('finance');
      const mod = await w.profile('moderator');
      await w.asUser(await w.profile('admin')); // sees every row; only the matrix and the SQL walls stand between
      const admin = await w.asUser(mod);
      expect(await w.refusal(() => reviewSpotCheck(w.tx, admin, { id: crypto.randomUUID(), outcome: 'confirmed' }))).toBe('not_found');
      expect(await w.refusal(() => reviewSpotCheck(w.tx, admin, { id: spot, outcome: 'maybe' as never }))).toBe('invalid_input');
      expect(await w.refusal(async () => reviewSpotCheck(w.tx, await w.asUser(finance), { id: spot, outcome: 'confirmed' }))).toMatch(/not_found|forbidden/);
      expect(await w.refusal(async () => reviewSpotCheck(w.tx, await w.asUser(owner), { id: spot, outcome: 'confirmed' }))).toMatch(/not_found|forbidden/);
    }));
});
