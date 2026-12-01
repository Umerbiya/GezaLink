'use server';

import { getErrorName } from '../errors';
import { logger } from '../logger';
import { getCurrentSystemConfig } from '../system-config-core';

/**
 * The company contact channels ("Talk to GezaLink"), resolved from the current
 * SystemConfiguration version. Nulls when a channel is not configured yet.
 * `system_configuration` is append-only versioned, so this reads the newest row
 * and never the first one.
 */
export interface ContactChannels {
  callCenterPhone: string | null;
  companyWhatsapp: string | null;
  companyTelegram: string | null;
}

/**
 * Safe to expose publicly: these are company-owned numbers, not owner PII.
 *
 * `listingId` is accepted but not used: the channels are company-wide, and keeping
 * the argument means per-city routing would not change the signature at every call site.
 */
// permissions: n/a — public company contact details, deliberately open to guests
export async function getContactChannels(_listingId?: string): Promise<ContactChannels> {
  try {
    const config = await getCurrentSystemConfig();
    return {
      callCenterPhone: config.call_center_phone || null,
      companyWhatsapp: config.company_whatsapp || null,
      companyTelegram: config.company_telegram || null,
    };
  } catch (error: unknown) {
    logger.error({ action: 'getContactChannels', error_type: getErrorName(error) });
    return { callCenterPhone: null, companyWhatsapp: null, companyTelegram: null };
  }
}
