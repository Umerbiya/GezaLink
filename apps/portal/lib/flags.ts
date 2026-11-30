import 'server-only';

import { cache } from 'react';
import { connection } from 'next/server';
import { getServerSession } from '@Gezalink/api/auth';
import { evaluateFlags, flagActorFor } from '@Gezalink/api/modules/admin';
import { withUser } from '@Gezalink/api/rpc-core';

/**
 * Every feature flag, evaluated for the person making this request: `{ v2_moderation: false, … }` (v2 S0.2).
 *
 * Reading flags makes the page **dynamic**. `connection()` is there on purpose: without it a guest page
 * that never touches a request-time API would be prerendered at build time and bake in whatever the flags
 * were then, and a toggle would not show until the next deploy. The cost is that a page using a flag renders
 * per request (the flag table itself is read at most once per 30 s per process). The shared marketplace
 * pages should not take that on unless the flag is the point of the page.
 *
 * Wrapped in `cache()` so any number of `<Flag>`s in one render share one session lookup.
 */
export const getFlags = cache(async (): Promise<Record<string, boolean>> => {
  await connection();

  const { data } = await getServerSession();
  const user = data.user;
  // A guest needs no identity and no transaction.
  if (!user) return evaluateFlags(null);

  return withUser({ id: user.id, email: user.email }, async (tx) => evaluateFlags(await flagActorFor(tx, user.id), tx));
});

/** One flag, for the caller. Prefer `getFlags()` when a page checks several. */
export async function isFlagEnabled(name: string): Promise<boolean> {
  return (await getFlags())[name] === true;
}
