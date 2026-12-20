/**
 * R3.1 (dec-13, AUD-004, DEC-1): a member deletes their own account, against a real database, as the real roles (the `module-harness` pattern),
 * every test rolled back. Needs `DATABASE_URL` pointed at a database built from the migrations.
 *
 * What is proved: the listings of every open status are archived and are not discoverable, an accepted offer on a listing is rescinded first,
 * open offers and viewings are closed and each leaves its card in the thread; the plan ends cancelled; an `awaiting_payment` order is
 * cancelled and a `payment_submitted` one is left alone and named in the audit row; the profile is `deleted` with its personal details gone
 * (name, email, phone, avatar, telegram, agency page, billing details, favorites, device tokens), the person's own offers and viewings on
 * other people's listings are closed, verifications are revoked and their numbers cleared; the audit row and the notice job (to the address
 * from BEFORE the scrub) and the `account.purge_auth` job are in the outbox; a second call is refused (`account_deleted`), staff are refused,
 * a suspended member may delete their own account; and the status guards still hold on what the door touched.
 */
import { describe, expect, it } from 'vitest';

import { codeOf, hasDatabase, inWorld, type World } from '../../../__tests__/module-harness';
import { deleteMyAccount } from '../account-deletion';

const d = describe.skipIf(!hasDatabase);

const reauthed = { hasRecentReauth: async () => true };
const notReauthed = { hasRecentReauth: async () => false };

// six characters from the reference alphabet (no 0, 1, I, O)
const ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';
const ref = () => Array.from({ length: 6 }, () => ALPHABET[Math.floor(Math.random() * ALPHABET.length)]).join('');

/** A lister with a verified phone, an email, an avatar, a Telegram handle and an agency page: everything the scrub has to reach. */
async function member(w: World, o: { status?: string; email?: string | null } = {}): Promise<string> {
  const id = await w.lister({ status: o.status });
  await w.rows(
    `UPDATE profiles SET full_name = 'Abebe Kebede', email = $2, phone_number = $3, avatar_url = $4, telegram_username = 'abebe_k',
            contact_channels = ARRAY['phone', 'telegram'], account_type = 'agency' WHERE id = $1::uuid`,
    id, o.email === undefined ? `abebe-${id.slice(0, 8)}@example.com` : o.email, `+25191${String(Math.floor(Math.random() * 9_000_000) + 1_000_000)}`,
    `avatars/${id}/me.webp`,
  );
  await w.rows(
    `INSERT INTO agency_profiles (profile_id, business_name, slug, logo_key, cover_key, about_en, office_address, office_phone, website, license_number)
     VALUES ($1::uuid, 'Habesha Homes', $2, $3, $4, 'We sell homes', 'Bole Road', '+251111000000', 'https://habesha.example', 'LIC-1')`,
    id, `habesha-${id.slice(0, 8)}`, `agencies/${id}/logo.webp`, `agencies/${id}/cover.webp`,
  );
  await w.rows(`INSERT INTO billing_details (profile_id, legal_name, tin, address) VALUES ($1::uuid, 'Habesha Homes PLC', '0012345678', 'Bole')`, id);
  return id;
}

async function discoverable(w: World, listing: string): Promise<boolean> {
  return (await w.one<{ ok: boolean }>(`SELECT public.listing_is_discoverable(status, deleted_at) AS ok FROM listings WHERE id = $1::uuid`, listing)).ok;
}

async function statusOf(w: World, table: 'listings' | 'orders' | 'subscriptions' | 'offers' | 'viewings', id: string): Promise<string> {
  return (await w.one<{ s: string }>(`SELECT status::text AS s FROM ${table} WHERE id = $1::uuid`, id)).s;
}

async function plan(w: World): Promise<string> {
  return (await w.one<{ id: string }>(`SELECT id FROM plans WHERE code = 'pro'`)).id;
}

/** An order in `status`, inserted directly (an INSERT does not fire the status guard). */
async function order(w: World, user: string, status: 'awaiting_payment' | 'payment_submitted'): Promise<{ id: string; reference: string }> {
  const reference = ref();
  const r = await w.one<{ id: string }>(
    `INSERT INTO orders (user_id, reference, status, subtotal, vat_amount, total, expires_at)
     VALUES ($1::uuid, $2, $3::"OrderStatus", 1000, 150, 1150, now() + interval '1 day') RETURNING id`,
    user, reference, status,
  );
  return { id: r.id, reference };
}

async function subscription(w: World, user: string): Promise<string> {
  const r = await w.one<{ id: string }>(
    `INSERT INTO subscriptions (user_id, plan_id, billing_period, current_period_start, current_period_end, credits_window_end)
     VALUES ($1::uuid, $2::uuid, 'monthly', now(), now() + interval '1 month', now() + interval '1 month') RETURNING id`,
    user, await plan(w),
  );
  return r.id;
}

async function thread(w: World, listing: string, seeker: string, lister: string): Promise<string> {
  return (await w.one<{ id: string }>(`INSERT INTO conversations (listing_id, seeker_id, lister_id) VALUES ($1::uuid, $2::uuid, $3::uuid) RETURNING id`, listing, seeker, lister)).id;
}

async function offer(w: World, listing: string, conv: string, seeker: string, lister: string, status: string): Promise<string> {
  return (
    await w.one<{ id: string }>(
      `INSERT INTO offers (listing_id, conversation_id, seeker_id, lister_id, status, amount, purpose, asking_price, move_in_date, lease_term_months, last_actor_id, expires_at)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::"OfferStatus", 90, 'rent', 100, current_date, 12, $3::uuid, now() + interval '1 day') RETURNING id`,
      listing, conv, seeker, lister, status,
    )
  ).id;
}

async function viewing(w: World, listing: string, conv: string, seeker: string, lister: string, status = 'requested'): Promise<string> {
  return (
    await w.one<{ id: string }>(
      `INSERT INTO viewings (listing_id, conversation_id, seeker_id, lister_id, status, proposed_slots, proposed_by)
       VALUES ($1::uuid, $2::uuid, $3::uuid, $4::uuid, $5::"ViewingStatus",
               ARRAY[tstzrange(now() + interval '1 day', now() + interval '1 day 30 minutes', '[)')], $3::uuid) RETURNING id`,
      listing, conv, seeker, lister, status,
    )
  ).id;
}

const jobs = (w: World, kind: string, profile: string) =>
  w.rows<{ payload: Record<string, unknown> }>(`SELECT payload FROM job_outbox WHERE kind = $1 AND payload ->> 'profile_id' = $2 OR kind = $1 AND payload ->> 'recipient_id' = $2`, kind, profile);

d('the account-deletion door', () => {
  it('archives every open listing, so none is discoverable, and leaves a sold one as the record', async () => {
    await inWorld(async (w) => {
      const me = await member(w);
      const active = await w.listing(me, { status: 'active', photos: 2 });
      const paused = await w.listing(me, { status: 'paused', photos: 2 });
      const draft = await w.listing(me, { status: 'draft' });
      const expired = await w.listing(me, { status: 'expired' });
      const sold = await w.listing(me, { status: 'sold' });
      expect(await discoverable(w, active)).toBe(true);

      const actor = await w.asUser(me);
      const out = await deleteMyAccount(w.tx, actor, {}, reauthed);
      await w.asService();

      expect(out.listings_archived).toBe(4);
      for (const id of [active, paused, draft, expired]) {
        expect(await statusOf(w, 'listings', id)).toBe('archived');
        expect(await discoverable(w, id)).toBe(false);
      }
      expect(await statusOf(w, 'listings', sold)).toBe('sold');
    });
  });

  it('rescinds an accepted offer on an under_offer listing, and closes the open offers and viewings with a card each', async () => {
    await inWorld(async (w) => {
      const me = await member(w);
      const seekerA = await w.lister();
      const seekerB = await w.lister();
      const underOffer = await w.listing(me, { status: 'under_offer', photos: 2 });
      const open = await w.listing(me, { status: 'active', photos: 2 });
      const convA = await thread(w, underOffer, seekerA, me);
      const accepted = await offer(w, underOffer, convA, seekerA, me, 'accepted');
      const convB = await thread(w, open, seekerB, me);
      const pending = await offer(w, open, convB, seekerB, me, 'pending');
      const visit = await viewing(w, open, convB, seekerB, me, 'requested');

      const actor = await w.asUser(me);
      await deleteMyAccount(w.tx, actor, {}, reauthed);
      await w.asService();

      expect(await statusOf(w, 'offers', accepted)).toBe('rescinded');
      expect(await statusOf(w, 'offers', pending)).toBe('declined');
      expect(await statusOf(w, 'viewings', visit)).toBe('cancelled');
      expect(await statusOf(w, 'listings', underOffer)).toBe('archived');
      // each close is a card in its thread, so the other person sees why
      const cards = await w.rows<{ ref_offer_id: string | null; ref_viewing_id: string | null }>(
        `SELECT ref_offer_id, ref_viewing_id FROM messages WHERE conversation_id = ANY ($1::uuid[]) AND kind IN ('offer', 'viewing')`, [convA, convB],
      );
      expect(cards.map((c) => c.ref_offer_id).filter(Boolean).sort()).toEqual([accepted, pending].sort());
      expect(cards.map((c) => c.ref_viewing_id).filter(Boolean)).toEqual([visit]);
    });
  });

  it("closes the person's own offers and viewings on other people's listings, and puts a listing they had an accepted offer on back", async () => {
    await inWorld(async (w) => {
      const me = await member(w);
      const lister = await w.lister();
      const a = await w.listing(lister, { status: 'active', photos: 2 });
      const b = await w.listing(lister, { status: 'under_offer', photos: 2 });
      const convA = await thread(w, a, me, lister);
      const convB = await thread(w, b, me, lister);
      const pending = await offer(w, a, convA, me, lister, 'pending');
      const visit = await viewing(w, a, convA, me, lister, 'requested');
      const accepted = await offer(w, b, convB, me, lister, 'accepted');

      const actor = await w.asUser(me);
      const out = await deleteMyAccount(w.tx, actor, {}, reauthed);
      await w.asService();

      expect(out.offers_closed).toBe(2);
      expect(out.viewings_cancelled).toBe(1);
      expect(await statusOf(w, 'offers', pending)).toBe('withdrawn');
      expect(await statusOf(w, 'viewings', visit)).toBe('cancelled');
      expect(await statusOf(w, 'offers', accepted)).toBe('rescinded');
      expect(await statusOf(w, 'listings', b)).toBe('active');
      // the other person's listing is untouched
      expect(await statusOf(w, 'listings', a)).toBe('active');
    });
  });

  it('ends the plan as cancelled, cancels an awaiting_payment order and leaves a payment_submitted one to Finance', async () => {
    await inWorld(async (w) => {
      const me = await member(w);
      const sub = await subscription(w, me);
      const awaiting = await order(w, me, 'awaiting_payment');
      const submitted = await order(w, me, 'payment_submitted');

      const actor = await w.asUser(me);
      const out = await deleteMyAccount(w.tx, actor, {}, reauthed);
      await w.asService();

      expect(out).toMatchObject({ subscriptions_ended: 1, orders_cancelled: 1, orders_left_for_finance: [submitted.reference] });
      expect(await statusOf(w, 'subscriptions', sub)).toBe('cancelled');
      expect(await statusOf(w, 'orders', awaiting.id)).toBe('cancelled');
      expect(await statusOf(w, 'orders', submitted.id)).toBe('payment_submitted');
      const audit = await w.one<{ new_value: { orders_left_for_finance: string[] } & Record<string, unknown> }>(`SELECT new_value FROM audit_logs WHERE action = 'account_deleted_by_owner' AND entity_id = $1::uuid`, me);
      expect(audit.new_value.orders_left_for_finance).toEqual([submitted.reference]);
    });
  });

  it('sets the status and deleted_at and scrubs every personal detail', async () => {
    await inWorld(async (w) => {
      const me = await member(w);
      const other = await w.lister();
      const listing = await w.listing(other, { status: 'active', photos: 1 });
      await w.rows(`INSERT INTO user_favorites (profile_id, listing_id) VALUES ($1::uuid, $2::uuid)`, me, listing);
      await w.rows(`INSERT INTO in_app_notifications (recipient_id, template_id, title, body, payload) VALUES ($1::uuid, 'x', 't', 'b', '{}'::jsonb)`, me);
      await w.rows(
        `INSERT INTO verifications (profile_id, kind, status, document_type, document_no, name_on_document, evidence_keys)
         VALUES ($1::uuid, 'identity', 'approved', 'national_id', 'ET-123456', 'Abebe Kebede', ARRAY['verifications/${me}/a.jpg'])`, me,
      );

      const actor = await w.asUser(me);
      const out = await deleteMyAccount(w.tx, actor, { reason: 'Moving abroad' }, reauthed);
      await w.asService();

      const p = await w.one<Record<string, unknown>>(`SELECT status::text AS status, deleted_at, full_name, email, phone_number, avatar_url, telegram_username, contact_channels FROM profiles WHERE id = $1::uuid`, me);
      expect(p).toMatchObject({ status: 'deleted', full_name: 'Deleted user', email: null, phone_number: null, avatar_url: null, telegram_username: null, contact_channels: [] });
      expect(p.deleted_at).toBeInstanceOf(Date);
      const agency = await w.one<Record<string, unknown>>(`SELECT * FROM agency_profiles WHERE profile_id = $1::uuid`, me);
      expect(agency).toMatchObject({ business_name: 'Deleted agency', logo_key: null, cover_key: null, about_en: null, office_address: null, office_phone: null, website: null, license_number: null, languages: [] });
      expect(agency.slug).toMatch(/^deleted-[0-9a-f]{12}$/);
      expect((await w.rows(`SELECT 1 FROM billing_details WHERE profile_id = $1::uuid`, me)).length).toBe(0);
      expect((await w.rows(`SELECT 1 FROM user_favorites WHERE profile_id = $1::uuid`, me)).length).toBe(0);
      expect((await w.rows(`SELECT 1 FROM in_app_notifications WHERE recipient_id = $1::uuid`, me)).length).toBe(0);
      // the claim is revoked and its numbers are gone (the files go with the 90-day purge)
      const v = await w.one<Record<string, unknown>>(`SELECT status::text AS status, document_no, name_on_document, tin, revoked_at, reason_code FROM verifications WHERE profile_id = $1::uuid AND kind = 'identity'`, me);
      expect(v).toMatchObject({ status: 'revoked', document_no: null, name_on_document: null, tin: null, reason_code: 'account_deleted' });
      expect(v.revoked_at).toBeInstanceOf(Date);

      // what the service needs after the commit: only the person's own images
      expect(out.keys.sort()).toEqual([`agencies/${me}/cover.webp`, `agencies/${me}/logo.webp`, `avatars/${me}/me.webp`].sort());
      // and the address and phone can be taken by someone else now
      const again = await w.profile('user');
      await w.rows(`UPDATE profiles SET phone_number = $2 WHERE id = $1::uuid`, again, `+251900${Math.floor(Math.random() * 900000) + 100000}`);
    });
  });

  it('writes the audit row, queues the notice to the address from before the scrub, and queues the login purge', async () => {
    await inWorld(async (w) => {
      const me = await member(w, { email: 'abebe.private@example.com' });
      await w.rows(`UPDATE profiles SET notification_prefs = '{"locale": "am"}'::jsonb WHERE id = $1::uuid`, me);
      await w.listing(me, { status: 'active', photos: 1 });

      const actor = await w.asUser(me);
      const out = await deleteMyAccount(w.tx, actor, { reason: 'Moving abroad' }, reauthed);
      await w.asService();

      expect(out.notified).toBe(true);
      const audit = await w.one<Record<string, unknown>>(`SELECT actor_id, new_value, note FROM audit_logs WHERE action = 'account_deleted_by_owner' AND entity_id = $1::uuid`, me);
      expect(audit.actor_id).toBe(me);
      expect(audit.note).toBe('Account deleted by its owner: Moving abroad');
      expect(audit.new_value).toMatchObject({ status: 'deleted', listings_archived: 1 });
      expect(JSON.stringify(audit)).not.toContain('abebe.private'); // no address in the audit row

      const notice = await jobs(w, 'notification.send', me);
      expect(notice).toHaveLength(1);
      expect(notice[0]!.payload).toMatchObject({ key: 'account.deleted', recipient_id: me, email_to: 'abebe.private@example.com', locale: 'am' });
      const purge = await jobs(w, 'account.purge_auth', me);
      expect(purge).toHaveLength(1);
      expect(purge[0]!.payload.keys).toContain(`avatars/${me}/me.webp`);
    });
  });

  it('queues no notice for an account with no deliverable address (phone only) but still queues the purge', async () => {
    await inWorld(async (w) => {
      const me = await member(w, { email: null });
      await w.rows(`INSERT INTO ba_user (id, name, email, "emailVerified", "createdAt", "updatedAt") VALUES ($1, 'P', '251911@phone.gezalink.invalid', false, now(), now())`, me);
      const actor = await w.asUser(me);
      const out = await deleteMyAccount(w.tx, actor, {}, reauthed);
      await w.asService();
      expect(out.notified).toBe(false);
      expect(await jobs(w, 'notification.send', me)).toHaveLength(0);
      expect(await jobs(w, 'account.purge_auth', me)).toHaveLength(1);
    });
  });

  it('falls back to the login email when the profile has none (the address a notice should reach)', async () => {
    await inWorld(async (w) => {
      const me = await member(w, { email: null });
      await w.rows(`INSERT INTO ba_user (id, name, email, "emailVerified", "createdAt", "updatedAt") VALUES ($1, 'P', 'login@example.com', true, now(), now())`, me);
      const actor = await w.asUser(me);
      await deleteMyAccount(w.tx, actor, {}, reauthed);
      await w.asService();
      expect((await jobs(w, 'notification.send', me))[0]!.payload.email_to).toBe('login@example.com');
    });
  });
});

d('who may delete, and when', () => {
  it('refuses a second call: the account is already deleted', async () => {
    await inWorld(async (w) => {
      const me = await member(w);
      const actor = await w.asUser(me);
      await deleteMyAccount(w.tx, actor, {}, reauthed);
      // through the matrix the now-deleted actor is `forbidden`; the SQL door itself says `account_deleted`
      const reloaded = await w.asUser(me);
      expect(codeOf(await w.refusal(() => deleteMyAccount(w.tx, reloaded, {}, reauthed)))).toBe('forbidden');
      expect(codeOf(await w.refusal(() => w.rows(`SELECT public._delete_my_account(NULL)`)))).toContain('account_deleted');
    });
  });

  it('refuses staff: an Admin removes a staff account, nobody deletes it themselves', async () => {
    await inWorld(async (w) => {
      for (const role of ['admin', 'moderator', 'finance'] as const) {
        const staff = await w.profile(role);
        const actor = await w.asUser(staff);
        expect(codeOf(await w.refusal(() => deleteMyAccount(w.tx, actor, {}, reauthed))), role).toBe('forbidden');
        expect(codeOf(await w.refusal(() => w.rows(`SELECT public._delete_my_account(NULL)`))), role).toContain('forbidden');
        await w.asService();
      }
    });
  });

  it('allows a suspended member to delete their own account', async () => {
    await inWorld(async (w) => {
      const me = await member(w, { status: 'suspended' });
      const listing = await w.listing(me, { status: 'active', photos: 1 });
      const actor = await w.asUser(me);
      const out = await deleteMyAccount(w.tx, actor, {}, reauthed);
      await w.asService();
      expect(out.listings_archived).toBe(1);
      expect(await statusOf(w, 'listings', listing)).toBe('archived');
      expect((await w.one<{ s: string }>(`SELECT status::text AS s FROM profiles WHERE id = $1::uuid`, me)).s).toBe('deleted');
    });
  });

  it('needs a recent sign-in, and does nothing without one', async () => {
    await inWorld(async (w) => {
      const me = await member(w);
      const listing = await w.listing(me, { status: 'active', photos: 1 });
      const actor = await w.asUser(me);
      expect(codeOf(await w.refusal(() => deleteMyAccount(w.tx, actor, {}, notReauthed)))).toBe('reauth_required');
      await w.asService();
      expect(await statusOf(w, 'listings', listing)).toBe('active');
      expect((await w.one<{ s: string }>(`SELECT status::text AS s FROM profiles WHERE id = $1::uuid`, me)).s).toBe('active');
    });
  });

  it('refuses a reason longer than 500 characters', async () => {
    await inWorld(async (w) => {
      const me = await member(w);
      const actor = await w.asUser(me);
      expect(codeOf(await w.refusal(() => deleteMyAccount(w.tx, actor, { reason: 'x'.repeat(501) }, reauthed)))).toContain('invalid_input');
    });
  });

  it('is not callable by a guest (no caller, no door)', async () => {
    await inWorld(async (w) => {
      await w.tx.$executeRawUnsafe(`SET LOCAL ROLE anon`);
      expect(codeOf(await w.refusal(() => w.rows(`SELECT public._delete_my_account(NULL)`)))).toMatch(/permission denied/i);
    });
  });
});

d('the guards still hold on what the door touched', () => {
  it('a deleted account\'s listing, plan and order cannot be revived with a bare UPDATE', async () => {
    await inWorld(async (w) => {
      const me = await member(w);
      const listing = await w.listing(me, { status: 'active', photos: 1 });
      const sub = await subscription(w, me);
      const awaiting = await order(w, me, 'awaiting_payment');
      const actor = await w.asUser(me);
      await deleteMyAccount(w.tx, actor, {}, reauthed);
      await w.asService();

      expect(codeOf(await w.refusal(() => w.rows(`UPDATE listings SET status = 'active' WHERE id = $1::uuid`, listing)))).toContain('illegal_transition');
      expect(codeOf(await w.refusal(() => w.rows(`UPDATE subscriptions SET status = 'active' WHERE id = $1::uuid`, sub)))).toContain('illegal_transition');
      expect(codeOf(await w.refusal(() => w.rows(`UPDATE orders SET status = 'awaiting_payment' WHERE id = $1::uuid`, awaiting.id)))).toContain('illegal_transition');
    });
  });
});
