/**
 * S3.2: the automated checks inside the doors, as the roles that run them. A lister submits; the six checks are recorded; an
 * eligible lister's listing is published; a spot check is queued at the configured rate; a material edit is checked too.
 */
import { describe, expect, it } from 'vitest';

import { hasDatabase, inWorld, type World } from '../../../__tests__/module-harness';
import { CHECK_NAMES, getLatestChecks, previewChecks, recheckListing } from '../checks';
import { updateListing } from '../service';
import { renewListing, submitListing } from '../transitions';
import { addPhotos, configVersion, draftWithPhotos, nearHash, randomHash, trustedLister } from './checks-fixtures';

const d = describe.skipIf(!hasDatabase);

type Status = 'pass' | 'warn' | 'fail';
const recorded = async (w: World, listing: string) => {
  await w.asService();
  return w.rows<{ run_id: string; trigger: string; check_name: string; status: Status; details: Record<string, unknown>; revision_id: string | null }>(
    `SELECT run_id::text, trigger, check_name::text, status::text, details, revision_id::text
       FROM listing_moderation_checks WHERE listing_id = $1::uuid ORDER BY created_at, check_name`, listing);
};
const statusOf = async (w: World, id: string) => {
  await w.asService();
  return (await w.one<{ status: string }>(`SELECT status::text FROM listings WHERE id = $1::uuid`, id)).status;
};
const byCheck = (rows: Array<{ check_name: string; status: string }>) => Object.fromEntries(rows.map((r) => [r.check_name, r.status]));

d('submitListing: checks, then auto-publish', () => {
  it('a Verified Owner with a clean listing is published at once, with six recorded passes', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w);
      const id = await draftWithPhotos(w, owner);
      const actor = await w.asUser(owner);
      const result = await submitListing(w.tx, actor, { id });

      expect(result).toMatchObject({ status: 'active', auto_published: true, checks: { pass: 6, warn: 0, fail: 0 } });
      expect(result.published_at).not.toBeNull();
      expect(new Date(result.expires_at!).getTime()).toBeGreaterThan(Date.now() + 29 * 86_400_000);
      const rows = await recorded(w, id);
      expect(rows).toHaveLength(6);
      expect(new Set(rows.map((r) => r.run_id)).size).toBe(1);
      expect(rows.every((r) => r.trigger === 'submit' && r.status === 'pass')).toBe(true);
      expect(await w.rows(`SELECT action FROM audit_logs WHERE entity_id = $1::uuid`, id)).toEqual([{ action: 'listing_auto_published' }]);
    }));

  it('a lister with a business licence (Verified Agency) is trusted too', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w, { kind: 'business_license' });
      const id = await draftWithPhotos(w, owner);
      const actor = await w.asUser(owner);
      expect((await submitListing(w.tx, actor, { id })).status).toBe('active');
    }));

  it('a lister with no badge waits for a moderator, but the checks are recorded all the same', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w, { trusted: false });
      const id = await draftWithPhotos(w, owner);
      const actor = await w.asUser(owner);
      const result = await submitListing(w.tx, actor, { id });
      expect(result).toMatchObject({ status: 'pending_review', auto_published: false, published_at: null, checks: { pass: 6 } });
      expect(await recorded(w, id)).toHaveLength(6);
      expect(await w.rows(`SELECT 1 FROM audit_logs WHERE entity_id = $1::uuid`, id)).toHaveLength(0);
    }));

  it('an expired verification is no badge', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w, { expiresOn: '2020-01-01' });
      const id = await draftWithPhotos(w, owner);
      const actor = await w.asUser(owner);
      expect((await submitListing(w.tx, actor, { id })).status).toBe('pending_review');
    }));

  it('a revoked or merely submitted verification is no badge', () =>
    inWorld(async (w) => {
      const owner = await w.lister();
      for (const status of ['submitted', 'rejected', 'revoked']) {
        await w.rows(`INSERT INTO verifications (profile_id, kind, status) VALUES ($1::uuid, 'identity', $2::"VerificationStatus")`, owner, status);
      }
      const id = await draftWithPhotos(w, owner);
      const actor = await w.asUser(owner);
      expect((await submitListing(w.tx, actor, { id })).status).toBe('pending_review');
    }));

  it('a phone verification alone is no trust badge', () =>
    inWorld(async (w) => {
      const owner = await w.lister(); // phone verified only
      const id = await draftWithPhotos(w, owner);
      const actor = await w.asUser(owner);
      expect((await submitListing(w.tx, actor, { id })).status).toBe('pending_review');
    }));

  it('one warning still publishes; two do not', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w);
      const oneWarn = await draftWithPhotos(w, owner, { description: 'A bright two bedroom flat near the main road, call 0911234567 to see it on any day of the week.' });
      const twoWarn = await draftWithPhotos(w, owner, {
        title: 'Another bright apartment near the ring road', description: 'Call 0911234567 to see this other flat, which has a big living room and a parking space for two cars.',
        price: 90000, photoOpts: [{ width: 320, height: 240 }, {}, {}],
      });
      const actor = await w.asUser(owner);
      const a = await submitListing(w.tx, actor, { id: oneWarn });
      expect(a).toMatchObject({ status: 'active', checks: { warn: 1, fail: 0 } });
      const b = await submitListing(w.tx, actor, { id: twoWarn });
      expect(b).toMatchObject({ status: 'pending_review', auto_published: false, checks: { warn: 2 } });
      expect(byCheck(await recorded(w, twoWarn))).toMatchObject({ text_policy: 'warn', image_quality: 'warn' });
    }));

  it('a banned word fails the text check and sends the listing to a moderator', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w);
      const id = await draftWithPhotos(w, owner, { description: 'Nice flat. Pay the deposit by Western Union before the visit and the keys are yours, no questions asked.' });
      const actor = await w.asUser(owner);
      const result = await submitListing(w.tx, actor, { id });
      expect(result).toMatchObject({ status: 'pending_review', auto_published: false, checks: { fail: 1 } });
      expect(byCheck(await recorded(w, id)).text_policy).toBe('fail');
    }));

  it('photos the job has not analysed yet are a warning each, so they wait for a moderator rather than slip through', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w);
      const id = await draftWithPhotos(w, owner, { photoOpts: { pending: true } });
      const actor = await w.asUser(owner);
      const result = await submitListing(w.tx, actor, { id });
      expect(result).toMatchObject({ status: 'pending_review', checks: { warn: 2 } });
      const by = byCheck(await recorded(w, id));
      expect(by).toMatchObject({ duplicate_photos: 'warn', image_quality: 'warn' });
    }));

  it('a photo already on someone else\'s listing is a duplicate; three of them fail; the lister is never told whose', () =>
    inWorld(async (w) => {
      const thief = await trustedLister(w);
      const victim = await trustedLister(w, { trusted: false });
      const hashes = [randomHash(), randomHash(), randomHash()];
      const original = await w.listing(victim, { status: 'active', title: 'Original listing of a different flat' });
      await addPhotos(w, original, victim, 3, hashes.map((hash) => ({ hash })));

      const one = await draftWithPhotos(w, thief, { photoOpts: [{ hash: nearHash(hashes[0]!, 3) }, {}, {}] });
      const three = await draftWithPhotos(w, thief, { title: 'A completely different apartment title here', price: 70000, photoOpts: hashes.map((hash) => ({ hash: nearHash(hash, 2) })) });
      const actor = await w.asUser(thief);
      // one stolen photo is one warning, and the rule allows a trusted lister one warning (spec §2): it publishes. The spot check
      // and three-photo `fail` are what catch a pattern.
      const r1 = await submitListing(w.tx, actor, { id: one });
      expect(r1).toMatchObject({ status: 'active', checks: { warn: 1 } });
      const r3 = await submitListing(w.tx, actor, { id: three });
      expect(r3).toMatchObject({ status: 'pending_review', checks: { fail: 1 } });

      const rows = await recorded(w, three);
      const dup = rows.find((r) => r.check_name === 'duplicate_photos')!;
      expect(dup.status).toBe('fail');
      expect(dup.details.match_count).toBe(3);
      expect(JSON.stringify(rows)).not.toContain(original);
      expect(JSON.stringify(rows)).not.toContain(victim);
    }));

  it('a similar listing of the same owner in the same sub-city is a warning', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w);
      await w.listing(owner, { status: 'active', title: 'Two bedroom apartment in Bole', price: 45000 });
      const id = await draftWithPhotos(w, owner, { title: 'Two bedroom apartment in Bole!', price: 45500 });
      const actor = await w.asUser(owner);
      const result = await submitListing(w.tx, actor, { id });
      expect(result.checks).toMatchObject({ warn: 1 });
      expect(result.status).toBe('active'); // one warning is allowed
      const dup = (await recorded(w, id)).find((r) => r.check_name === 'duplicate_listing')!;
      expect(dup.status).toBe('warn');
    }));

  it('a similar title at a different price (beyond 2 %) is a different listing', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w);
      await w.listing(owner, { status: 'active', title: 'Two bedroom apartment in Bole', price: 45000 });
      const id = await draftWithPhotos(w, owner, { title: 'Two bedroom apartment in Bole', price: 60000 });
      const actor = await w.asUser(owner);
      await submitListing(w.tx, actor, { id });
      expect(byCheck(await recorded(w, id)).duplicate_listing).toBe('pass');
    }));

  it('a price far outside the market warns once the market has ten listings', () =>
    inWorld(async (w) => {
      const other = await trustedLister(w, { trusted: false });
      for (let i = 1; i <= 12; i++) await w.listing(other, { status: 'active', price: 20000 + i * 1000, title: `Market listing number ${i} for the band` });
      const owner = await trustedLister(w);
      const cheap = await draftWithPhotos(w, owner, { price: 40 });
      const fair = await draftWithPhotos(w, owner, { price: 30000, title: 'A fairly priced apartment in the area' });
      const actor = await w.asUser(owner);
      await submitListing(w.tx, actor, { id: cheap });
      await submitListing(w.tx, actor, { id: fair });
      expect(byCheck(await recorded(w, cheap)).price_sanity).toBe('warn');
      expect(byCheck(await recorded(w, fair)).price_sanity).toBe('pass');
    }));

  it('a take-down in the last 90 days sends an otherwise perfect listing to review; an old one does not', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w);
      const removed = await w.listing(owner, { status: 'removed' });
      const id = await draftWithPhotos(w, owner);
      const actor = await w.asUser(owner);
      expect((await submitListing(w.tx, actor, { id })).status).toBe('pending_review');

      await w.asService();
      await w.rows(`UPDATE listings SET updated_at = now() - interval '91 days' WHERE id = $1::uuid`, removed);
      const second = await draftWithPhotos(w, owner, { title: 'A second, different, apartment in Gerji' });
      await w.asUser(owner);
      expect((await submitListing(w.tx, actor, { id: second })).status).toBe('active');
    }));

  it('another owner\'s take-down does not count against this one', () =>
    inWorld(async (w) => {
      const other = await trustedLister(w);
      await w.listing(other, { status: 'removed' });
      const owner = await trustedLister(w);
      const id = await draftWithPhotos(w, owner);
      const actor = await w.asUser(owner);
      expect((await submitListing(w.tx, actor, { id })).status).toBe('active');
    }));

  it('a rejected listing that is resubmitted is checked again, as a resubmission', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w, { trusted: false });
      const id = await draftWithPhotos(w, owner, { status: 'rejected' });
      const actor = await w.asUser(owner);
      await submitListing(w.tx, actor, { id });
      expect((await recorded(w, id)).every((r) => r.trigger === 'resubmit')).toBe(true);
    }));

  it('the checks do not decide whether a listing may be submitted: a missing field still stops it first', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w);
      const id = await draftWithPhotos(w, owner, { photos: 2 });
      const actor = await w.asUser(owner);
      expect(await w.refusal(() => submitListing(w.tx, actor, { id }))).toBe('incomplete_listing');
      expect(await recorded(w, id)).toHaveLength(0);
      expect(await statusOf(w, id)).toBe('draft');
    }));
});

d('spot-check sampling', () => {
  const submitAs = async (w: World, rate: number | null) => {
    if (rate !== null) await configVersion(w, { spot_check_rate: rate });
    const owner = await trustedLister(w);
    const id = await draftWithPhotos(w, owner);
    const actor = await w.asUser(owner);
    const result = await submitListing(w.tx, actor, { id });
    await w.asService();
    const spots = await w.rows(`SELECT 1 FROM listing_spot_checks WHERE listing_id = $1::uuid`, id);
    return { result, spots: spots.length };
  };

  it('a rate of 1 queues every auto-published listing', () =>
    inWorld(async (w) => {
      const { result, spots } = await submitAs(w, 1);
      expect(result.status).toBe('active');
      expect(spots).toBe(1);
    }));

  it('a rate of 0 queues none', () =>
    inWorld(async (w) => {
      const { result, spots } = await submitAs(w, 0);
      expect(result.status).toBe('active');
      expect(spots).toBe(0);
    }));

  it('a listing that waits for a moderator is never queued (a moderator is already looking at it)', () =>
    inWorld(async (w) => {
      await configVersion(w, { spot_check_rate: 1 });
      const owner = await trustedLister(w, { trusted: false });
      const id = await draftWithPhotos(w, owner);
      const actor = await w.asUser(owner);
      await submitListing(w.tx, actor, { id });
      await w.asService();
      expect(await w.rows(`SELECT 1 FROM listing_spot_checks`)).toHaveLength(0);
    }));

  it('the default rate is read when no configuration row exists, and does not break publishing', () =>
    inWorld(async (w) => {
      const { result } = await submitAs(w, null);
      expect(result.status).toBe('active');
    }));
});

d('the lists are read from system_configuration', () => {
  it('a word an admin adds to the banned list fails the check; one they remove no longer does', () =>
    inWorld(async (w) => {
      await configVersion(w, { banned_words_en: ['penthouse'], flagged_words_en: [] });
      const owner = await trustedLister(w);
      const penthouse = await draftWithPhotos(w, owner, { description: 'A lovely penthouse apartment with a view over the city and a large terrace for guests.' });
      const wire = await draftWithPhotos(w, owner, { title: 'Another apartment with a view of the city', price: 80000, description: 'Pay by wire transfer when you come to see it, a lovely apartment with a terrace for guests.' });
      const actor = await w.asUser(owner);
      await submitListing(w.tx, actor, { id: penthouse });
      await submitListing(w.tx, actor, { id: wire });
      expect(byCheck(await recorded(w, penthouse)).text_policy).toBe('fail');
      expect(byCheck(await recorded(w, wire)).text_policy).toBe('pass'); // the default list was replaced
    }));
});

d('previewChecks, getLatestChecks, recheckListing', () => {
  it('a dry run answers and stores nothing', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w);
      const id = await draftWithPhotos(w, owner, { description: 'Call 0911234567 now to see this bright flat on the fourth floor with a balcony and parking.' });
      const actor = await w.asUser(owner);
      const report = await previewChecks(w.tx, actor, { id });
      expect(report.run_id).toBeNull();
      expect(report.results.map((r) => r.check)).toHaveLength(6);
      expect(report.summary).toEqual({ pass: 5, warn: 1, fail: 0 });
      expect(await recorded(w, id)).toHaveLength(0);
      expect(await statusOf(w, id)).toBe('draft');
    }));

  it('the newest recorded run comes back; an unsubmitted listing has none', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w, { trusted: false });
      const id = await draftWithPhotos(w, owner);
      const actor = await w.asUser(owner);
      expect(await getLatestChecks(w.tx, actor, { id })).toMatchObject({ run_id: null, results: [], summary: { pass: 0, warn: 0, fail: 0 } });
      await submitListing(w.tx, actor, { id });
      const report = await getLatestChecks(w.tx, actor, { id });
      expect(report).toMatchObject({ trigger: 'submit', summary: { pass: 6 } });
      expect(report.results.map((r) => r.check)).toEqual([...CHECK_NAMES]); // the documented order, not the read order
      expect(report.run_id).not.toBeNull();
    }));

  it('a stranger finds neither', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w, { trusted: false });
      const stranger = await trustedLister(w, { trusted: false });
      const id = await draftWithPhotos(w, owner);
      const actor = await w.asUser(stranger);
      expect(await w.refusal(() => previewChecks(w.tx, actor, { id }))).toBe('not_found');
      expect(await w.refusal(() => getLatestChecks(w.tx, actor, { id }))).toBe('not_found');
    }));

  it('a moderator re-checks a listing in review and the new run is the current one; a lister may not', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w, { trusted: false });
      const mod = await w.profile('moderator');
      const id = await draftWithPhotos(w, owner, { photoOpts: { pending: true } });
      const ownerActor = await w.asUser(owner);
      await submitListing(w.tx, ownerActor, { id });
      expect(byCheck(await recorded(w, id)).image_quality).toBe('warn');

      // the job has caught up since
      await w.asService();
      await w.rows(`UPDATE listing_media SET phash = substr(md5(random()::text), 1, 16), width = 1600, height = 1200, is_blank = false, analyzed_at = now() WHERE listing_id = $1::uuid`, id);

      await w.asUser(owner);
      expect(await w.refusal(() => recheckListing(w.tx, ownerActor, { id }))).toBe('forbidden');
      const modActor = await w.asUser(mod);
      const report = await recheckListing(w.tx, modActor, { id });
      expect(report).toMatchObject({ trigger: 'recheck', summary: { pass: 6 } });
      expect(await statusOf(w, id)).toBe('pending_review'); // a re-check never moves the listing

      await w.asUser(owner);
      expect((await getLatestChecks(w.tx, ownerActor, { id })).summary).toEqual({ pass: 6, warn: 0, fail: 0 });
    }));
});

d('material edits are checked', () => {
  it('a price change over 30 % records a run against the revision; a minor edit records none', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w);
      const id = await draftWithPhotos(w, owner, { status: 'active', price: 40000 });
      const actor = await w.asUser(owner);

      await updateListing(w.tx, actor, { id, description: 'A new description of the same bright apartment, a little longer than before, with parking.' });
      expect(await recorded(w, id)).toHaveLength(0);

      await w.asUser(owner);
      await updateListing(w.tx, actor, { id, price: 80000 });
      const rows = await recorded(w, id);
      expect(rows).toHaveLength(6);
      expect(rows.every((r) => r.trigger === 'material_edit' && r.revision_id !== null)).toBe(true);
      await w.asService();
      const rev = await w.one<{ id: string }>(`SELECT id::text FROM listing_revisions WHERE listing_id = $1::uuid AND status = 'pending'`, id);
      expect(rows[0]!.revision_id).toBe(rev.id);
      expect(await statusOf(w, id)).toBe('active'); // the old version stays live, and nothing is auto-applied
    }));

  it('the checks read the edit, not the live row: a phone number in a material edit is caught', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w);
      const id = await draftWithPhotos(w, owner, { status: 'active', price: 40000 });
      const actor = await w.asUser(owner);
      await updateListing(w.tx, actor, { id, price: 90000, description: 'Same flat as ever, but now please call 0911234567 and ask for the owner of the building.' });
      expect(byCheck(await recorded(w, id)).text_policy).toBe('warn');
    }));

  it('a second material edit records a second run, and the newest is the one that counts', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w);
      const id = await draftWithPhotos(w, owner, { status: 'active', price: 40000 });
      const actor = await w.asUser(owner);
      await updateListing(w.tx, actor, { id, price: 80000 });
      await w.asUser(owner);
      await updateListing(w.tx, actor, { id, price: 100 });
      const rows = await recorded(w, id);
      expect(new Set(rows.map((r) => r.run_id)).size).toBe(2);
      await w.asUser(owner);
      expect((await getLatestChecks(w.tx, actor, { id })).results.find((r) => r.check === 'price_sanity')).toBeDefined();
    }));
});

d('renewListing with changed content', () => {
  it('goes back through the checks (and auto-publish) like a submission', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w);
      const id = await draftWithPhotos(w, owner, { status: 'expired', reviewed: false });
      const actor = await w.asUser(owner);
      const result = await renewListing(w.tx, actor, { id });
      expect(result).toMatchObject({ status: 'active', auto_published: true, checks: { pass: 6 } });
      expect((await recorded(w, id)).every((r) => r.trigger === 'renew')).toBe(true);
    }));

  it('an untrusted lister\'s edited renewal waits for a moderator', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w, { trusted: false });
      const id = await draftWithPhotos(w, owner, { status: 'expired', reviewed: false });
      const actor = await w.asUser(owner);
      expect(await renewListing(w.tx, actor, { id })).toMatchObject({ status: 'pending_review', auto_published: false });
    }));

  it('unchanged content skips both review and checks, as before', () =>
    inWorld(async (w) => {
      const owner = await trustedLister(w);
      const id = await draftWithPhotos(w, owner, { status: 'expired', reviewed: true });
      const actor = await w.asUser(owner);
      const result = await renewListing(w.tx, actor, { id });
      expect(result.status).toBe('active');
      expect(result.checks).toBeUndefined();
      expect(await recorded(w, id)).toHaveLength(0);
    }));
});
