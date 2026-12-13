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
});
