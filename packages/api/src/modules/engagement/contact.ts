/**
 * `engagement` — contact reveal (S5.4, spec `engagement.md` §4, decision D13).
 *
 * The lister's phone number is in no listing read: not the cached detail page, not a search row, not `mobile_listings` (its `owner_phone`
 * is a typed NULL). `revealPhone` is the only way to it, and the gate is SQL: `_reveal_phone` asks for an active `user` with a verified phone,
 * a listing that is discoverable now, no block between the pair and at most `reveal_daily_limit` (20) DIFFERENT listings in 24 hours, then
 * writes the `contact_reveals` row and a `reveal` event in the same transaction as it returns the number. Asking again for a listing already
 * revealed today costs nothing; the WhatsApp tap after the Call tap is logged as its own channel without costing another.
 *
 * The lister sees counts (the `reveals` counter of the listing analytics), never who revealed: no application role can read `contact_reveals`.
 *
 * Authorization: `contact.reveal_phone` (matrix: a `user` who is not the listing's lister; staff cannot, a suspended member cannot, it is a
 * write key). The SQL door repeats the facts the matrix cannot know (verified phone, discoverability, block, limit).
 */

import { DomainError } from '../../core/errors';
import { assertCan, type Actor } from '../../core/permissions';
import type { Tx } from '../../core/tx';
import { door } from './plumbing';

export type ContactChannelValue = 'phone' | 'whatsapp' | 'telegram';

export interface RevealPhoneInput {
  listing_id: string;
  /** The button tapped. Omitted: the lister's first enabled channel. */
  channel?: ContactChannelValue;
}

export interface RevealedPhone {
  /** The number, only when the lister offers Call or WhatsApp. */
  phone: string | null;
  /** The Telegram username (no `@`), only when the lister offers Telegram. */
  telegram_username: string | null;
  /** Every channel the lister offers, in display order. The page decides what to draw from this. */
  channels: ContactChannelValue[];
  channel: ContactChannelValue;
  /** How many more different listings the member can reveal in the next 24 hours. */
  reveals_left: number;
}

const CHANNELS: readonly ContactChannelValue[] = ['phone', 'whatsapp', 'telegram'];

/**
 * Show the lister's contact. Errors are the door's bare codes: `listing_not_found`, `cannot_reveal_own_listing`, `phone_not_verified`,
 * `listing_unavailable` (not live, or a block either way: the two look the same on purpose), `lister_phone_unavailable` (nothing usable is
 * switched on), `contact_channel_disabled` (the tapped channel is off), `reveal_limit_reached`.
 */
export async function revealPhone(tx: Tx, actor: Actor, input: RevealPhoneInput): Promise<RevealedPhone> {
  if (input.channel !== undefined && !CHANNELS.includes(input.channel)) throw new DomainError('invalid_input');
  const channel = input.channel ?? null;
  const lister = await tx.$queryRaw<Array<{ owner_id: string | null }>>`SELECT public._listing_lister(${input.listing_id}::uuid) AS owner_id`;
  if (!lister[0]?.owner_id) throw new DomainError('listing_not_found');
  assertCan(actor, 'contact.reveal_phone', { listingOwnerId: lister[0].owner_id });

  const rows = await door(tx, () =>
    tx.$queryRaw<
      Array<{
        revealed_phone: string | null;
        revealed_telegram: string | null;
        revealed_channels: ContactChannelValue[];
        revealed_channel: ContactChannelValue;
        reveals_left: number;
      }>
    >`
      SELECT revealed_phone, revealed_telegram, revealed_channels, revealed_channel::text AS revealed_channel, reveals_left
        FROM public._reveal_phone(${input.listing_id}::uuid, ${channel}::"ContactChannel")`,
  );
  const r = rows[0];
  if (!r) throw new DomainError('internal_error');
  return {
    phone: r.revealed_phone,
    telegram_username: r.revealed_telegram,
    channels: r.revealed_channels,
    channel: r.revealed_channel,
    reveals_left: Number(r.reveals_left),
  };
}

export interface ContactPreferences {
  channels: ContactChannelValue[];
  telegram_username: string | null;
  /** Call and WhatsApp need a verified phone; the form says so when this is false. */
  phone_verified: boolean;
}

export interface SetContactPreferencesInput {
  channels: ContactChannelValue[];
  telegram_username?: string | null;
}

/** The member's own contact preferences. Errors: `unauthenticated`, `forbidden`. */
export async function getContactPreferences(tx: Tx, actor: Actor): Promise<ContactPreferences> {
  assertCan(actor, 'contact.preferences', { ownerId: actor.id });
  const rows = await door(tx, () => tx.$queryRaw<Array<{ prefs: ContactPreferences }>>`SELECT public._my_contact_preferences() AS prefs`);
  if (!rows[0]) throw new DomainError('internal_error');
  return rows[0].prefs;
}

/**
 * Save which channels the member offers. Errors: `invalid_contact_channel`, `telegram_username_required`, `telegram_username_invalid`,
 * `phone_not_verified` (Call or WhatsApp without a verified phone), `account_suspended`.
 */
export async function setContactPreferences(tx: Tx, actor: Actor, input: SetContactPreferencesInput): Promise<ContactPreferences> {
  assertCan(actor, 'contact.preferences', { ownerId: actor.id });
  const channels = input.channels as string[];
  const telegram = input.telegram_username ?? null;
  const rows = await door(
    tx,
    () => tx.$queryRaw<Array<{ prefs: ContactPreferences }>>`SELECT public._set_my_contact_preferences(${channels}::text[], ${telegram}::text) AS prefs`,
  );
  if (!rows[0]) throw new DomainError('internal_error');
  return rows[0].prefs;
}

/** Which channels a listing's lister offers: names only, never a number or username (the listing page is cached and open to guests). */
export async function listingContactChannels(tx: Tx, listingId: string): Promise<ContactChannelValue[]> {
  // permissions: n/a — names of channels only, as public as the listing page itself
  const rows = await tx.$queryRaw<Array<{ channels: ContactChannelValue[] | null }>>`SELECT public._listing_contact_channels(${listingId}::uuid) AS channels`;
  return rows[0]?.channels ?? [];
}
