import { describe, it, expect } from 'vitest';
import {
  buildContactKeys,
  normalizeTelegramIdentifier,
  splitKeySpaces,
} from '../customer-identity-keys';
import { normalizePhone } from '../public/auth-core';

describe('normalizeTelegramIdentifier', () => {
  it('normalizes a handle to lowercase without the @, in its own key space', () => {
    expect(normalizeTelegramIdentifier('@Abebe_K')).toEqual({ kind: 'handle', value: 'abebe_k' });
    expect(normalizeTelegramIdentifier('  abebe_k ')).toEqual({ kind: 'handle', value: 'abebe_k' });
    expect(normalizeTelegramIdentifier('@@abebe_k')).toEqual({ kind: 'handle', value: 'abebe_k' });
  });

  it('reports a phone-registered account as a phone so it unifies with calls/WhatsApp', () => {
    // Storing this under `telegram` would strand it in the wrong key space, where
    // it could never match the same customer's calls.
    expect(normalizeTelegramIdentifier('0911234567')).toEqual({ kind: 'phone', value: '+251911234567' });
    expect(normalizeTelegramIdentifier('+251911234567')).toEqual({ kind: 'phone', value: '+251911234567' });
  });

  it('rejects identifiers that are neither a valid handle nor a phone', () => {
    expect(normalizeTelegramIdentifier('abc')).toBeNull(); // under 5 chars
    expect(normalizeTelegramIdentifier('a'.repeat(33))).toBeNull(); // over 32
    expect(normalizeTelegramIdentifier('has spaces')).toBeNull();
    expect(normalizeTelegramIdentifier('bad-hyphen')).toBeNull();
    expect(normalizeTelegramIdentifier('')).toBeNull();
    expect(normalizeTelegramIdentifier(null)).toBeNull();
    expect(normalizeTelegramIdentifier(undefined)).toBeNull();
  });

  it('keeps a short numeric string out of the phone key space', () => {
    // Too short to be a phone, long enough to be a handle.
    expect(normalizeTelegramIdentifier('123456')).toEqual({ kind: 'handle', value: '123456' });
  });
});

describe('buildContactKeys', () => {
  it('collapses every spelling of one number to a single key', () => {
    // The whole mechanism depends on this: these are one customer.
    const values = new Set(
      ['+251911234567', '251911234567', '0911234567', '911234567', '091 123 4567', '091-123-4567']
        .map((raw) => buildContactKeys({ phone: raw })[0]?.value),
    );
    expect([...values]).toEqual(['+251911234567']);
  });

  it('produces keys identical to what normalizePhone writes on a Profile', () => {
    // This is the guest→authenticated bridge's load-bearing assumption, and the
    // join resolve_offer_advisor() makes in SQL. If these ever diverge, a guest's
    // captured phone silently stops matching their later Profile.
    const raw = '0911234567';
    expect(buildContactKeys({ phone: raw })[0].value).toBe(normalizePhone(raw));
  });

  it('keeps phone and WhatsApp as separate rows sharing one value', () => {
    // Same digits, two channels: the value unifies the customer, the channel
    // records how they were reached.
    const keys = buildContactKeys({ phone: '0911234567', whatsapp: '0911234567' });
    expect(keys).toEqual([
      { channel: 'phone', value: '+251911234567' },
      { channel: 'whatsapp', value: '+251911234567' },
    ]);
  });

  it('collapses a duplicate when Telegram resolves to the same phone key', () => {
    // telegram → phone re-channelling would otherwise emit `phone` twice and trip
    // the unique index on (channel, value).
    const keys = buildContactKeys({ phone: '0911234567', telegram: '+251911234567' });
    expect(keys).toEqual([{ channel: 'phone', value: '+251911234567' }]);
  });

  it('stores a Telegram handle under the telegram channel', () => {
    expect(buildContactKeys({ telegram: '@abebe_k' })).toEqual([
      { channel: 'telegram', value: 'abebe_k' },
    ]);
  });

  it('drops unusable signals rather than storing raw input', () => {
    // A raw fallback would fork one customer into several identities.
    expect(buildContactKeys({ phone: 'not a phone', whatsapp: '   ', telegram: 'abc' })).toEqual([]);
    expect(buildContactKeys({})).toEqual([]);
    expect(buildContactKeys({ phone: null, whatsapp: undefined, telegram: null })).toEqual([]);
  });

  it('is idempotent — re-normalizing a stored key yields the same key', () => {
    const once = buildContactKeys({ phone: '0911234567' });
    expect(buildContactKeys({ phone: once[0].value })).toEqual(once);
  });
});

describe('splitKeySpaces', () => {
  it('matches phone and WhatsApp by value alone, Telegram on the exact pair', () => {
    const { phoneShaped, telegramHandles } = splitKeySpaces(
      buildContactKeys({ phone: '0911234567', whatsapp: '0922334455', telegram: '@abebe_k' }),
    );
    expect(phoneShaped).toEqual(['+251911234567', '+251922334455']);
    expect(telegramHandles).toEqual(['abebe_k']);
  });

  it('returns empty spaces for no keys', () => {
    expect(splitKeySpaces([])).toEqual({ phoneShaped: [], telegramHandles: [] });
  });
});
