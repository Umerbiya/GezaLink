/**
 * Badge vocabulary shared by every web surface (decision D17, spec `roles-and-permissions.md` §5).
 *
 * Two families that are worded and drawn differently so that one is never taken for the other:
 *
 *   TRUST    earned by a moderator's approval of a document, never sold. Shield-and-check icon, the `trust` colour, and the only
 *            badges that may say "verified".
 *   STATUS   from a plan, a boost or activity. A neutral pill: no icon, no `trust` colour, never the word "verified".
 *
 * This file is pure data, so the names and the wording rules can be tested without rendering anything. The strings here are the
 * English defaults (the admin console is English-only and uses them as they are); the public marketplace passes translated
 * strings from `messages/*.json` into the components.
 */

export const TRUST_BADGES = ['verified_agency', 'verified_owner', 'phone_verified'] as const;
export type TrustBadgeName = (typeof TRUST_BADGES)[number];

export const STATUS_BADGES = ['pro_member', 'agency_member', 'responds_quickly', 'member_since'] as const;
export type StatusBadgeName = (typeof STATUS_BADGES)[number];

export const LISTING_BADGES = ['premium', 'featured', 'under_offer', 'price_reduced'] as const;
export type ListingBadgeName = (typeof LISTING_BADGES)[number];

export function isTrustBadge(value: unknown): value is TrustBadgeName {
  return (TRUST_BADGES as readonly unknown[]).includes(value);
}

export function isStatusBadge(value: unknown): value is StatusBadgeName {
  return (STATUS_BADGES as readonly unknown[]).includes(value);
}

/** A listing card never shows `phone_verified`: a badge every lister has carries no signal there. It belongs to the profile. */
export function cardTrustBadges(badges: readonly string[]): TrustBadgeName[] {
  return TRUST_BADGES.filter((b) => b !== 'phone_verified' && badges.includes(b));
}

/** Strongest first, unknown names dropped (a build older than the server never renders a badge it cannot name). */
export function orderedTrustBadges(badges: readonly string[]): TrustBadgeName[] {
  return TRUST_BADGES.filter((b) => badges.includes(b));
}

/**
 * The badge a verification kind earns once approved and not expired. The staff-only SQL reads of the moderation console return
 * the kinds that count (`trust_kinds`, same predicate as `_profile_trust_badges`), and this names them: it is the kind-to-badge
 * table, not a second derivation.
 */
export function trustBadgesFromKinds(kinds: readonly string[]): TrustBadgeName[] {
  const names = kinds.map((k) => (k === 'identity' ? 'verified_owner' : k === 'business_license' ? 'verified_agency' : k === 'phone' ? 'phone_verified' : null));
  return orderedTrustBadges(names.filter((n): n is TrustBadgeName => n !== null));
}

export interface BadgeWording {
  label: string;
  /** One sentence saying what the badge means and who checked it. */
  tooltip: string;
}

export const TRUST_WORDING_EN: Record<TrustBadgeName, BadgeWording> = {
  verified_owner: { label: 'Verified Owner', tooltip: 'ID checked by Gezalink' },
  verified_agency: { label: 'Verified Agency', tooltip: 'Business license checked by Gezalink' },
  phone_verified: { label: 'Phone verified', tooltip: 'Phone number confirmed with a one-time code' },
};

export const STATUS_WORDING_EN: Record<Exclude<StatusBadgeName, 'member_since'>, BadgeWording> = {
  pro_member: { label: 'Pro member', tooltip: 'Has an active Pro plan' },
  agency_member: { label: 'Agency member', tooltip: 'Has an active Agency plan' },
  responds_quickly: { label: 'Responds quickly', tooltip: 'Usually replies within a few hours' },
};

export function memberSinceEn(year: number): BadgeWording {
  return { label: `Member since ${year}`, tooltip: `Joined Gezalink in ${year}` };
}

/** The one word status wording must never contain, in either language (the Amharic is `የተረጋገጠ`, "confirmed / verified"). */
export const RESERVED_TRUST_WORDS = [/verif/i, /የተረጋገጠ/u, /ተረጋግጧል/u, /አረጋግጧል/u, /ማረጋገጫ/u] as const;

export function usesReservedTrustWord(text: string): boolean {
  return RESERVED_TRUST_WORDS.some((re) => re.test(text));
}
