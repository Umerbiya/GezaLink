/**
 * S3.5: "Become an agency" and the public agency and lister pages, as the real roles against a real database.
 */
import { describe, expect, it } from 'vitest';

import { becomeAgency, getMyAgency, isSlugAvailable, updateAgency } from '../agency';
import { slugify, isValidSlug } from '../rules';
import { hasDatabase, inWorld, type World } from '../../../__tests__/module-harness';
import { approvedRow } from './helpers';

const d = describe.skipIf(!hasDatabase);

const form = (over: Record<string, unknown> = {}) => ({ business_name: 'Habesha Homes', slug: `habesha-${crypto.randomUUID().slice(0, 8)}`, ...over });

async function publicAgency(w: World, slug: string) {
  await w.asService();
  return w.rows<Record<string, unknown>>(`SELECT * FROM public.public_agency_page($1)`, slug);
}

describe('slugify', () => {
  it('makes a url slug from a business name', () => {
    expect(slugify('Habesha Homes & Real Estate PLC')).toBe('habesha-homes-and-real-estate-plc');
    expect(slugify('  Café Bole  ')).toBe('cafe-bole');
    expect(slugify('ሀበሻ ቤቶች')).toBe('');
    expect(isValidSlug('habesha-homes')).toBe(true);
    for (const bad of ['ab', '-x-', 'Has Space', 'a--b', 'x'.repeat(61)]) expect(isValidSlug(bad), bad).toBe(false);
  });
});

d('becomeAgency', () => {
  it('creates the page and moves the account type, in one go', () =>
    inWorld(async (w) => {
      const sub = await w.subCity();
      const me = await w.lister();
      const actor = await w.asUser(me);
      const f = form({ about_en: ' We list homes. ', office_phone: '0911 22 33 44', website: 'https://habesha.example', languages: ['en', 'am'], sub_city_id: sub });
      await becomeAgency(w.tx, actor, f);
      const mine = await getMyAgency(w.tx, actor);
      expect(mine).toMatchObject({ business_name: 'Habesha Homes', slug: f.slug, about_en: 'We list homes.', office_phone: '+251911223344', languages: ['en', 'am'], sub_city_id: sub });
      await w.asService();
      expect((await w.one<{ a: string }>(`SELECT account_type::text AS a FROM profiles WHERE id = $1::uuid`, me)).a).toBe('agency');
      expect((await w.one<{ n: number }>(`SELECT count(*)::int AS n FROM audit_logs WHERE action = 'agency_created' AND entity_id = $1::uuid`, me)).n).toBe(1);
    }));

  it('upgrades an individual', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      await w.rows(`UPDATE profiles SET account_type = 'individual' WHERE id = $1::uuid`, me);
      await becomeAgency(w.tx, await w.asUser(me), form());
      await w.asService();
      expect((await w.one<{ a: string }>(`SELECT account_type::text AS a FROM profiles WHERE id = $1::uuid`, me)).a).toBe('agency');
    }));

  it('refuses staff, a suspended user and a second page', () =>
    inWorld(async (w) => {
      for (const role of ['moderator', 'admin', 'finance'] as const) {
        const staff = await w.profile(role);
        expect(await w.refusal(async () => becomeAgency(w.tx, await w.asUser(staff), form())), role).toBe('forbidden');
      }
      const sus = await w.lister({ status: 'suspended' });
      expect(await w.refusal(async () => becomeAgency(w.tx, await w.asUser(sus), form()))).toBe('account_suspended');
      const me = await w.lister();
      const actor = await w.asUser(me);
      await becomeAgency(w.tx, actor, form());
      expect(await w.refusal(() => becomeAgency(w.tx, actor, form()))).toContain('already_agency');
    }));

  it('refuses a taken slug, a bad slug and bad fields, with the stable codes', () =>
    inWorld(async (w) => {
      const first = await w.lister();
      const f = form();
      await becomeAgency(w.tx, await w.asUser(first), f);
      const actor = await w.asUser(await (async () => { await w.asService(); return w.lister(); })());
      const cases: Array<[Record<string, unknown>, string]> = [
        [{ slug: f.slug }, 'slug_taken'],
        [{ slug: 'No Good' }, 'invalid_slug'],
        [{ slug: 'ab' }, 'invalid_slug'],
        [{ business_name: '   ' }, 'invalid_business_name'],
        [{ office_phone: '12345' }, 'invalid_phone'],
        [{ website: 'javascript:alert(1)' }, 'invalid_website'],
        [{ languages: ['xx'] }, 'invalid_languages'],
        [{ sub_city_id: crypto.randomUUID() }, 'invalid_sub_city'],
        [{ about_en: 'x'.repeat(2001) }, 'invalid_about'],
        [{ logo_key: 'agencies/someone-else/logo.png' }, 'invalid_media_key'],
      ];
      for (const [over, code] of cases) expect(await w.refusal(() => becomeAgency(w.tx, actor, form(over))), code).toContain(code);
    }));

  it('answers whether a slug is free', () =>
    inWorld(async (w) => {
      const a = await w.asUser(await w.lister());
      const f = form();
      expect(await isSlugAvailable(w.tx, a, { slug: f.slug })).toBe(true);
      await becomeAgency(w.tx, a, f);
      expect(await isSlugAvailable(w.tx, a, { slug: f.slug.toUpperCase() })).toBe(false);
    }));

  it('keeps agency_profiles closed to a signed-in user', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      await becomeAgency(w.tx, await w.asUser(me), form());
      expect(await w.refusal(() => w.rows(`SELECT * FROM agency_profiles`))).toContain('permission denied');
      expect(await w.refusal(() => w.rows(`UPDATE profiles SET account_type = 'individual' WHERE id = $1::uuid`, me))).toContain('permission denied');
    }));
});

d('updateAgency', () => {
  it('edits the page, keeps the slug, and refuses someone with no agency', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const actor = await w.asUser(me);
      const f = form();
      await becomeAgency(w.tx, actor, f);
      const out = await updateAgency(w.tx, actor, { business_name: 'New Name', about_am: 'ስለ እኛ', languages: ['am'], logo_key: `agencies/${me}/logo-1.webp` });
      expect(out).toMatchObject({ business_name: 'New Name', slug: f.slug, about_am: 'ስለ እኛ', logo_key: `agencies/${me}/logo-1.webp` });
      const stranger = await w.asUser(await (async () => { await w.asService(); return w.lister(); })());
      expect(await w.refusal(() => updateAgency(w.tx, stranger, { business_name: 'X Co' }))).toContain('not_agency');
      const again = await w.asUser(me);
      expect(await w.refusal(() => updateAgency(w.tx, again, { business_name: '' }))).toContain('invalid_business_name');
    }));
});

d('public pages', () => {
  it('shows an agency page to a guest, with the licence number only while Verified Agency holds', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const f = form({ office_phone: '0911223344' });
      await becomeAgency(w.tx, await w.asUser(me), f);
      await w.asService();
      await w.rows(`UPDATE agency_profiles SET license_number = 'TL-123' WHERE profile_id = $1::uuid`, me);
      let [page] = await publicAgency(w, f.slug);
      expect(page).toMatchObject({ business_name: 'Habesha Homes', office_phone: '+251911223344', license_number: null, trust_badges: ['phone_verified'] });
      await approvedRow(w, me, 'business_license', new Date(Date.now() + 200 * 86_400_000).toISOString().slice(0, 10));
      [page] = await publicAgency(w, f.slug);
      expect(page).toMatchObject({ license_number: 'TL-123' });
      expect(page.trust_badges).toContain('verified_agency');
      expect(page.status_badges).toContain('member_since');
    }));

  it('hides the page of a suspended owner and of an unknown slug', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      const f = form();
      await becomeAgency(w.tx, await w.asUser(me), f);
      await w.asService();
      await w.rows(`UPDATE profiles SET status = 'suspended' WHERE id = $1::uuid`, me);
      expect(await publicAgency(w, f.slug)).toHaveLength(0);
      expect(await publicAgency(w, 'no-such-agency')).toHaveLength(0);
    }));

  it('shows an individual with a live listing by first name and initial, and nobody else', () =>
    inWorld(async (w) => {
      const me = await w.lister();
      await w.rows(`UPDATE profiles SET full_name = 'Abebe Kebede Tadesse', account_type = 'individual' WHERE id = $1::uuid`, me);
      await w.asService();
      expect(await w.rows(`SELECT * FROM public.public_lister_page($1::uuid)`, me)).toHaveLength(0); // nothing live yet
      await w.listing(me, { status: 'active', photos: 3 });
      const [page] = await w.rows<Record<string, unknown>>(`SELECT * FROM public.public_lister_page($1::uuid)`, me);
      expect(page).toMatchObject({ display_name: 'Abebe K.', agency_slug: null });
      expect(Object.keys(page).sort()).toEqual(['agency_slug', 'avatar_key', 'display_name', 'member_since', 'profile_id', 'status_badges', 'trust_badges']);
      expect(JSON.stringify(page)).not.toContain('Tadesse');
      const staff = await w.profile('moderator');
      expect(await w.rows(`SELECT * FROM public.public_lister_page($1::uuid)`, staff)).toHaveLength(0);
    }));
});
