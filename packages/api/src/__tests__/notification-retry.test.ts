import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  update: vi.fn(),
  findMany: vi.fn(),
  count: vi.fn(),
  profiles: vi.fn(),
  sendSms: vi.fn(),
  sendEmail: vi.fn(),
  alert: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('@Gezalink/database', () => ({
  prisma: {
    notificationLog: { update: h.update, findMany: h.findMany, count: h.count },
    profile: { findMany: h.profiles },
  },
}));
vi.mock('../sms', () => ({ sendSms: h.sendSms }));
vi.mock('../email', () => ({ sendEmail: h.sendEmail }));
vi.mock('../observability', () => ({ reportAlert: h.alert, reportError: () => {} }));

import { processNotificationRetries, resetRetrySummaryState } from '../cron/notification-retry';

const PHONE = '+251911222333';
const row = (o: Record<string, unknown> = {}) => ({
  id: 'l1', channel: 'sms', recipient: PHONE, template: 'renewal_reminder',
  payload: { body: 'hello' }, retry_count: 0, ...o,
});

beforeEach(() => {
  vi.clearAllMocks();
  resetRetrySummaryState();
  h.update.mockResolvedValue({});
  h.count.mockResolvedValue(0);
  h.sendSms.mockRejectedValue(new Error('gateway down'));
  h.sendEmail.mockResolvedValue({ messageId: 'm1' });
  h.profiles.mockResolvedValue([{ email: 'root@example.com' }]);
});

describe('notification-retry (AUD-031)', () => {
  it('never sends an auth_otp row, even with a body', async () => {
    h.findMany.mockResolvedValue([row({ template: 'auth_otp', payload: { body: '123456' } }), row({ id: 'l2', template: 'auth_reset' })]);
    await processNotificationRetries();
    expect(h.sendSms).not.toHaveBeenCalled();
  });

  it('never sends a row without a body, and takes it out of the queue', async () => {
    h.findMany.mockResolvedValue([row({ payload: {} })]);
    await processNotificationRetries();
    expect(h.sendSms).not.toHaveBeenCalled();
    expect(h.update.mock.calls[0]![0].data).toMatchObject({ alert_sent: true, retry_count: 3 });
  });

  it('retries a row with a body, marks it exhausted on the third failure', async () => {
    h.findMany.mockResolvedValue([row({ retry_count: 1 })]);
    await processNotificationRetries();
    expect(h.update.mock.calls[0]![0].data).toMatchObject({ retry_count: 2, alert_sent: false });
    h.update.mockClear();
    h.findMany.mockResolvedValue([row({ retry_count: 2 })]);
    const out = await processNotificationRetries();
    expect(h.sendSms).toHaveBeenCalledTimes(2);
    expect(h.update.mock.calls[0]![0].data).toMatchObject({ retry_count: 3, alert_sent: true });
    expect(out.alerted).toBe(1);
  });

  it('exhausting several rows produces exactly one summary, with no recipient', async () => {
    h.findMany.mockResolvedValue([row({ id: 'a', retry_count: 2 }), row({ id: 'b', retry_count: 2, recipient: '+251900000001' }), row({ id: 'c', retry_count: 2, template: 'x' })]);
    const out = await processNotificationRetries();
    expect(out.alerted).toBe(3);
    expect(out.summary_sent).toBe(true);
    expect(h.sendEmail).toHaveBeenCalledTimes(1);
    expect(h.alert).toHaveBeenCalledTimes(1);
    expect(h.sendSms).toHaveBeenCalledTimes(3); // only the three retries; the summary is never an SMS
    const blob = JSON.stringify([h.sendEmail.mock.calls, h.alert.mock.calls]);
    expect(blob).not.toContain('251911222333');
    expect(blob).not.toContain('251900000001');
    expect(blob).toContain('sms/renewal_reminder: 2');
  });

  it('suppresses a second summary within 6 hours', async () => {
    h.findMany.mockResolvedValue([row({ retry_count: 2 })]);
    expect((await processNotificationRetries()).summary_sent).toBe(true);
    expect((await processNotificationRetries()).summary_sent).toBe(false);
    expect(h.sendEmail).toHaveBeenCalledTimes(1);
  });

  it('reports otp_failed_last_hour', async () => {
    h.findMany.mockResolvedValue([]);
    h.count.mockResolvedValue(7);
    expect((await processNotificationRetries()).otp_failed_last_hour).toBe(7);
  });
});
