import { describe, it, expect, beforeEach, vi } from 'vitest';

const getCurrentSystemConfig = vi.fn();

vi.mock('../system-config-core', () => ({
  getCurrentSystemConfig: (...a: unknown[]) => getCurrentSystemConfig(...a),
}));

import { getContactChannels } from '../public/contact-channels';

const CHANNELS = {
  call_center_phone: '+251900000000',
  company_whatsapp: '+251900000001',
  company_telegram: 'gezalink',
};
const LISTING = '11111111-1111-4111-8111-111111111111';

beforeEach(() => {
  vi.clearAllMocks();
  getCurrentSystemConfig.mockResolvedValue(CHANNELS);
});

describe('getContactChannels', () => {
  it('maps the current config version to the camelCase shape', async () => {
    expect(await getContactChannels(LISTING)).toEqual({
      callCenterPhone: '+251900000000',
      companyWhatsapp: '+251900000001',
      companyTelegram: 'gezalink',
    });
  });

  it('reads the CURRENT config, never the GLOBAL_SETTINGS row', async () => {
    // system_configuration is append-only versioned. The SQL function this replaced
    // read `id = 'GLOBAL_SETTINGS'` — the FIRST version — so after any settings edit
    // it served stale channels while the portal served fresh ones.
    await getContactChannels(LISTING);
    expect(getCurrentSystemConfig).toHaveBeenCalledTimes(1);
  });

  it('degrades to all-nulls rather than throwing', async () => {
    getCurrentSystemConfig.mockRejectedValue(new Error('down'));
    expect(await getContactChannels()).toEqual({
      callCenterPhone: null,
      companyWhatsapp: null,
      companyTelegram: null,
    });
  });
});
