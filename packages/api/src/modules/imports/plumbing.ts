/**
 * `imports` — shared plumbing for the SQL doors.
 */

import { DomainError } from '../../core/errors';
import type { Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';
import { extractPgMessage } from '../../rpc-error';
import { isEnabled } from '../admin/flags';

const BARE_CODE = /^[a-z][a-z0-9_]{1,63}$/;
let savepoints = 0;

/**
 * Runs a door in a savepoint, so a refusal leaves the caller's transaction usable, and turns the bare code it raised into a `DomainError`. A
 * driver failure (anything that is not a bare code) is rethrown as it is.
 */
export async function door<T>(tx: Tx, fn: () => Promise<T>): Promise<T> {
  const sp = `sp_imports_${savepoints++}`;
  await tx.$executeRawUnsafe(`SAVEPOINT ${sp}`);
  try {
    const out = await fn();
    await tx.$executeRawUnsafe(`RELEASE SAVEPOINT ${sp}`);
    return out;
  } catch (e) {
    await tx.$executeRawUnsafe(`ROLLBACK TO SAVEPOINT ${sp}`);
    await tx.$executeRawUnsafe(`RELEASE SAVEPOINT ${sp}`);
    if (e instanceof DomainError) throw e;
    const code = extractPgMessage(e);
    if (BARE_CODE.test(code)) throw new DomainError(code);
    throw e;
  }
}

/**
 * Throws `DomainError('feature_disabled')` unless `v2_imports` is on for `actor`. An absent or malformed flag row is OFF (the evaluator fails
 * closed). A flag check never replaces `assertCan`: callers authorize first, then ask here.
 */
export async function assertImportsOpen(tx: Tx, actor: Pick<Actor, 'id' | 'role'>): Promise<void> {
  // permissions: n/a — a release flag, not an authorization; every caller has already run `assertCan`.
  if (!(await isEnabled('v2_imports', actor, tx))) throw new DomainError('feature_disabled');
}
