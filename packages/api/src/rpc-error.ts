/**
 * Unwrapping a Postgres error message from whatever Prisma wrapped it in.
 *
 * Split out of `./rpc.ts` so it can be unit-tested on its own: `rpc.ts` imports
 * the Prisma client and, through `./auth`, the whole Better Auth server, and this
 * repo's vitest config deliberately targets "the pure, dependency-light modules
 * in this package". Importing a leaf keeps the test a test.
 */

import { Prisma } from '@Gezalink/database';

/**
 * Pull the original Postgres message out of whatever Prisma wrapped it in, so
 * callers that switch on a `RAISE EXCEPTION 'some_code'` keep seeing
 * `some_code`.
 *
 * The exact wrapper was read out of the installed `@prisma/client` runtime
 * rather than assumed, because the shape is not what the docs suggest and
 * getting it wrong is invisible: `rpcError()` would look up the whole wrapper
 * string in `OFFER_ERROR_MESSAGES`, miss, and return "Something went wrong"
 * for every single RPC failure — the plan's §3.4 error-contract regression,
 * arriving a phase early.
 *
 * On the **driver-adapter** path this repo uses (`@prisma/adapter-pg`) Prisma
 * throws:
 *
 *   new PrismaClientKnownRequestError(
 *     'Raw query failed. Code: `P0001`. Message: `offer_not_found`',
 *     'P2010',
 *     { driverAdapterError: <the pg error> },
 *   )
 *
 * so the RAISE text is inside the *message*, backtick-quoted, and `meta` carries
 * the original error rather than a `message` field. Three sources are tried, most
 * authoritative first, because the engine path and future versions differ:
 *
 *   1. `meta.driverAdapterError.cause.originalMessage` — the pg error verbatim
 *   2. the `` Message: `…` `` capture from the wrapper string
 *   3. `meta.message` (the query-engine path), then the bare message
 */
export function extractPgMessage(error: unknown): string {
  const strip = (value: string): string => value.replace(/^[0-9A-Z]{5}:\s*/, '').trim();

  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    const meta = error.meta as
      | {
          message?: string;
          driverAdapterError?: { cause?: { originalMessage?: string; originalCode?: string } };
        }
      | undefined;

    const original = meta?.driverAdapterError?.cause?.originalMessage;
    if (typeof original === 'string' && original) return strip(original);

    // 'Raw query failed. Code: `P0001`. Message: `offer_not_found`'
    const wrapped = /Message: `([\s\S]*)`\s*$/.exec(error.message);
    if (wrapped?.[1]) return strip(wrapped[1]);

    if (typeof meta?.message === 'string' && meta.message) return strip(meta.message);
  }

  const raw = error instanceof Error ? error.message : String(error);
  const wrapped = /Message: `([\s\S]*)`\s*$/.exec(raw);
  if (wrapped?.[1]) return strip(wrapped[1]);
  return strip(raw.trim().split('\n').pop() ?? raw);
}
