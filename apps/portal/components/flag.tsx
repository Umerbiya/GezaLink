import type { ReactNode } from 'react';
import type { FlagKey } from '@Gezalink/core-sdk';

import { getFlags } from '@/lib/flags';

/**
 * Server component: renders `children` when the flag is on for the caller, otherwise `fallback` (nothing by
 * default). The name is typed against the seeded flag list, so a typo is a compile error rather than a flag
 * that is quietly always off.
 *
 *     <Flag name="v2_listing_wizard" fallback={<LegacyListingForm />}>
 *       <ListingWizard />
 *     </Flag>
 *
 * This only decides what is *rendered*. It is not authorization: a Server Action behind a flagged screen still
 * has to `assertCan`. Using it makes the page dynamic (see `getFlags`).
 */
export async function Flag({
  name,
  children,
  fallback = null,
}: {
  name: FlagKey;
  children: ReactNode;
  fallback?: ReactNode;
}): Promise<ReactNode> {
  const flags = await getFlags();
  return flags[name] === true ? children : fallback;
}
