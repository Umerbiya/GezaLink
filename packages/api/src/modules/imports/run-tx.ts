import type { Tx } from '../../core/tx';

/**
 * One short transaction as the caller's database role. The import's media steps take this instead of a `tx` because they talk to the
 * bucket (a 50 MB copy, a download to hash and decode), and Prisma's interactive transactions time out after five seconds by default: the
 * bucket work happens between two transactions, never inside one.
 */
export type RunTx = <T>(fn: (tx: Tx) => Promise<T>) => Promise<T>;
