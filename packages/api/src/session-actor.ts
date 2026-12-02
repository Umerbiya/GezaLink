// Plain server module (NOT 'use server'): it runs a callback with a caller identity and must never be a Server Action itself.
//
// How a portal Server Action calls a module service (S3.3). The Fastify routes of `apps/api` resolve the caller from a bearer
// token or a Better Auth cookie; a portal action resolves it from `next/headers` through `getServerSession()`. Everything
// after that is the same: one `withUser` transaction (`SET LOCAL ROLE authenticated` + the claims, so row security and
// `auth.uid()` are the caller's), the actor read through `current_actor()`, then the service, which asks the matrix.
import { getServerSession } from './auth';
import { loadSessionActor } from './core/actor';
import type { Actor } from './core/permissions';
import { domainFailure } from './core/errors';
import type { Tx } from './core/tx';
import { appError, type ServerActionResult } from './errors';
import { withUser } from './rpc-core';

export async function runAsSessionActor<T>(
  context: string,
  fn: (tx: Tx, actor: Actor) => Promise<T>,
): Promise<ServerActionResult<T>> {
  const {
    data: { user },
  } = await getServerSession();
  if (!user) return { data: null, error: appError('UNAUTHENTICATED', 'You are not signed in.') };
  try {
    const data = await withUser({ id: user.id, email: user.email }, async (tx) => {
      const actor = await loadSessionActor(tx);
      if (!actor) throw new Error('profile_not_found');
      return fn(tx, actor);
    });
    return { data, error: null };
  } catch (e) {
    return domainFailure(e, context);
  }
}
