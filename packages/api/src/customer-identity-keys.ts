/**
 * Customer-identity KEY normalization (Phase 2). Client-safe pure functions (NO
 * 'use server'), same posture as public/auth-core.ts — importable by the
 * call-center capture form for inline validation, and by tests without pulling in
 * Prisma.
 *
 * WHY normalizePhone AND NOT core-sdk's ethiopianPhoneSchema. The identity keys
 * must be byte-identical to `profiles.phone_number`, because two things depend on
 * matching them directly:
 *   • the guest→authenticated bridge — a guest's captured phone has to equal the
 *     phone on the Profile they create later, or the identity never links;
 *   • resolve_offer_advisor()'s identity lookup, which joins
 *     customer_contact_points.value against profiles.phone_number in SQL.
 * `profiles.phone_number` is written by normalizePhone (public/auth.ts), so that
 * is the function identity keys must use. core-sdk's `ethiopianPhoneSchema` is
 * subtly different — it rejects landlines and non-Ethiopian numbers that
 * normalizePhone accepts — and using it here would create two phone normalizers
 * whose outputs silently disagree for exactly the values that matter. Third-order
 * review §15's "don't build a second implementation" applied to normalization.
 */
import { normalizePhone } from './public/auth-core';

/** Mirrors the Prisma `CustomerContactChannel` enum without importing it here. */
export type ContactChannelKey = 'phone' | 'whatsapp' | 'telegram';

export interface ContactKey {
  channel: ContactChannelKey;
  /** Normalized value — E.164 for phone/whatsapp, a bare lowercase handle for telegram. */
  value: string;
}

/** Telegram's own documented handle rule: 5–32 of [A-Za-z0-9_]. */
const TELEGRAM_HANDLE = /^[a-z0-9_]{5,32}$/;

/**
 * Classify a Telegram identifier, which may be a @handle OR the phone number the
 * account is registered to.
 *
 * Returns a DISCRIMINATED result rather than a string because the channel to
 * store under is a property of the value, not of the field the operator typed it
 * into: a phone number given as "Telegram" must be stored under a phone-shaped
 * channel so it unifies with that customer's calls and WhatsApp messages, while a
 * handle belongs in telegram's separate key space.
 *
 * Phone is tested FIRST, deliberately. A number like `0911234567` is ten numeric
 * characters and so also satisfies the handle rule below; testing the handle first
 * would classify every locally-spelled phone number as a handle and strand it in a
 * key space where it can never match that customer's other contact points — the
 * precise failure this function exists to prevent.
 */
export function normalizeTelegramIdentifier(
  raw: string | null | undefined,
): { kind: 'handle'; value: string } | { kind: 'phone'; value: string } | null {
  if (typeof raw !== 'string') return null;

  const phone = normalizePhone(raw);
  if (phone) return { kind: 'phone', value: phone };

  const handle = raw.trim().replace(/^@+/, '').toLowerCase();
  return TELEGRAM_HANDLE.test(handle) ? { kind: 'handle', value: handle } : null;
}

/** Raw, operator-supplied contact signals for one customer. */
export interface ContactSignals {
  phone?: string | null;
  whatsapp?: string | null;
  telegram?: string | null;
}

/**
 * Turn raw signals into normalized, storable keys, dropping anything unusable.
 *
 * Dropping rather than falling back to the raw string is the point: an
 * unnormalized key forks one customer into several identities and silently
 * disables the whole mechanism.
 */
export function buildContactKeys(signals: ContactSignals): ContactKey[] {
  const keys: ContactKey[] = [];

  const phone = normalizePhone(signals.phone?.trim() || '');
  if (phone) keys.push({ channel: 'phone', value: phone });

  const whatsapp = normalizePhone(signals.whatsapp?.trim() || '');
  if (whatsapp) keys.push({ channel: 'whatsapp', value: whatsapp });

  const telegram = normalizeTelegramIdentifier(signals.telegram);
  if (telegram) {
    keys.push(
      telegram.kind === 'handle'
        ? { channel: 'telegram', value: telegram.value }
        : { channel: 'phone', value: telegram.value },
    );
  }

  // De-duplicate on the stored pair. The same number given as both phone and
  // WhatsApp legitimately yields one key per channel (the provenance differs);
  // the same number typed into both phone and Telegram collapses to one.
  const seen = new Set<string>();
  return keys.filter((k) => {
    const id = `${k.channel}:${k.value}`;
    if (seen.has(id)) return false;
    seen.add(id);
    return true;
  });
}

/**
 * Split keys into the two lookup spaces.
 *
 * `phone` and `whatsapp` share one space — a WhatsApp number IS a phone number,
 * so the same digits must resolve to the same customer regardless of which channel
 * captured them — and are therefore matched by VALUE alone, ignoring channel.
 * Telegram handles are matched on the exact (channel, value) pair.
 */
export function splitKeySpaces(keys: ContactKey[]): {
  phoneShaped: string[];
  telegramHandles: string[];
} {
  return {
    phoneShaped: keys.filter((k) => k.channel !== 'telegram').map((k) => k.value),
    telegramHandles: keys.filter((k) => k.channel === 'telegram').map((k) => k.value),
  };
}
