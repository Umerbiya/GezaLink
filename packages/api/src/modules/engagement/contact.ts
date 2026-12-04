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

export type ContactChannelValue = 'phone' | 'whatsapp';

export interface RevealPhoneInput {
  listing_id: string;
  channel?: ContactChannelValue;
}

export interface RevealedPhone {
  phone: string;
  channel: ContactChannelValue;
  /** How many more different listings the member can reveal in the next 24 hours. */
  reveals_left: number;
}

/**
 * Show the lister's phone number. Errors are the door's bare codes: `listing_not_found`, `cannot_reveal_own_listing`, `phone_not_verified`,
 * `listing_unavailable` (not live, or a block either way: the two look the same on purpose), `lister_phone_unavailable`,
 * `reveal_limit_reached`.
 */
export async function revealPhone(tx: Tx, actor: Actor, input: RevealPhoneInput): Promise<RevealedPhone> {
  const channel: ContactChannelValue = input.channel ?? 'phone';
  if (channel !== 'phone' && channel !== 'whatsapp') throw new DomainError('invalid_input');
  const lister = await tx.$queryRaw<Array<{ owner_id: string | null }>>`SELECT public._listing_lister(${input.listing_id}::uuid) AS owner_id`;
  if (!lister[0]?.owner_id) throw new DomainError('listing_not_found');
  assertCan(actor, 'contact.reveal_phone', { listingOwnerId: lister[0].owner_id });

  const rows = await door(tx, () =>
    tx.$queryRaw<Array<{ revealed_phone: string; revealed_channel: ContactChannelValue; reveals_left: number }>>`
      SELECT revealed_phone, revealed_channel::text AS revealed_channel, reveals_left
        FROM public._reveal_phone(${input.listing_id}::uuid, ${channel}::"ContactChannel")`,
  );
  const r = rows[0];
  if (!r) throw new DomainError('internal_error');
  return { phone: r.revealed_phone, channel: r.revealed_channel, reveals_left: Number(r.reveals_left) };
}
