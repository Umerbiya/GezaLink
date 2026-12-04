'use server';

import { isFlagEnabled } from '@/lib/flags';

/**
 * Is the offers release (`v2_offers`) on for the caller? A Server Action so a CLIENT component on a cached page (the listing detail page,
 * whose ISR render must stay static: reading a flag there would make it per-request) can ask after it has loaded. It only decides what is
 * rendered; every offer action authorizes on its own.
 */
export async function offersEnabledAction(): Promise<boolean> {
  return isFlagEnabled('v2_offers');
}
