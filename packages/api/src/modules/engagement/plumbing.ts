/**
 * `engagement` — shared plumbing for the SQL doors (S5.1 conversations, S5.2 offers).
 */

import { randomUUID } from 'node:crypto';

import { DomainError } from '../../core/errors';
import type { Tx } from '../../core/tx';
import { slidingWindowAllow } from '../../redis';
import { extractPgMessage } from '../../rpc-error';
import { deleteStorageObjects, presignStorageGet, presignStoragePut, storageObjectSize } from '../../storage';

const BARE_CODE = /^[a-z][a-z0-9_]{1,63}$/;
let savepoints = 0;

/**
 * Runs a statement that may `RAISE` a bare code in a savepoint, so a refusal leaves the caller's transaction usable, and turns the code
 * into a `DomainError`. A driver failure (anything that is not a bare code) is rethrown as it is.
 */
export async function door<T>(tx: Tx, fn: () => Promise<T>): Promise<T> {
  const sp = `sp_engagement_${savepoints++}`;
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

// ---------------------------------------------------------------------------------------------
// Dependencies
// ---------------------------------------------------------------------------------------------

export interface ConversationDeps {
  /** One sliding-window check; `false` when the limit is spent. Redis absent or down is `true` (rate limits fail open, `redis.ts`). */
  allow(key: string, limit: number, windowMs: number): Promise<boolean>;
  /** One HEAD, fail-closed: the object's size, or `null` when it is absent or cannot be read (a caller reads that as "not uploaded", R2.3). */
  objectSize(key: string): Promise<number | null>;
  presignPut(key: string, contentType: string, ttlSeconds: number): Promise<string>;
  /** `null` when the object cannot be signed (no private bucket configured). */
  presignGet(key: string, ttlSeconds: number): Promise<string | null>;
  deleteObjects(keys: string[]): Promise<void>;
  uuid(): string;
}

export const defaultConversationDeps: ConversationDeps = {
  allow: slidingWindowAllow,
  objectSize: (key) => storageObjectSize(key),
  presignPut: (key, contentType, ttl) => presignStoragePut(key, contentType, ttl),
  presignGet: (key, ttl) => presignStorageGet(key, ttl),
  deleteObjects: (keys) => deleteStorageObjects(keys),
  uuid: () => randomUUID(),
};
