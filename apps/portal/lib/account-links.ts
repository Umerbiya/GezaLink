/**
 * The account pages, and the feature flags each one needs: the same conditions its page calls `notFound()` on. The sidebar and the
 * Overview cards filter through this, so neither can link to a page that answers 404 (dec-23 ACC-01, ACC-03). A new link does not
 * type-check until it has an entry here.
 */
export const ACCOUNT_LINK_FLAGS = {
  '/account': [],
  '/inbox': ['v2_messaging'],
  '/dashboard': [],
  '/dashboard/analytics': [],
  '/dashboard/plan': ['v2_billing', 'v2_subscriptions'],
  '/dashboard/orders': ['billing_records'],
  '/dashboard/invoices': ['billing_records'],
  '/offers': ['v2_offers'],
  '/offers/received': ['v2_offers'],
  '/viewings': ['v2_viewings'],
  '/viewings/received': ['v2_viewings'],
  '/notifications': [],
  '/account/notifications': [],
  '/favorites': [],
  '/saved-searches': [],
  '/account/profile': [],
  '/account/verification': ['v2_verification'],
} as const satisfies Record<string, readonly string[]>;

export type AccountHref = keyof typeof ACCOUNT_LINK_FLAGS;

export function visibleAccountLinks<T extends { href: AccountHref }>(links: readonly T[], flags: Record<string, boolean>): T[] {
  return links.filter((link) => ACCOUNT_LINK_FLAGS[link.href].every((flag) => flags[flag] === true));
}

/**
 * Orders and Invoices are records of money, so they stay open to a member who already has an order when billing is off (dec-23 4.1).
 * `billing_records` is not a release flag: it is worked out here, per member, and listed like one.
 */
export function withBillingRecords(flags: Record<string, boolean>, hasOrders: boolean): Record<string, boolean> {
  return { ...flags, billing_records: flags.v2_billing === true || hasOrders };
}

/** Are plans on sale? The same flags as the My plan page, which `/pricing` also asks. */
export function plansOpen(flags: Record<string, boolean>): boolean {
  return visibleAccountLinks([{ href: '/dashboard/plan' }], flags).length === 1;
}
