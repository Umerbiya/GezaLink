/**
 * Job `notification.send` (S3.3, S5.5), against a mocked `notifications.send`: the job is the thin edge between the outbox and the sender. It
 * reads the payload (the `entity_id`, or the S3.3 `listing_id`), refuses what it cannot use so the drain retries and parks it, and passes the
 * job's own id as the idempotency key. Rendering, preferences, delivery and idempotence are `notifications.send`'s, and are tested against a
 * real database in `packages/api/src/modules/notifications/__tests__/notifications.db.test.ts`.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ send: vi.fn(async () => ({ channels: {} })) }));

vi.mock('@Gezalink/database', () => ({ prisma: {} }));
vi.mock('@Gezalink/api/notify-core', () => ({ sendNotification: h.send }));

import { JOB_HANDLERS } from '../jobs/handlers.ts';
import { sendNotificationJob } from '../jobs/send-notification.ts';

const LISTING = '8f6c2f5e-5d0d-4d58-9a61-0a4c8d5b7c11';
const OWNER = '1b0d0f77-0a53-41f4-b1c6-6b5b2c4d9e10';

describe('sendNotificationJob', () => {
  beforeEach(() => h.send.mockClear());

  it('is registered for the kind the SQL doors queue', () => {
    expect(JOB_HANDLERS['notification.send']).toBe(sendNotificationJob);
  });

  it('hands the key, the recipient, the variables and the entity to notifications.send, with the job id as its idempotency key', async () => {
    await sendNotificationJob({ key: 'listing.approved', recipient_id: OWNER, entity_id: LISTING, vars: { listing_title: 'Bole' } }, { jobId: '42' });
    expect(h.send).toHaveBeenCalledWith('listing.approved', OWNER, { listing_title: 'Bole' }, { entityId: LISTING, dedupeKey: 'job:42' });
  });

  it('still reads the S3.3 spelling of the entity (listing_id) from jobs already in the queue', async () => {
    await sendNotificationJob({ key: 'listing.approved', recipient_id: OWNER, listing_id: LISTING, vars: { listing_title: 'Bole' } }, { jobId: '7' });
    expect(h.send).toHaveBeenCalledWith('listing.approved', OWNER, { listing_title: 'Bole' }, expect.objectContaining({ entityId: LISTING }));
  });

  it('accepts a notice with no entity (a plan has none of its own to link) and a call with no job id', async () => {
    await sendNotificationJob({ key: 'subscription.cancelled', recipient_id: OWNER, vars: {} });
    expect(h.send).toHaveBeenCalledWith('subscription.cancelled', OWNER, {}, { entityId: '', dedupeKey: undefined });
  });

  it('R3.1: an account.deleted job carries the address and language from before the scrub, and is sent by email only', async () => {
    await sendNotificationJob({ key: 'account.deleted', recipient_id: OWNER, entity_id: OWNER, email_to: 'leaver@example.com', locale: 'am', vars: {} }, { jobId: '9' });
    expect(h.send).toHaveBeenCalledWith('account.deleted', OWNER, {}, {
      entityId: OWNER, dedupeKey: 'job:9', farewell: { email: 'leaver@example.com', locale: 'am' }, channels: ['email'],
    });
    // an unknown language falls back to English; the address is what matters
    await sendNotificationJob({ key: 'account.deleted', recipient_id: OWNER, entity_id: OWNER, email_to: 'leaver@example.com', locale: 'fr', vars: {} }, { jobId: '10' });
    expect(h.send).toHaveBeenLastCalledWith('account.deleted', OWNER, {}, expect.objectContaining({ farewell: { email: 'leaver@example.com', locale: 'en' } }));
  });

  it('throws on a payload it cannot use, so the drain retries and parks it', async () => {
    await expect(sendNotificationJob({ key: 'listing.approved', listing_id: LISTING, vars: {} })).rejects.toThrow(/no recipient_id/);
    await expect(sendNotificationJob({ recipient_id: OWNER, listing_id: LISTING })).rejects.toThrow(/no key/);
    // a key this build does not know is a job written by a newer build: it waits, it is not dropped
    await expect(sendNotificationJob({ key: 'listing.expired', recipient_id: OWNER, listing_id: LISTING, vars: {} })).rejects.toThrow(/no template/);
    expect(h.send).not.toHaveBeenCalled();
  });

  it('lets a failed delivery through, so the retry is the drain\'s', async () => {
    h.send.mockRejectedValueOnce(new Error('notifications.send order.confirmed: email: smtp down'));
    await expect(sendNotificationJob({ key: 'order.confirmed', recipient_id: OWNER, entity_id: LISTING, vars: { reference: 'K7M4QX' } }, { jobId: '1' })).rejects.toThrow(/smtp down/);
  });
});
