/**
 * S3.4 / decision D17 on the phone: the two badge families are worded differently and the words cannot drift from the catalog or
 * from the API. Pure data under Jest; the components are drawn with React Native and are covered by the type-check and the screens.
 */
import { describe, expect, it } from '@jest/globals';

import { messages } from '@/i18n/messages';
import { darkColors, lightColors } from '@/theme/tokens';
import {
  LISTING_BADGES,
  STATUS_BADGES,
  TRUST_BADGES,
  cardTrustBadges,
  isListingBadge,
  isStatusBadge,
  isTrustBadge,
  orderedTrustBadges,
  statusLabelKey,
  statusTooltipKey,
  trustLabelKey,
  trustTooltipKey,
  usesReservedTrustWord,
} from './badge-meta';

describe('the catalog', () => {
  for (const locale of ['en', 'am'] as const) {
    const m = messages[locale] as Record<string, string>;

    it(`${locale}: has a label and a tooltip for every trust and status badge`, () => {
      for (const b of TRUST_BADGES) {
        expect(m[trustLabelKey(b)]?.trim()).toBeTruthy();
        expect(m[trustTooltipKey(b)]?.trim()).toBeTruthy();
      }
      for (const b of STATUS_BADGES) {
        expect(m[statusLabelKey(b)]?.trim()).toBeTruthy();
        expect(m[statusTooltipKey(b)]?.trim()).toBeTruthy();
      }
    });

    it(`${locale}: no status badge says "verified" (the word belongs to the trust badges)`, () => {
      for (const b of STATUS_BADGES) {
        expect(usesReservedTrustWord(m[statusLabelKey(b)]!)).toBe(false);
        expect(usesReservedTrustWord(m[statusTooltipKey(b)]!)).toBe(false);
      }
    });

    it(`${locale}: the trust badges do say what was checked`, () => {
      for (const b of TRUST_BADGES) expect(usesReservedTrustWord(m[trustLabelKey(b)]!)).toBe(true);
    });
  }

  it('says exactly what the spec says in English', () => {
    expect(messages.en['badges.trust.verified_owner.tooltip']).toBe('ID checked by Gezalink');
    expect(messages.en['badges.trust.verified_agency.tooltip']).toBe('Business license checked by Gezalink');
    expect(messages.en['badges.trust.verified_owner.label']).toBe('Verified Owner');
    expect(messages.en['badges.trust.verified_agency.label']).toBe('Verified Agency');
  });

  it('has Amharic in Ethiopic script', () => {
    for (const b of [...TRUST_BADGES.map(trustLabelKey), ...STATUS_BADGES.map(statusLabelKey)]) expect(messages.am[b]).toMatch(/[ሀ-፿]/u);
  });
});

describe('what a card and a profile show', () => {
  it('never puts the phone badge on a card', () => {
    expect(cardTrustBadges(['phone_verified', 'verified_owner'])).toEqual(['verified_owner']);
    expect(cardTrustBadges(['phone_verified'])).toEqual([]);
    expect(cardTrustBadges(null)).toEqual([]);
    expect(cardTrustBadges(undefined)).toEqual([]);
  });

  it('orders strongest first and drops a name this build does not know', () => {
    expect(orderedTrustBadges(['phone_verified', 'verified_agency', 'verified_owner', 'something_new'])).toEqual(['verified_agency', 'verified_owner', 'phone_verified']);
    expect(orderedTrustBadges(null)).toEqual([]);
  });

  it('tells the three families apart', () => {
    for (const b of TRUST_BADGES) { expect(isTrustBadge(b)).toBe(true); expect(isStatusBadge(b)).toBe(false); expect(isListingBadge(b)).toBe(false); }
    for (const b of STATUS_BADGES) { expect(isStatusBadge(b)).toBe(true); expect(isTrustBadge(b)).toBe(false); }
    for (const b of LISTING_BADGES) { expect(isListingBadge(b)).toBe(true); expect(isTrustBadge(b)).toBe(false); }
  });
});

describe('the colours', () => {
  it('give the trust family its own colours in both themes, apart from the brand green and the gold', () => {
    for (const theme of [lightColors, darkColors]) {
      expect(theme.trust.DEFAULT).toMatch(/^#[0-9A-F]{6}$/i);
      expect(theme.trust.bg).toMatch(/^#[0-9A-F]{6}$/i);
      expect(theme.trust.text).toMatch(/^#[0-9A-F]{6}$/i);
      for (const other of [theme.brand.primary, theme.gold, theme.success]) expect(theme.trust.DEFAULT.toLowerCase()).not.toBe(other.toLowerCase());
    }
  });
});
