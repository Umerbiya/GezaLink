/**
 * S3.4 / decision D17: the two badge families look different and are worded differently, and the words cannot drift.
 *
 *   - Trust badges: shield-and-check icon, the `trust` colour, and the only badges that may say "verified".
 *   - Status badges: a neutral pill, no icon, never the word "verified" (in English, or in Amharic: `የተረጋገጠ`).
 *
 * The wording check reads both message catalogs, so a translator who writes "ተረጋግጧል" under `badges.status.*` fails here.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import {
  STATUS_BADGES,
  STATUS_WORDING_EN,
  TRUST_BADGES,
  TRUST_WORDING_EN,
  StatusBadge,
  TrustBadge,
  cardTrustBadges,
  isStatusBadge,
  isTrustBadge,
  memberSinceEn,
  orderedTrustBadges,
  trustBadgesFromKinds,
  usesReservedTrustWord,
} from '@Gezalink/ui-web/badges';

const ROOT = resolve(__dirname, '../..');
type Tree = { [k: string]: string | Tree };
const catalog = (locale: string): Tree => JSON.parse(readFileSync(join(ROOT, 'messages', `${locale}.json`), 'utf8')).badges;

describe('the message catalogs', () => {
  for (const locale of ['en', 'am']) {
    const badges = catalog(locale) as { trust: Record<string, { label: string; tooltip: string }>; status: Record<string, { label: string; tooltip: string }> };

    it(`${locale}: has a label and a tooltip for every trust and status badge`, () => {
      expect(Object.keys(badges.trust).sort()).toEqual([...TRUST_BADGES].sort());
      expect(Object.keys(badges.status).sort()).toEqual([...STATUS_BADGES].sort());
      for (const group of [badges.trust, badges.status]) {
        for (const [name, v] of Object.entries(group)) {
          expect(v.label.trim(), `${name} label`).not.toBe('');
          expect(v.tooltip.trim(), `${name} tooltip`).not.toBe('');
        }
      }
    });

    it(`${locale}: no status badge says "verified" (the word belongs to the trust badges)`, () => {
      for (const [name, v] of Object.entries(badges.status)) {
        expect(usesReservedTrustWord(v.label), `badges.status.${name}.label: ${v.label}`).toBe(false);
        expect(usesReservedTrustWord(v.tooltip), `badges.status.${name}.tooltip: ${v.tooltip}`).toBe(false);
      }
    });

    it(`${locale}: every trust badge says what was checked and by whom`, () => {
      expect(badges.trust.verified_owner!.tooltip).toMatch(locale === 'en' ? /ID checked by Gezalink/ : /መታወቂያ/u);
      expect(badges.trust.verified_agency!.tooltip).toMatch(locale === 'en' ? /Business license checked by Gezalink/ : /ንግድ ፈቃ/u);
      // the two document badges carry the word; so does the phone one
      for (const v of Object.values(badges.trust)) expect(usesReservedTrustWord(v.label)).toBe(true);
    });
  }

  it('the English catalog matches the English defaults of the shared package', () => {
    const en = catalog('en') as { trust: Record<string, { label: string; tooltip: string }>; status: Record<string, { label: string; tooltip: string }> };
    for (const b of TRUST_BADGES) expect(en.trust[b]).toEqual(TRUST_WORDING_EN[b]);
    for (const [b, w] of Object.entries(STATUS_WORDING_EN)) expect(en.status[b]).toEqual(w);
    expect(en.status.member_since!.label).toBe('Member since {year}');
    expect(memberSinceEn(2026).label).toBe('Member since 2026');
  });

  it('the Amharic catalog is Amharic', () => {
    const am = catalog('am') as { trust: Record<string, { label: string }>; status: Record<string, { label: string }> };
    for (const v of [...Object.values(am.trust), ...Object.values(am.status)]) expect(v.label).toMatch(/[ሀ-፿]/u);
  });
});

describe('the words', () => {
  it.each(['Verified Owner', 'Phone verified', 'verification', 'የተረጋገጠ ባለቤት', 'ተረጋግጧል'])('flags %s as a trust word', (w) => {
    expect(usesReservedTrustWord(w)).toBe(true);
  });
  it.each(['Pro member', 'Responds quickly', 'Member since 2026', 'የፕሮ አባል', 'በፍጥነት ይመልሳል'])('lets %s through', (w) => {
    expect(usesReservedTrustWord(w)).toBe(false);
  });
});

describe('what a card and a profile show', () => {
  it('never puts the phone badge on a card', () => {
    expect(cardTrustBadges(['phone_verified', 'verified_owner'])).toEqual(['verified_owner']);
    expect(cardTrustBadges(['phone_verified'])).toEqual([]);
    expect(cardTrustBadges([])).toEqual([]);
  });
  it('orders strongest first, drops what it cannot name, and keeps the phone badge on a profile', () => {
    expect(orderedTrustBadges(['phone_verified', 'verified_agency', 'verified_owner', 'something_new'])).toEqual(['verified_agency', 'verified_owner', 'phone_verified']);
  });
  it('names badges from verification kinds', () => {
    expect(trustBadgesFromKinds(['phone', 'identity'])).toEqual(['verified_owner', 'phone_verified']);
    expect(trustBadgesFromKinds(['business_license', 'identity', 'phone'])).toEqual(['verified_agency', 'verified_owner', 'phone_verified']);
    expect(trustBadgesFromKinds(['other'])).toEqual([]);
  });
  it('tells the two families apart', () => {
    for (const b of TRUST_BADGES) { expect(isTrustBadge(b)).toBe(true); expect(isStatusBadge(b)).toBe(false); }
    for (const b of STATUS_BADGES) { expect(isStatusBadge(b)).toBe(true); expect(isTrustBadge(b)).toBe(false); }
  });
});

describe('the components', () => {
  const trust = renderToStaticMarkup(createElement(TrustBadge, { badge: 'verified_owner', label: 'Verified Owner', tooltip: 'ID checked by Gezalink' }));
  const status = renderToStaticMarkup(createElement(StatusBadge, { badge: 'pro_member', label: 'Pro member', tooltip: 'Has an active Pro plan' }));

  it('draw a trust badge with the shield and the trust colour, and say what it means', () => {
    expect(trust).toContain('data-badge-family="trust"');
    expect(trust).toContain('data-badge="verified_owner"');
    expect(trust).toContain('<svg');
    expect(trust).toContain('bg-trust-bg');
    expect(trust).toContain('text-trust-text');
    expect(trust).toContain('title="ID checked by Gezalink"');
    expect(trust).toContain('aria-label="Verified Owner. ID checked by Gezalink"');
  });

  it('draw a status badge as a neutral pill: no icon, no trust colour, nothing that reads as a check', () => {
    expect(status).toContain('data-badge-family="status"');
    expect(status).not.toContain('<svg');
    expect(status).not.toMatch(/trust/);
    expect(status).toContain('bg-muted');
    expect(status).toContain('title="Has an active Pro plan"');
  });

  it('keep the two visually distinct in every size', () => {
    for (const size of ['sm', 'md'] as const) {
      const t = renderToStaticMarkup(createElement(TrustBadge, { badge: 'verified_agency', label: 'Verified Agency', tooltip: 'x', size }));
      const s = renderToStaticMarkup(createElement(StatusBadge, { badge: 'agency_member', label: 'Agency member', tooltip: 'y', size }));
      expect(t).toContain('<svg');
      expect(s).not.toContain('<svg');
      expect(t).not.toBe(s);
    }
  });

  it('can be icon-only on a crowded card, keeping the name for screen readers', () => {
    const out = renderToStaticMarkup(createElement(TrustBadge, { badge: 'verified_owner', label: 'Verified Owner', tooltip: 'ID checked by Gezalink', iconOnly: true }));
    expect(out).toContain('<svg');
    expect(out).not.toContain('>Verified Owner<');
    expect(out).toContain('aria-label="Verified Owner. ID checked by Gezalink"');
  });
});
