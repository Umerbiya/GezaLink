import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  create: vi.fn(),
  update: vi.fn(),
  findMany: vi.fn(),
  profiles: vi.fn(),
  sendSms: vi.fn(),
  sendEmail: vi.fn(),
  alert: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: () => {} }));
vi.mock('@Gezalink/database', () => ({
  prisma: {
    notificationLog: { create: h.create, update: h.update, findMany: h.findMany },
    profile: { findMany: h.profiles },
  },
}));
vi.mock('../sms', () => ({ sendSms: h.sendSms }));
vi.mock('../email', () => ({ sendEmail: h.sendEmail }));
vi.mock('../observability', () => ({ reportAlert: h.alert, reportError: () => {} }));
vi.mock('../profile', () => ({ getMyProfile: async () => ({ data: null }) }));
vi.mock('../push', () => ({ sendExpoPush: async () => {} }));
vi.mock('../write-guard', () => ({ blockedWriteError: async () => null }));

import { dispatchNotification } from '../notifications';
import { processNotificationRetries, sendViaChannel } from '../cron/notification-retry';

beforeEach(() => {
  vi.clearAllMocks();
  h.create.mockResolvedValue({ id: 'log-1' });
  h.update.mockResolvedValue({});
  h.sendSms.mockRejectedValue(new Error('gateway down'));
  h.sendEmail.mockResolvedValue({ messageId: 'm1' });
  h.profiles.mockResolvedValue([{ phone_number: '+251911000000', email: 'root@example.com' }]);
});

describe('channels that tell the truth (P4.2)', () => {
  it('telegram and whatsapp throw channel_not_configured instead of claiming success', async () => {
    await expect(sendViaChannel('telegram', '123', 'hi')).rejects.toThrow('channel_not_configured');
    await expect(sendViaChannel('whatsapp', '+2519', 'hi')).rejects.toThrow('channel_not_configured');
  });

  it('a telegram dispatch records a failed row with the reason, never sent', async () => {
    const res = await dispatchNotification({
      template: 'renewal_reminder',
      channel: 'telegram',
      recipient: '123',
      vars: {},
    } as never);
    expect(res.success).toBe(false);
    expect(res.error).toBe('channel_not_configured');
    const data = h.update.mock.calls[0]![0].data;
    expect(data.status).toBe('failed');
    expect(data.failure_reason).toBe('channel_not_configured');
  });

  it('an in_app dispatch with nobody to deliver to fails rather than recording sent', async () => {
    const res = await dispatchNotification({
      template: 'renewal_reminder',
      channel: 'in_app',
      recipient: 'x',
      vars: {},
    } as never);
    expect(res.success).toBe(false);
    expect(res.error).toBe('recipient_required');
  });

  it('exhausted SMS retries alert the super admin by email and SMS', async () => {
    h.findMany.mockResolvedValue([
      { id: 'l1', channel: 'sms', recipient: '+251911222333', template: 'renewal_reminder', payload: { body: 'x' }, retry_count: 2 },
    ]);
    const out = await processNotificationRetries();
    expect(out).toEqual({ retried: 0, alerted: 1 });
    expect(h.sendEmail).toHaveBeenCalledWith(
      expect.objectContaining({ to: 'root@example.com', subject: expect.stringContaining('notification') }),
    );
    const failedUpdate = h.update.mock.calls[0]![0].data;
    expect(failedUpdate.alert_sent).toBe(true);
    expect(failedUpdate.failure_reason).toBe('gateway down');
    expect(h.alert).toHaveBeenCalled();
  });
});
