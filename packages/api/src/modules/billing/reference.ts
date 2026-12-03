/**
 * `billing` — the order reference (S4.2, spec monetization §2).
 *
 * Six characters a buyer reads off a screen and types into a banking app's transfer reason, so the alphabet drops every
 * character that is easy to misread: no `0`/`O`, no `1`/`I`. Pure and side-effect free; `orders.ts` is the one caller,
 * and it retries the whole insert on a unique-violation (`23505`) rather than asking this file to check uniqueness,
 * because only the database can answer that without a race.
 */

import { randomInt } from 'node:crypto';

/** No `0`, `O`, `1` or `I` — the same alphabet the migration's CHECK constraint enforces. */
export const REFERENCE_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
export const REFERENCE_LENGTH = 6;
export const REFERENCE_PATTERN = /^[23456789ABCDEFGHJKLMNPQRSTUVWXYZ]{6}$/;

/** A fresh, random 6-character reference. Not checked against the database — the caller retries on collision. */
export function generateOrderReference(): string {
  let out = '';
  for (let i = 0; i < REFERENCE_LENGTH; i++) {
    out += REFERENCE_ALPHABET[randomInt(REFERENCE_ALPHABET.length)];
  }
  return out;
}

/** Postgres unique-violation. */
export const UNIQUE_VIOLATION = '23505';

/**
 * Was `e` a Postgres unique-violation? Prisma's driver-adapter path wraps the real error (see `rpc-error.ts`'s long
 * comment on the exact shape): the top-level `.code` is Prisma's own code (`'P2002'`/`'P2010'`), not Postgres's, so
 * this reads the original 5-char SQLSTATE out of `meta.driverAdapterError.cause.originalCode` when present and falls
 * back to matching the wrapped message text for the two shapes Prisma is known to produce.
 */
export function isUniqueViolation(e: unknown): boolean {
  if (typeof e !== 'object' || e === null) return false;
  const err = e as { code?: unknown; meta?: { driverAdapterError?: { cause?: { originalCode?: unknown } } }; message?: unknown };
  if (err.meta?.driverAdapterError?.cause?.originalCode === UNIQUE_VIOLATION) return true;
  if (err.code === UNIQUE_VIOLATION) return true;
  const message = typeof err.message === 'string' ? err.message : '';
  return message.includes(`Code: \`${UNIQUE_VIOLATION}\``) || message.includes('duplicate key value violates unique constraint');
}
