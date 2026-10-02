import { describe, expect, it } from 'vitest';
import { Prisma } from '@Gezalink/database';

import { extractPgMessage } from '../rpc-error';

/**
 * The offer RPCs authorize internally and signal refusal with
 * `RAISE EXCEPTION 'some_code'`. `rpcError()` in `public/offers.ts` uses that
 * bare code as a KEY into `OFFER_ERROR_MESSAGES`, so if extraction returns
 * anything else every RPC failure silently collapses to "Something went wrong."
 *
 * The wrapper strings below are not invented — they are the format built by the
 * installed `@prisma/client` runtime for a driver-adapter raw-query failure:
 *
 *   `Raw query failed. Code: \`${originalCode ?? 'N/A'}\`. Message: \`${originalMessage}\``
 */
const knownError = (message: string, meta?: Record<string, unknown>) =>
  new Prisma.PrismaClientKnownRequestError(message, {
    code: 'P2010',
    clientVersion: 'test',
    meta,
  });

describe('extractPgMessage', () => {
  it('unwraps the driver-adapter wrapper string', () => {
    expect(
      extractPgMessage(knownError('Raw query failed. Code: `P0001`. Message: `offer_not_found`')),
    ).toBe('offer_not_found');
  });

  it('prefers the original pg message from meta.driverAdapterError', () => {
    expect(
      extractPgMessage(
        knownError('Raw query failed. Code: `P0001`. Message: `something lossy`', {
          driverAdapterError: { cause: { originalCode: 'P0001', originalMessage: 'not_your_turn' } },
        }),
      ),
    ).toBe('not_your_turn');
  });

  it('falls back to the query-engine meta.message shape', () => {
    expect(extractPgMessage(knownError('whatever', { message: 'listing_not_active' }))).toBe(
      'listing_not_active',
    );
  });

  it('strips a SQLSTATE prefix', () => {
    expect(
      extractPgMessage(knownError('Raw query failed. Code: `P0001`. Message: `P0001: reserved_by_other`')),
    ).toBe('reserved_by_other');
  });

  it('handles a plain Error', () => {
    expect(extractPgMessage(new Error('connection reset'))).toBe('connection reset');
  });

  it('handles a non-Error throw', () => {
    expect(extractPgMessage('boom')).toBe('boom');
  });
});
