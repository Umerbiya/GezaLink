'use server';

import { getFlags, isFlagEnabled } from '@/lib/flags';
import { plansOpen } from '@/lib/account-links';

/**
 * Is the offers release (`v2_offers`) on for the caller? A Server Action so a CLIENT component on a cached page (the listing detail page,
 * whose ISR render must stay static: reading a flag there would make it per-request) can ask after it has loaded. It only decides what is
 * rendered; every offer action authorizes on its own.
 */
export async function offersEnabledAction(): Promise<boolean> {
  return isFlagEnabled('v2_offers');
}

/** Is the viewings release (`v2_viewings`, S5.3) on for the caller? The same reason as `offersEnabledAction`: a client component on a cached page asks. */
export async function viewingsEnabledAction(): Promise<boolean> {
  return isFlagEnabled('v2_viewings');
}

/**
 * Is the phone reveal release (`v2_phone_reveal`, S5.4) on for the caller? The listing page is cached, so the contact panel asks after it
 * has loaded. Off, the page carries no phone control at all (the number is in no listing read either way); the action still authorizes on
 * its own.
 */
export async function phoneRevealEnabledAction(): Promise<boolean> {
  return isFlagEnabled('v2_phone_reveal');
}

/**
 * Is the messaging release (`v2_messaging`, S5.6) on for the caller? It gates the inbox pages and the "Message" buttons. The listing page is
 * cached, so its client components ask after load; every chat action authorizes on its own.
 */
export async function messagingEnabledAction(): Promise<boolean> {
  return isFlagEnabled('v2_messaging');
}

/** Are plans on sale (`v2_billing` and `v2_subscriptions`) for the caller? The footer and the help pages are cached, so they ask after load. */
export async function plansEnabledAction(): Promise<boolean> {
  return plansOpen(await getFlags());
}
