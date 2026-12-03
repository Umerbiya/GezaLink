/**
 * Job `notification.send` (S3.3), against a mocked Prisma client and push sender: the language is the recipient's
 * (`notification_prefs.locale`, English when unset or unknown), the in-app row and its audit row are written in one transaction,
 * push goes to the listings category, and a bad payload throws (so the drain retries it) while a gone recipient is a finished job.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const db = vi.hoisted(() => ({
  findProfile: vi.fn(),
  createInApp: vi.fn((arg: unknown) => ({ op: 'inApp', arg })),
  createLog: vi.fn((arg: unknown) => ({ op: 'log', arg })),
  transaction: vi.fn(async (ops: unknown[]) => ops),
  push: vi.fn(async () => undefined),
}));

vi.mock('@Gezalink/database', () => ({
  prisma: {
    profile: { findUnique: db.findProfile },
    inAppNotification: { create: db.createInApp },
    notificationLog: { create: db.createLog },
    $transaction: db.transaction,
  },
}));
vi.mock('@Gezalink/api/push', () => ({ sendExpoPush: db.push }));

import { JOB_HANDLERS } from '../jobs/handlers.ts';
import { sendNotificationJob } from '../jobs/send-notification.ts';

const LISTING = '8f6c2f5e-5d0d-4d58-9a61-0a4c8d5b7c11';
const OWNER = '1b0d0f77-0a53-41f4-b1c6-6b5b2c4d9e10';
const payload = (key: string, vars: Record<string, unknown>) => ({ key, recipient_id: OWNER, listing_id: LISTING, vars });

describe('sendNotificationJob', () => {
  beforeEach(() => {
    for (const m of [db.findProfile, db.createInApp, db.createLog, db.transaction, db.push]) m.mockClear();
    db.findProfile.mockResolvedValue({ id: OWNER, deleted_at: null, notification_prefs: null });
  });

  it('is registered for the kind the SQL door queues', () => {
    expect(JOB_HANDLERS['notification.send']).toBe(sendNotificationJob);
  });

  it('writes the in-app row and the audit row in one transaction, in English by default, then pushes', async () => {
    await sendNotificationJob(payload('listing.approved', { listing_title: '2-bed apartment, Bole' }));
    expect(db.transaction).toHaveBeenCalledTimes(1);
    expect(db.createInApp).toHaveBeenCalledWith({
      data: expect.objectContaining({
        recipient_id: OWNER,
        template_id: 'listing.approved',
        title: 'Your listing is live',
        deep_link: `/listing/${LISTING}`,
        payload: expect.objectContaining({ key: 'listing.approved', locale: 'en', listing_id: LISTING }),
      }),
    });
    expect(db.createInApp.mock.calls[0]![0]).toMatchObject({ data: { body: expect.stringContaining('2-bed apartment, Bole') } });
    expect(db.createLog).toHaveBeenCalledWith({
      data: expect.objectContaining({ channel: 'in_app', status: 'sent', recipient: OWNER, template: 'listing.approved', entity_type: 'listing', entity_id: LISTING }),
    });
    expect(db.push).toHaveBeenCalledWith(
      [OWNER],
      expect.objectContaining({ title: 'Your listing is live', data: expect.objectContaining({ deepLink: `/listing/${LISTING}` }) }),
      { category: 'listings' },
    );
  });

  it('renders in the recipient\'s language when they chose one, and falls back to English for anything else', async () => {
    db.findProfile.mockResolvedValue({ id: OWNER, deleted_at: null, notification_prefs: { locale: 'am', push_enabled: true } });
    await sendNotificationJob(payload('listing.removed', { listing_title: 'Bole', reason: 'Fake' }));
    expect(db.createInApp.mock.calls[0]![0]).toMatchObject({ data: { title: 'ዝርዝርዎ ተወግዷል', payload: { locale: 'am' } } });
    for (const locale of ['fr', 5, null, undefined, '']) {
      db.createInApp.mockClear();
      db.findProfile.mockResolvedValue({ id: OWNER, deleted_at: null, notification_prefs: { locale } });
      await sendNotificationJob(payload('listing.removed', { listing_title: 'Bole', reason: 'Fake' }));
      expect(db.createInApp.mock.calls[0]![0]).toMatchObject({ data: { title: 'Your listing was removed' } });
    }
  });

  it('carries the rejection reason and the note into the copy', async () => {
    await sendNotificationJob(payload('listing.rejected', { reason_code: 'poor_photos', note: 'The cover photo is dark', listing_title: 'Bole' }));
    expect(db.createInApp.mock.calls[0]![0]).toMatchObject({
      data: {
        deep_link: `/owner/${LISTING}`,
        body: 'Your listing Bole was not approved because the photos do not meet our quality standards. Moderator note: The cover photo is dark. Edit the listing and submit it again.',
      },
    });
  });

  it('finishes quietly when the recipient is gone or deleted: nobody to tell', async () => {
    db.findProfile.mockResolvedValue(null);
    await sendNotificationJob(payload('listing.approved', { listing_title: 'x' }));
    db.findProfile.mockResolvedValue({ id: OWNER, deleted_at: new Date(), notification_prefs: null });
    await sendNotificationJob(payload('listing.approved', { listing_title: 'x' }));
    expect(db.transaction).not.toHaveBeenCalled();
    expect(db.push).not.toHaveBeenCalled();
  });

  it('throws on a payload it cannot use, so the drain retries and parks it', async () => {
    await expect(sendNotificationJob({ key: 'listing.approved', listing_id: LISTING, vars: {} })).rejects.toThrow(/no recipient_id/);
    await expect(sendNotificationJob({ recipient_id: OWNER, listing_id: LISTING })).rejects.toThrow(/no key/);
    await expect(sendNotificationJob({ key: 'listing.approved', recipient_id: OWNER })).rejects.toThrow(/no listing_id/);
    await expect(sendNotificationJob(payload('listing.approved', {}))).rejects.toThrow(); // no title
    await expect(sendNotificationJob(payload('listing.rejected', { listing_title: 'x', reason_code: 'nope' }))).rejects.toThrow();
    await expect(sendNotificationJob(payload('listing.expired', { listing_title: 'x' }))).rejects.toThrow(/no template/);
    expect(db.transaction).not.toHaveBeenCalled();
    expect(db.push).not.toHaveBeenCalled();
  });

  it('does not push when the database write fails, and lets the error through for the retry', async () => {
    db.transaction.mockRejectedValueOnce(new Error('connection reset'));
    await expect(sendNotificationJob(payload('listing.approved', { listing_title: 'x' }))).rejects.toThrow('connection reset');
    expect(db.push).not.toHaveBeenCalled();
  });

  it('tells a buyer about their order (S4.4): an order notice opens the order, is logged as an order, and says its reference', async () => {
    const ORDER = '3a9c5d1e-7b2f-4e6a-8c10-2d4f6a8b0c12';
    await sendNotificationJob({ key: 'order.confirmed', recipient_id: OWNER, entity_id: ORDER, vars: { reference: 'K7M4QX', reason_code: null } });
    expect(db.createInApp).toHaveBeenCalledWith({
      data: expect.objectContaining({
        template_id: 'order.confirmed',
        title: 'Payment confirmed',
        deep_link: `/orders/${ORDER}`,
        payload: expect.objectContaining({ entity_type: 'order', entity_id: ORDER }),
      }),
    });
    expect(db.createInApp.mock.calls.at(-1)![0]).toMatchObject({ data: { body: expect.stringContaining('K7M4QX') } });
    expect(db.createLog).toHaveBeenCalledWith({ data: expect.objectContaining({ template: 'order.confirmed', entity_type: 'order', entity_id: ORDER }) });
  });

  it('tells a lister their listing ends soon (S4.4), in the lister\'s language', async () => {
    db.findProfile.mockResolvedValue({ id: OWNER, deleted_at: null, notification_prefs: { locale: 'am' } });
    await sendNotificationJob({ key: 'listing.slot_expiring', recipient_id: OWNER, entity_id: LISTING, vars: { listing_title: 'Bole', days: 7 } });
    const arg = db.createInApp.mock.calls.at(-1)![0] as { data: { title: string; deep_link: string } };
    expect(arg.data.title).toBe('ዝርዝርዎ ሊያበቃ ነው');
    expect(arg.data.deep_link).toBe(`/owner/${LISTING}`);
  });
});
