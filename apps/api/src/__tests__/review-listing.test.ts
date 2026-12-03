/**
 * Job `listing.review` (S4.4): the checks of a listing whose posting fee was just confirmed, run as the lister. Against a mocked
 * `withUser` and `onOrderConfirmed` (the real door is covered against a database in `packages/api`'s `posting-fee-flow.db.test.ts`):
 * the transaction is the OWNER's, the trigger is passed through, a listing that is gone is a finished job, and anything else throws
 * so the drain retries it.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  withUser: vi.fn(async (_identity: unknown, fn: (tx: unknown) => Promise<unknown>) => fn({ tx: true })),
  onOrderConfirmed: vi.fn(async () => ({ status: 'pending_review' })),
}));

vi.mock('@Gezalink/api/rpc-core', () => ({ withUser: m.withUser }));
vi.mock('@Gezalink/api/modules/listings', () => ({ onOrderConfirmed: m.onOrderConfirmed }));

import { DomainError } from '@Gezalink/api/core';

import { JOB_HANDLERS } from '../jobs/handlers.ts';
import { reviewListingJob } from '../jobs/review-listing.ts';

const LISTING = '8f6c2f5e-5d0d-4d58-9a61-0a4c8d5b7c11';
const OWNER = '1b0d0f77-0a53-41f4-b1c6-6b5b2c4d9e10';
const payload = (over: Record<string, unknown> = {}) => ({ listing_id: LISTING, owner_id: OWNER, order_id: 'o1', trigger: 'submit', ...over });

describe('reviewListingJob', () => {
  beforeEach(() => {
    m.withUser.mockClear();
    m.onOrderConfirmed.mockClear();
    m.onOrderConfirmed.mockResolvedValue({ status: 'pending_review' });
  });

  it('is registered for the kind the SQL confirmation queues', () => {
    expect(JOB_HANDLERS['listing.review']).toBe(reviewListingJob);
  });

  it("runs the door in the owner's transaction (so row security and auth.uid() are the lister's), with the trigger", async () => {
    await reviewListingJob(payload({ trigger: 'renew' }));
    expect(m.withUser).toHaveBeenCalledWith({ id: OWNER }, expect.any(Function));
    expect(m.onOrderConfirmed).toHaveBeenCalledWith({ tx: true }, { id: LISTING, trigger: 'renew' });
  });

  it.each([undefined, 'bogus', 42, null])('treats a trigger of %j as a first submit', async (trigger) => {
    await reviewListingJob(payload({ trigger }));
    expect(m.onOrderConfirmed).toHaveBeenCalledWith(expect.anything(), { id: LISTING, trigger: 'submit' });
  });

  it('is finished, not failed, when the listing or its owner is gone', async () => {
    m.onOrderConfirmed.mockRejectedValueOnce(new DomainError('not_found'));
    await expect(reviewListingJob(payload())).resolves.toBeUndefined();
  });

  it('throws anything else, so the drain retries it and parks it with the error after the last attempt', async () => {
    m.onOrderConfirmed.mockRejectedValueOnce(new DomainError('invalid_status'));
    await expect(reviewListingJob(payload())).rejects.toMatchObject({ code: 'invalid_status' });
    m.onOrderConfirmed.mockRejectedValueOnce(new Error('connection reset'));
    await expect(reviewListingJob(payload())).rejects.toThrow('connection reset');
  });

  it.each(['listing_id', 'owner_id'])('throws on a payload with no %s (a job written wrong never silently succeeds)', async (field) => {
    await expect(reviewListingJob(payload({ [field]: undefined }))).rejects.toThrow(field);
    expect(m.withUser).not.toHaveBeenCalled();
  });
});
