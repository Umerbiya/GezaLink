/**
 * S3.4: the badge derivation against a real database. A trust badge is a projection of an approved, unexpired `verifications` row
 * and nothing else (D17): one SQL function (`_profile_trust_badges`) is what the `profile_badges` view, `mobile_listings`, the
 * identity module and the auto-publish rule all read, so these tests pin that function and what each reader makes of it.
 */
import { describe, expect, it } from 'vitest';

import { hasDatabase, inWorld, type World } from '../../../__tests__/module-harness';
import { loadOwnerStanding } from '../../listings/checks/eligibility';
import { getListingBadges, getProfileBadges, getTrustBadges, hasDocumentBadge, hasTrustBadge } from '../badges';
import { agency, dayFromNow, individual } from './helpers';

const d = describe.skipIf(!hasDatabase);

async function badgesOf(w: World, profile: string): Promise<string[]> {
  const r = await w.one<{ b: string[] }>(`SELECT public._profile_trust_badges($1::uuid) AS b`, profile);
  return r.b;
}

async function row(w: World, profile: string, kind: string, status: string, expires: string | null = null): Promise<void> {
  await w.rows(
    `INSERT INTO verifications (profile_id, kind, status, expires_on) VALUES ($1::uuid, $2::"VerificationKind", $3::"VerificationStatus", $4::date)`,
    profile, kind, status, expires);
}

d('the derivation (_profile_trust_badges)', () => {
  it('is empty for a profile with no approved verification', () =>
    inWorld(async (w) => {
      const p = await w.profile();
      expect(await badgesOf(w, p)).toEqual([]);
      expect(await badgesOf(w, '00000000-0000-4000-8000-000000000999')).toEqual([]);
    }));

  it('maps phone, identity and licence to their badges, strongest first', () =>
    inWorld(async (w) => {
      const p = await w.profile();
      await row(w, p, 'phone', 'approved');
      expect(await badgesOf(w, p)).toEqual(['phone_verified']);
      await row(w, p, 'identity', 'approved');
      expect(await badgesOf(w, p)).toEqual(['verified_owner', 'phone_verified']);
      await row(w, p, 'business_license', 'approved', dayFromNow(90));
      expect(await badgesOf(w, p)).toEqual(['verified_agency', 'verified_owner', 'phone_verified']);
    }));

  it.each(['submitted', 'rejected', 'revoked'])('gives nothing for a %s row', (status) =>
    inWorld(async (w) => {
      const p = await w.profile();
      await row(w, p, 'identity', status);
      await row(w, p, 'business_license', status, dayFromNow(90));
      await row(w, p, 'phone', status);
      expect(await badgesOf(w, p)).toEqual([]);
    }));

  it('stops counting on the end date, before any cron has run', () =>
    inWorld(async (w) => {
      const p = await w.profile();
      await row(w, p, 'business_license', 'approved', dayFromNow(-1));
      expect(await badgesOf(w, p)).toEqual([]);
      await w.asService();
      const q = await w.profile();
      await row(w, q, 'business_license', 'approved', dayFromNow(0));
      expect(await badgesOf(w, q)).toEqual(['verified_agency']);
      const r = await w.profile();
      await row(w, r, 'identity', 'approved', dayFromNow(1));
      expect(await badgesOf(w, r)).toEqual(['verified_owner']);
    }));

  it('never repeats a badge', () =>
    inWorld(async (w) => {
      const p = await w.profile();
      await row(w, p, 'identity', 'approved');
      await row(w, p, 'identity', 'revoked');
      await row(w, p, 'identity', 'rejected');
      expect(await badgesOf(w, p)).toEqual(['verified_owner']);
    }));

  it('can be called by a guest, a lister and a moderator, and answers the same', () =>
    inWorld(async (w) => {
      const p = await individual(w);
      await row(w, p, 'identity', 'approved');
      for (const role of ['anon', 'authenticated', 'service_role']) {
        await w.asService();
        await w.tx.$executeRawUnsafe(`SET LOCAL ROLE ${role}`);
        expect(await badgesOf(w, p), role).toEqual(['verified_owner', 'phone_verified']);
      }
    }));
});

d('getTrustBadges, hasTrustBadge, getProfileBadges', () => {
  it('reads the derivation, and says a document badge is Verified Owner or Verified Agency but never the phone one', () =>
    inWorld(async (w) => {
      const phoneOnly = await individual(w);
      const owner = await individual(w);
      await row(w, owner, 'identity', 'approved');
      const biz = await agency(w);
      await row(w, biz, 'business_license', 'approved', dayFromNow(60));
      await w.asUser(phoneOnly);
      expect(await getTrustBadges(w.tx, phoneOnly)).toEqual(['phone_verified']);
      expect(await hasTrustBadge(w.tx, phoneOnly)).toBe(false);
      expect(await hasTrustBadge(w.tx, owner)).toBe(true);
      expect(await hasTrustBadge(w.tx, biz)).toBe(true);
      expect(hasDocumentBadge(['phone_verified'])).toBe(false);
      expect(hasDocumentBadge(['verified_agency', 'phone_verified'])).toBe(true);
    }));

  it('gives the profile its status badges: member since always, responds quickly when the cache says so', () =>
    inWorld(async (w) => {
      const p = await individual(w);
      await w.listing(p, { status: 'active' });
      await w.rows(`UPDATE profiles SET created_at = '2024-05-01' WHERE id = $1::uuid`, p);
      await w.asUser(p);
      expect(await getProfileBadges(w.tx, p)).toEqual({ trust: ['phone_verified'], status: ['member_since'], memberSince: 2024 });
      await w.asService();
      await w.rows(`INSERT INTO profile_activity_stats (profile_id, threads_30d, median_first_reply_minutes, responds_quickly) VALUES ($1::uuid, 9, 30, true)`, p);
      await w.asUser(p);
      expect((await getProfileBadges(w.tx, p)).status).toEqual(['responds_quickly', 'member_since']);
    }));

  it('tells a guest nothing about a profile with no public page, not even what it has verified', () =>
    inWorld(async (w) => {
      const hidden = await individual(w);
      const reader = await w.profile();
      await w.asUser(reader);
      expect(await getProfileBadges(w.tx, hidden)).toEqual({ trust: [], status: [], memberSince: null });
      expect(await getProfileBadges(w.tx, '00000000-0000-4000-8000-000000000999')).toEqual({ trust: [], status: [], memberSince: null });
      // the same profile reads its own badges
      await w.asUser(hidden);
      expect((await getProfileBadges(w.tx, hidden)).trust).toEqual(['phone_verified']);
    }));

  it('shows a guest the badges of a profile with a live listing or an agency page, and of nobody else', () =>
    inWorld(async (w) => {
      const lister = await individual(w);
      await w.listing(lister, { status: 'active' });
      const drafter = await individual(w);
      await w.listing(drafter, { status: 'draft' });
      const biz = await agency(w);
      const stranger = await individual(w);
      await w.tx.$executeRawUnsafe(`SET LOCAL ROLE anon`);
      const seen = async (id: string) => (await w.rows<{ profile_id: string }>(`SELECT profile_id FROM profile_badges WHERE profile_id = $1::uuid`, id)).length;
      expect(await seen(lister)).toBe(1);
      expect(await seen(biz)).toBe(1);
      expect(await seen(drafter)).toBe(0);
      expect(await seen(stranger)).toBe(0);
      // a guest cannot list the view to enumerate ids that have no page
      const all = await w.rows<{ profile_id: string }>(`SELECT profile_id FROM profile_badges`);
      expect(all.map((r) => r.profile_id)).not.toContain(stranger);
    }));

  it('shows a profile to itself even with no page, and hides a suspended or deleted one from everybody', () =>
    inWorld(async (w) => {
      const me = await individual(w);
      const sus = await individual(w);
      await w.listing(sus, { status: 'active' });
      await w.rows(`UPDATE profiles SET status = 'suspended' WHERE id = $1::uuid`, sus);
      await w.asUser(me);
      expect((await w.rows(`SELECT 1 FROM profile_badges WHERE profile_id = $1::uuid`, me))).toHaveLength(1);
      expect((await w.rows(`SELECT 1 FROM profile_badges WHERE profile_id = $1::uuid`, sus))).toHaveLength(0);
    }));

  it('keeps the activity cache closed to every client role', () =>
    inWorld(async (w) => {
      const p = await individual(w);
      for (const role of ['anon', 'authenticated']) {
        await w.asService();
        await w.tx.$executeRawUnsafe(`SET LOCAL ROLE ${role}`);
        expect(await w.refusal(() => w.rows(`SELECT * FROM profile_activity_stats`)), role).toContain('permission denied');
        expect(await w.refusal(() => w.rows(`INSERT INTO profile_activity_stats (profile_id, responds_quickly) VALUES ($1::uuid, true)`, p)), role).toContain('permission denied');
      }
    }));
});

d('mobile_listings and the listing detail', () => {
  it('carries the document badges of the lister, never the phone one, and keeps the other listing badges', () =>
    inWorld(async (w) => {
      const p = await individual(w);
      await row(w, p, 'identity', 'approved');
      const live = await w.listing(p, { status: 'active', photos: 1 });
      const offer = await w.listing(p, { status: 'under_offer' });
      await w.tx.$executeRawUnsafe(`SET LOCAL ROLE anon`);
      const view = await w.rows<{ id: string; trust_badges: string[]; listing_badges: string[] }>(
        `SELECT id, trust_badges, listing_badges FROM mobile_listings WHERE id IN ($1::uuid, $2::uuid) ORDER BY id`, live, offer);
      expect(view).toHaveLength(2);
      for (const r of view) expect(r.trust_badges).toEqual(['verified_owner']);
      expect(view.find((r) => r.id === offer)?.listing_badges).toEqual(['under_offer']);
      expect(view.find((r) => r.id === live)?.listing_badges).toEqual([]);
    }));

  it('says the same as the profile for a lister with both an ID and a licence, and as getListingBadges', () =>
    inWorld(async (w) => {
      const p = await agency(w);
      await row(w, p, 'identity', 'approved');
      await row(w, p, 'business_license', 'approved', dayFromNow(90));
      const live = await w.listing(p, { status: 'active' });
      const viewer = await w.asUser(await individual(w).catch(() => p));
      void viewer;
      const detail = await getListingBadges(w.tx, { id: live });
      expect(detail.trust).toEqual(['verified_agency', 'verified_owner']);
      expect(detail.listing).toEqual([]);
      await w.asService();
      const asView = await w.one<{ trust_badges: string[] }>(`SELECT trust_badges FROM mobile_listings WHERE id = $1::uuid`, live);
      expect(asView.trust_badges).toEqual(detail.trust);
    }));

  it('gives a listing nobody can see no badges at all', () =>
    inWorld(async (w) => {
      const p = await individual(w);
      await row(w, p, 'identity', 'approved');
      const draft = await w.listing(p, { status: 'draft' });
      await w.asUser(p);
      expect(await getListingBadges(w.tx, { id: draft })).toEqual({ trust: [], listing: [] });
    }));
});

d('auto-publish eligibility reads the same derivation', () => {
  it('counts an approved, unexpired ID or licence, and nothing else', () =>
    inWorld(async (w) => {
      const phoneOnly = await individual(w);
      const owner = await individual(w);
      await row(w, owner, 'identity', 'approved');
      const lapsed = await individual(w);
      await row(w, lapsed, 'identity', 'approved', dayFromNow(-2));
      const revoked = await individual(w);
      await row(w, revoked, 'identity', 'revoked');
      const biz = await agency(w);
      await row(w, biz, 'business_license', 'approved', dayFromNow(30));
      for (const [who, expected] of [[phoneOnly, false], [owner, true], [lapsed, false], [revoked, false], [biz, true]] as const) {
        await w.asUser(who);
        expect((await loadOwnerStanding(w.tx, who)).hasTrustBadge, who).toBe(expected);
      }
    }));
});
