/**
 * `notifications` — shared plumbing for the SQL doors.
 */

import { DomainError } from '../../core/errors';
import type { Tx } from '../../core/tx';
import { extractPgMessage } from '../../rpc-error';

const BARE_CODE = /^[a-z][a-z0-9_]{1,63}$/;
let savepoints = 0;

/**
 * Runs a statement that may `RAISE` a bare code in a savepoint, so a refusal leaves the caller's transaction usable, and turns the code
 * into a `DomainError`. A driver failure (anything that is not a bare code) is rethrown as it is.
 */
export async function door<T>(tx: Tx, fn: () => Promise<T>): Promise<T> {
  const sp = `sp_notifications_${savepoints++}`;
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
