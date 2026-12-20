/**
 * `imports` — binds the commit run to a signed-in Admin. Plain server module (not `'use server'`).
 *
 * `runImportCommit` wants one transaction per unit of work, so a refused file cannot roll back the listings already made. `runAsSessionActor`
 * wraps one whole callback and turns errors into results, which is the wrong shape for that; this opens a `withUser` transaction per
 * unit instead and lets a `DomainError` through untouched (the run tells a refusal from a crash by its class).
 */
import { getServerSession } from '../../auth';
import { loadSessionActor } from '../../core/actor';
import type { Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';
import { withUser } from '../../rpc-core';

export interface SessionRun {
  actor: Actor;
  run: <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;
}

type WithUser = <T>(identity: { id: string; email?: string | null }, fn: (tx: Tx) => Promise<T>) => Promise<T>;

/** `null` when nobody is signed in. `withUserFn` and `session` are parameters for the tests. */
export async function bindSessionRun(
  withUserFn: WithUser = withUser as unknown as WithUser,
  session: () => Promise<{ id: string; email?: string | null } | null> = async () => (await getServerSession()).data.user ?? null,
): Promise<SessionRun | null> {
  const user = await session();
  if (!user) return null;
  const identity = { id: user.id, email: user.email };
  const run = <T>(fn: (tx: Tx) => Promise<T>): Promise<T> => withUserFn(identity, fn);
  const actor = await run((tx) => loadSessionActor(tx));
  if (!actor) throw new Error('profile_not_found');
  return { actor, run };
}
