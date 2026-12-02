// Badge vocabulary for the app (decision D17, spec roles-and-permissions §5). Pure data, so it is tested under Jest without
// rendering anything. The same names and rules as `packages/ui-web/src/badges/badge-meta.ts` on the web: the Expo app is not a
// workspace member and cannot import it, so this is a copy, held equal by `badge-meta.test.ts` reading the names from the
// generated API client types.
//
// Two families that are worded and drawn differently so one is never taken for the other:
//   TRUST   earned by a moderator's approval of a document, never sold. Shield-and-check icon, the `trust` colour, and the only
//           badges that may say "verified".
//   STATUS  from a plan, a boost or activity. A neutral pill: no icon, no `trust` colour, never the word "verified".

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

export function isListingBadge(value: unknown): value is ListingBadgeName {
  return (LISTING_BADGES as readonly unknown[]).includes(value);
}

/** A listing card never shows `phone_verified`: a badge every lister has carries no signal there. It belongs to the profile. */
export function cardTrustBadges(badges: readonly string[] | null | undefined): TrustBadgeName[] {
  return TRUST_BADGES.filter((b) => b !== 'phone_verified' && (badges ?? []).includes(b));
}

/** Strongest first; a name this build does not know is dropped (an older app never renders a badge it cannot name). */
export function orderedTrustBadges(badges: readonly string[] | null | undefined): TrustBadgeName[] {
  return TRUST_BADGES.filter((b) => (badges ?? []).includes(b));
}

/** Catalog keys (`messages.ts`) for a trust badge's name and what it means. */
export const trustLabelKey = (b: TrustBadgeName) => `badges.trust.${b}.label` as const;
export const trustTooltipKey = (b: TrustBadgeName) => `badges.trust.${b}.tooltip` as const;
export const statusLabelKey = (b: StatusBadgeName) => `badges.status.${b}.label` as const;
export const statusTooltipKey = (b: StatusBadgeName) => `badges.status.${b}.tooltip` as const;

/** The words a status badge must never contain, English and Amharic (`የተረጋገጠ` is "verified / confirmed"). */
export const RESERVED_TRUST_WORDS: readonly RegExp[] = [/verif/i, /የተረጋገጠ/u, /ተረጋግጧል/u, /አረጋግጧል/u, /ማረጋገጫ/u];

export function usesReservedTrustWord(text: string): boolean {
  return RESERVED_TRUST_WORDS.some((re) => re.test(text));
}
