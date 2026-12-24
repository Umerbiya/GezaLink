/**
 * S5.1: messaging against a real database, as the real roles (`authenticated` with the caller's claims, so row security, the SQL doors and the
 * guard trigger are all in play), every test rolled back. Needs `DATABASE_URL` pointed at a database built from the migrations through
 * `20261206100000_v2_messaging`.
 *
 * Proved here: a non-participant reads nothing, as the service (`conversation_not_found`) and as row security (no rows, no write grant); open
 * is idempotent, refuses the lister, staff, an unverified phone and a closed listing; send, edit and delete follow their five-minute window;
 * a blocked pair cannot message and the blocker's inbox hides the thread; the rate limits stop the 31st message and the 11th new thread; a thread
 * whose listing leaves stays readable and refuses sends, and opens again when the listing does; images are private, minted under the
 * thread and checked at send; a report opens the thread to a moderator once, audited, and closing it shuts the door; a suspended user reads but
 * cannot write; the guard graph; the push claim, the digest candidates and the account-deletion retention.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { assertTransitionGuarded, closeRolledBackTx, hasDatabase as hasDb, id as idOf, keep, openRolledBackTx, type Tx } from '../../../__tests__/db-harness';
import { codeOf, hasDatabase, inWorld, type World } from '../../../__tests__/module-harness';
import {
  blockUser,
  deleteMessage,
  editMessage,
  getConversation,
  getUnreadCount,
  hideMessage,
  listBlockedUsers,
  listConversations,
  listMessages,
  markRead,
  openConversation,
  reportMessage,
  requestAttachmentUpload,
  sendMessage,
  setArchived,
  setMuted,
  unblockUser,
} from '../conversations';
import { listReportedConversations, readReportedConversation, resolveReportedConversation } from '../moderation';
import { MESSAGE_MAX_ATTACHMENT_BYTES } from '../rules';
import { fakeDeps, scene, service } from './helpers';

const d = describe.skipIf(!hasDatabase);

async function open(w: World, s: { seeker: string; listing: string }, deps = fakeDeps()) {
  const actor = await w.asUser(s.seeker);
  return { actor, ...(await openConversation(w.tx, actor, { listing_id: s.listing }, deps)) };
}

async function say(w: World, who: string, conversation_id: string, body: string, deps = fakeDeps()) {
  const actor = await w.asUser(who);
  return sendMessage(w.tx, actor, { conversation_id, body }, deps);
}

async function refused<T>(w: World, fn: () => Promise<T>): Promise<string> {
  const code = await w.refusal(fn);
  expect(code, 'expected a refusal').not.toBeNull();
  return code!;
}

// ---------------------------------------------------------------------------------------------------------------------
// open
// ---------------------------------------------------------------------------------------------------------------------

d('openConversation', () => {
  it('opens a thread for the seeker and returns the same one the second time', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const first = await open(w, s);
      expect(first.created).toBe(true);
      const again = await open(w, s);
      expect(again).toMatchObject({ conversation_id: first.conversation_id, created: false });
      await w.asService();
      const rows = await w.rows(`SELECT 1 FROM conversation_participants WHERE conversation_id = $1::uuid`, first.conversation_id);
      expect(rows).toHaveLength(2);
    }));

  it('refuses the lister of the listing, staff, a missing listing and an unverified phone', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await w.asService();
      const mod = await w.profile('moderator');
      const unverified = await w.lister({ phone: false });

      const lister = await w.asUser(s.lister);
      expect(await refused(w, () => openConversation(w.tx, lister, { listing_id: s.listing }, fakeDeps()))).toBe('forbidden');
      const staff = await w.asUser(mod);
      expect(await refused(w, () => openConversation(w.tx, staff, { listing_id: s.listing }, fakeDeps()))).toBe('forbidden');
      const seeker = await w.asUser(s.seeker);
      expect(await refused(w, () => openConversation(w.tx, seeker, { listing_id: crypto.randomUUID() }, fakeDeps()))).toBe('listing_not_found');
      const nophone = await w.asUser(unverified);
      expect(await refused(w, () => openConversation(w.tx, nophone, { listing_id: s.listing }, fakeDeps()))).toBe('phone_not_verified');
    }));

  it('a listing that is not on the marketplace cannot start a thread, but an existing thread is returned', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const first = await open(w, s);
      await service(w, () => w.rows(`SELECT public._transition_listing($1::uuid, 'paused'::"ListingStatus")`, s.listing));
      const again = await open(w, s);
      expect(again).toMatchObject({ conversation_id: first.conversation_id, created: false });
      const paused = await scene(w, { listingStatus: 'paused' });
      const actor = await w.asUser(paused.seeker);
      expect(await refused(w, () => openConversation(w.tx, actor, { listing_id: paused.listing }, fakeDeps()))).toBe('listing_not_found');
    }));

  it('stops the 11th new thread of an hour and the 51st of a day, and does not count a thread that exists', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await w.asService();
      const listings: string[] = [];
      for (let i = 0; i < 12; i++) listings.push(await w.listing(s.lister, { status: 'active', photos: 3 }));
      const deps = fakeDeps();
      const actor = await w.asUser(s.seeker);
      for (let i = 0; i < 10; i++) await openConversation(w.tx, actor, { listing_id: listings[i]! }, deps);
      await openConversation(w.tx, actor, { listing_id: listings[0]! }, deps); // exists: free
      expect(await refused(w, () => openConversation(w.tx, actor, { listing_id: listings[10]! }, deps))).toBe('conversation_limit_reached');

      const day = fakeDeps({ allow: async (key) => !key.startsWith('chat:conv:d:') });
      expect(await refused(w, () => openConversation(w.tx, actor, { listing_id: listings[11]! }, day))).toBe('conversation_limit_reached');
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// who can read: the service and row security
// ---------------------------------------------------------------------------------------------------------------------

d('a person who is not in the thread', () => {
  it('reads nothing, as the service: every call is conversation_not_found, never forbidden', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { conversation_id } = await open(w, s);
      const sent = await say(w, s.seeker, conversation_id, 'Is this still available?');
      const stranger = await w.asUser(s.other);
      for (const fn of [
        () => getConversation(w.tx, stranger, { id: conversation_id }),
        () => listMessages(w.tx, stranger, { conversation_id }, fakeDeps()),
        () => sendMessage(w.tx, stranger, { conversation_id, body: 'hi' }, fakeDeps()),
        () => markRead(w.tx, stranger, { conversation_id }),
        () => setMuted(w.tx, stranger, { conversation_id, muted: true }),
        () => setArchived(w.tx, stranger, { conversation_id, archived: true }),
        () => requestAttachmentUpload(w.tx, stranger, { conversation_id, content_type: 'image/png', size_bytes: 10 }, fakeDeps()),
      ]) {
        expect(await refused(w, fn)).toBe('conversation_not_found');
      }
      for (const fn of [
        () => editMessage(w.tx, stranger, { message_id: sent.message.id, body: 'x' }, fakeDeps()),
        () => deleteMessage(w.tx, stranger, { message_id: sent.message.id }, fakeDeps()),
        () => hideMessage(w.tx, stranger, { message_id: sent.message.id }),
        () => reportMessage(w.tx, stranger, { message_id: sent.message.id, reason: 'spam' }),
      ]) {
        expect(await refused(w, fn)).toBe('message_not_found');
      }
      expect((await listConversations(w.tx, stranger)).items).toEqual([]);
    }));

  it('reads nothing, as row security: no row of the thread, and no write grant on any of its tables', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { conversation_id } = await open(w, s);
      await say(w, s.seeker, conversation_id, 'hello there');
      await w.asUser(s.other);
      for (const table of ['conversations', 'messages', 'conversation_participants', 'user_blocks', 'message_hides', 'message_reports']) {
        expect(await w.rows(`SELECT 1 FROM ${table}`), table).toHaveLength(0);
      }
      for (const sql of [
        `INSERT INTO messages (conversation_id, sender_id, kind, body) VALUES ('${conversation_id}', '${s.other}', 'text', 'x')`,
        `UPDATE messages SET body = 'x'`,
        `DELETE FROM messages`,
        `UPDATE conversations SET status = 'blocked'`,
        `INSERT INTO conversation_participants (conversation_id, profile_id) VALUES ('${conversation_id}', '${s.other}')`,
        `INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ('${s.other}', '${s.seeker}')`,
      ]) {
        expect(await w.refusal(() => w.rows(sql)), sql).toMatch(/permission denied/);
      }
      // the two participants do see it
      await w.asUser(s.seeker);
      expect((await w.rows(`SELECT 1 FROM messages`)).length).toBeGreaterThan(0);
    }));

  it('cannot reach the staff-only functions', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { conversation_id } = await open(w, s);
      await w.asUser(s.other);
      for (const sql of [
        `SELECT * FROM public._moderation_read_conversation('${conversation_id}')`,
        `SELECT * FROM public._moderation_reported_conversations()`,
        `SELECT public._resolve_conversation_reports('${conversation_id}', 'resolved')`,
        `SELECT public._message_push_claim('${conversation_id}', '${s.seeker}')`,
        `SELECT * FROM public._digest_candidates()`,
      ]) {
        expect(await w.refusal(() => w.rows(sql)), sql).toMatch(/forbidden|permission denied/);
      }
    }));

  it('staff cannot chat: the doors refuse a moderator whatever the service says', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { conversation_id } = await open(w, s);
      await w.asService();
      const mod = await w.profile('moderator');
      await w.asUser(mod);
      expect(await w.refusal(() => w.rows(`SELECT * FROM public._send_message('${conversation_id}'::uuid, 'hi')`))).toMatch(/forbidden/);
      expect(await w.refusal(() => w.rows(`SELECT * FROM public._open_conversation('${s.listing}'::uuid)`))).toMatch(/forbidden/);
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// send, read, edit, delete
// ---------------------------------------------------------------------------------------------------------------------

d('sending and reading', () => {
  it('both sides talk; unread counts, the read pointer and the header follow', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { conversation_id } = await open(w, s);
      await say(w, s.seeker, conversation_id, 'Is this still available?');
      const m2 = await say(w, s.seeker, conversation_id, 'Can I view it on Saturday?');

      const lister = await w.asUser(s.lister);
      expect((await getUnreadCount(w.tx, lister)).count).toBe(2);
      const inbox = await listConversations(w.tx, lister, { box: 'listings' });
      expect(inbox.items).toHaveLength(1);
      expect(inbox.items[0]).toMatchObject({ id: conversation_id, my_role: 'lister', unread_count: 2, can_send: true });
      const ref = await w.one<{ reference_number: string }>(`SELECT reference_number FROM public._listing_references(ARRAY[$1::uuid])`, s.listing);
      expect(inbox.items[0]!.listing.reference_number).toBe(ref.reference_number);
      expect((await getConversation(w.tx, lister, { id: conversation_id })).listing.reference_number).toBe(ref.reference_number);
      expect(inbox.items[0]!.last_message).toMatchObject({ body: 'Can I view it on Saturday?', kind: 'text' });
      expect((await listConversations(w.tx, lister, { box: 'buying' })).items).toHaveLength(0);

      await markRead(w.tx, lister, { conversation_id });
      expect((await getUnreadCount(w.tx, lister)).count).toBe(0);
      const reply = await say(w, s.lister, conversation_id, 'Yes, it is available.');

      const seeker = await w.asUser(s.seeker);
      const header = await getConversation(w.tx, seeker, { id: conversation_id });
      expect(header).toMatchObject({ my_role: 'seeker', unread_count: 1, status: 'open', can_send: true });
      expect(header.listing).toMatchObject({ id: s.listing, status: 'active' });
      expect(header.counterpart.id).toBe(s.lister);
      expect(JSON.stringify(header)).not.toMatch(/phone_number|"email"|\+251|09\d{8}/);
      // the lister has read up to their own reply (sending moves the sender's pointer), which is past the seeker's second message: that is the seeker's "seen" tick
      expect(header.counterpart_read_seq).toBe(reply.message.seq);
      expect(header.counterpart_read_seq).toBeGreaterThan(m2.message.seq);
      expect(header.read_seq).toBe(m2.message.seq);

      const page = await listMessages(w.tx, seeker, { conversation_id, limit: 2 }, fakeDeps());
      expect(page.items.map((m) => m.body)).toEqual(['Can I view it on Saturday?', 'Yes, it is available.']);
      expect(page.has_more).toBe(true);
      const older = await listMessages(w.tx, seeker, { conversation_id, before: page.items[0]!.id }, fakeDeps());
      expect(older.items.map((m) => m.body)).toEqual(['Is this still available?']);
      expect(older.has_more).toBe(false);
      expect(page.items.map((m) => m.mine)).toEqual([true, false]);
    }));

  it('a read pointer never moves back', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { conversation_id } = await open(w, s);
      const a = await say(w, s.seeker, conversation_id, 'one');
      const b = await say(w, s.seeker, conversation_id, 'two');
      const lister = await w.asUser(s.lister);
      expect((await markRead(w.tx, lister, { conversation_id, message_id: b.message.id })).last_read_message_id).toBe(b.message.id);
      expect((await markRead(w.tx, lister, { conversation_id, message_id: a.message.id })).last_read_message_id).toBe(b.message.id);
    }));

  it('a retried send with the same client_id is one message', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { conversation_id } = await open(w, s);
      const actor = await w.asUser(s.seeker);
      const client_id = crypto.randomUUID();
      const first = await sendMessage(w.tx, actor, { conversation_id, body: 'hello', client_id }, fakeDeps());
      const retry = await sendMessage(w.tx, actor, { conversation_id, body: 'hello', client_id }, fakeDeps());
      expect(first.created).toBe(true);
      expect(retry).toMatchObject({ created: false });
      expect(retry.message.id).toBe(first.message.id);
      expect((await listMessages(w.tx, actor, { conversation_id }, fakeDeps())).items).toHaveLength(1);
    }));

  it('cleans the text, refuses an empty or over-long one, and hints (never blocks) on a phone number or a payment request', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { conversation_id } = await open(w, s);
      const actor = await w.asUser(s.seeker);
      const dirty = await sendMessage(w.tx, actor, { conversation_id, body: '  <b>Hi</b>​ there\r\n\r\n\r\n\r\nCall 0911639555  ' }, fakeDeps());
      expect(dirty.message.body).toBe('Hi there\n\nCall 0911639555');
      expect(dirty.hint).toBe('phone');
      expect((await sendMessage(w.tx, actor, { conversation_id, body: 'Please send money first' }, fakeDeps())).hint).toBe('payment');
      expect((await sendMessage(w.tx, actor, { conversation_id, body: 'See you at 4' }, fakeDeps())).hint).toBeNull();
      expect(await refused(w, () => sendMessage(w.tx, actor, { conversation_id, body: '   ' }, fakeDeps()))).toBe('invalid_message');
      expect(await refused(w, () => sendMessage(w.tx, actor, { conversation_id, body: 'x'.repeat(2001) }, fakeDeps()))).toBe('message_too_long');
      expect((await sendMessage(w.tx, actor, { conversation_id, body: 'x'.repeat(2000) }, fakeDeps())).message.body).toHaveLength(2000);
    }));

  it('stops the 31st message of a minute', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { conversation_id } = await open(w, s);
      const actor = await w.asUser(s.seeker);
      const deps = fakeDeps();
      for (let i = 0; i < 30; i++) await sendMessage(w.tx, actor, { conversation_id, body: `m${i}` }, deps);
      expect(await refused(w, () => sendMessage(w.tx, actor, { conversation_id, body: 'one too many' }, deps))).toBe('rate_limited');
      // the limit is per person: the lister is not held up by the seeker's
      const lister = await w.asUser(s.lister);
      await sendMessage(w.tx, lister, { conversation_id, body: 'reply' }, deps);
    }));

  it('a sender needs a verified phone: losing it stops sends', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { conversation_id } = await open(w, s);
      await w.asService();
      await w.rows(`DELETE FROM verifications WHERE profile_id = $1::uuid AND kind = 'phone'`, s.seeker);
      const actor = await w.asUser(s.seeker);
      expect(await refused(w, () => sendMessage(w.tx, actor, { conversation_id, body: 'hi' }, fakeDeps()))).toBe('phone_not_verified');
    }));
});

d('edit, delete and hide', () => {
  it('edits and deletes within five minutes, only your own, and refuses after', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { conversation_id } = await open(w, s);
      const sent = await say(w, s.seeker, conversation_id, 'Is it furnished?');
      const seeker = await w.asUser(s.seeker);
      const edited = await editMessage(w.tx, seeker, { message_id: sent.message.id, body: 'Is it fully furnished?' }, fakeDeps());
      expect(edited.message).toMatchObject({ body: 'Is it fully furnished?', deleted: false });
      expect(edited.message.edited_at).not.toBeNull();

      const lister = await w.asUser(s.lister);
      expect(await refused(w, () => editMessage(w.tx, lister, { message_id: sent.message.id, body: 'hijack' }, fakeDeps()))).toBe('forbidden');
      expect(await refused(w, () => deleteMessage(w.tx, lister, { message_id: sent.message.id }, fakeDeps()))).toBe('forbidden');

      // six minutes later
      await w.asService();
      await w.rows(`UPDATE messages SET created_at = clock_timestamp() - interval '6 minutes' WHERE id = $1::uuid`, sent.message.id);
      await w.asUser(s.seeker);
      expect(await refused(w, () => editMessage(w.tx, seeker, { message_id: sent.message.id, body: 'late' }, fakeDeps()))).toBe('edit_window_closed');
      expect(await refused(w, () => deleteMessage(w.tx, seeker, { message_id: sent.message.id }, fakeDeps()))).toBe('delete_window_closed');

      // after the window the only thing left is to hide it from your own view
      await hideMessage(w.tx, seeker, { message_id: sent.message.id });
      expect((await listMessages(w.tx, seeker, { conversation_id }, fakeDeps())).items).toHaveLength(0);
      await w.asUser(s.lister);
      expect((await listMessages(w.tx, lister, { conversation_id }, fakeDeps())).items).toHaveLength(1);
    }));

  it('deleting leaves a tombstone with no body and no images, and removes the images from the bucket', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { conversation_id } = await open(w, s);
      const deps = fakeDeps();
      const actor = await w.asUser(s.seeker);
      const slot = await requestAttachmentUpload(w.tx, actor, { conversation_id, content_type: 'image/jpeg', size_bytes: 1000 }, deps);
      deps.uploaded.add(slot.key);
      const sent = await sendMessage(w.tx, actor, { conversation_id, body: 'the kitchen', attachment_keys: [slot.key] }, deps);
      expect(sent.message).toMatchObject({ kind: 'image', body: 'the kitchen' });
      expect(sent.message.attachments).toEqual([{ key: slot.key, url: `https://get.test/${slot.key}` }]);

      const out = await deleteMessage(w.tx, actor, { message_id: sent.message.id }, deps);
      expect(out.message).toMatchObject({ deleted: true, body: null, attachments: [] });
      expect(deps.deleted).toEqual([slot.key]);
      const lister = await w.asUser(s.lister);
      const page = await listMessages(w.tx, lister, { conversation_id }, deps);
      expect(page.items[0]).toMatchObject({ deleted: true, body: null, attachments: [] });
      expect((await getUnreadCount(w.tx, lister)).count).toBe(0);
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// attachments
// ---------------------------------------------------------------------------------------------------------------------

d('image attachments', () => {
  it('mints a key under the thread in the private prefix, and refuses a bad type or size', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { conversation_id } = await open(w, s);
      const actor = await w.asUser(s.seeker);
      const slot = await requestAttachmentUpload(w.tx, actor, { conversation_id, content_type: 'image/webp', size_bytes: 5_000_000 }, fakeDeps());
      expect(slot.key).toMatch(new RegExp(`^messages/${conversation_id}/[0-9a-f-]{36}\\.webp$`));
      expect(slot.upload_url).toBe(`https://put.test/${slot.key}`);
      expect(await refused(w, () => requestAttachmentUpload(w.tx, actor, { conversation_id, content_type: 'application/pdf', size_bytes: 10 }, fakeDeps()))).toBe('unsupported_format');
      expect(await refused(w, () => requestAttachmentUpload(w.tx, actor, { conversation_id, content_type: 'image/png', size_bytes: 11 * 1024 * 1024 }, fakeDeps()))).toBe('file_too_large');
    }));

  it('a send measures every image: one over the cap refuses the send and deletes that object only; an unreadable size is "not uploaded" (R2.3)', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const a = await open(w, s);
      const deps = fakeDeps();
      const actor = await w.asUser(s.seeker);
      const mk = () => `messages/${a.conversation_id}/${crypto.randomUUID()}.png`;
      const [small, big] = [mk(), mk()];
      deps.uploaded.add(small);
      deps.uploaded.add(big);
      deps.sizes.set(big, MESSAGE_MAX_ATTACHMENT_BYTES + 1);
      const send = (keys: string[], d = deps) => sendMessage(w.tx, actor, { conversation_id: a.conversation_id, attachment_keys: keys }, d);

      expect(await refused(w, () => send([small, big]))).toBe('file_too_large');
      expect(deps.deleted).toEqual([big]);

      deps.deleted.length = 0;
      expect(await refused(w, () => send([small], { ...deps, objectSize: async () => null }))).toBe('attachment_not_uploaded');
      expect(deps.deleted).toEqual([]);

      deps.sizes.set(big, MESSAGE_MAX_ATTACHMENT_BYTES);
      expect((await send([small, big])).message.kind).toBe('image');
    }));

  it('a send checks the keys: under this thread, up to five, uploaded', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const a = await open(w, s);
      const deps = fakeDeps();
      const actor = await w.asUser(s.seeker);
      const key = `messages/${a.conversation_id}/${crypto.randomUUID()}.png`;
      expect(await refused(w, () => sendMessage(w.tx, actor, { conversation_id: a.conversation_id, attachment_keys: [key] }, deps))).toBe('attachment_not_uploaded');
      deps.uploaded.add(key);
      expect((await sendMessage(w.tx, actor, { conversation_id: a.conversation_id, attachment_keys: [key] }, deps)).message.kind).toBe('image');

      const foreign = `messages/${crypto.randomUUID()}/${crypto.randomUUID()}.png`;
      deps.uploaded.add(foreign);
      expect(await refused(w, () => sendMessage(w.tx, actor, { conversation_id: a.conversation_id, attachment_keys: [foreign] }, deps))).toBe('invalid_attachment_key');
      const traversal = `messages/${a.conversation_id}/../${crypto.randomUUID()}.png`;
      expect(await refused(w, () => sendMessage(w.tx, actor, { conversation_id: a.conversation_id, attachment_keys: [traversal] }, deps))).toBe('invalid_attachment_key');
      const six = Array.from({ length: 6 }, () => `messages/${a.conversation_id}/${crypto.randomUUID()}.png`);
      expect(await refused(w, () => sendMessage(w.tx, actor, { conversation_id: a.conversation_id, attachment_keys: six }, deps))).toBe('too_many_attachments');
    }));

  it('the database refuses a key outside the thread even when the service is bypassed', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { conversation_id } = await open(w, s);
      await w.asUser(s.seeker);
      const code = await w.refusal(() =>
        w.rows(`SELECT * FROM public._send_message('${conversation_id}'::uuid, NULL, ARRAY['messages/${crypto.randomUUID()}/x.png'])`),
      );
      expect(code).toMatch(/invalid_attachment_key/);
    }));

  it('the keys are in the private bucket: no public prefix covers messages/', async () => {
    const { bucketForKey } = await import('../../../storage');
    expect(bucketForKey(`messages/${crypto.randomUUID()}/${crypto.randomUUID()}.jpg`)).toBe('docs');
  });
});

// ---------------------------------------------------------------------------------------------------------------------
// block
// ---------------------------------------------------------------------------------------------------------------------

d('block', () => {
  it('a blocked pair cannot message either way, the blocker no longer lists the thread, and an unblock opens it again', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { conversation_id } = await open(w, s);
      await say(w, s.seeker, conversation_id, 'hello');
      const lister = await w.asUser(s.lister);
      await blockUser(w.tx, lister, { user_id: s.seeker });
      await blockUser(w.tx, lister, { user_id: s.seeker }); // idempotent

      expect(await refused(w, () => sendMessage(w.tx, lister, { conversation_id, body: 'x' }, fakeDeps()))).toBe('conversation_blocked');
      const seeker = await w.asUser(s.seeker);
      expect(await refused(w, () => sendMessage(w.tx, seeker, { conversation_id, body: 'x' }, fakeDeps()))).toBe('conversation_blocked');
      expect(await refused(w, () => requestAttachmentUpload(w.tx, seeker, { conversation_id, content_type: 'image/png', size_bytes: 10 }, fakeDeps()))).toBe('conversation_blocked');
      // the blocked person still reads the thread, and sees it closed, but not why
      const header = await getConversation(w.tx, seeker, { id: conversation_id });
      expect(header).toMatchObject({ status: 'blocked', can_send: false });
      expect((await listConversations(w.tx, seeker)).items).toHaveLength(1);
      expect((await w.rows(`SELECT 1 FROM user_blocks`)), 'the blocked side cannot see the block row').toHaveLength(0);
      // the blocker's inbox hides it
      await w.asUser(s.lister);
      expect((await listConversations(w.tx, lister)).items).toHaveLength(0);
      expect((await listBlockedUsers(w.tx, lister)).items.map((b) => b.profile_id)).toEqual([s.seeker]);
      // nobody can open a new thread across the block
      await w.asService();
      const second = await w.listing(s.lister, { status: 'active', photos: 3 });
      const seeker2 = await w.asUser(s.seeker);
      expect(await refused(w, () => openConversation(w.tx, seeker2, { listing_id: second }, fakeDeps()))).toBe('conversation_blocked');

      await w.asUser(s.lister);
      await unblockUser(w.tx, lister, { user_id: s.seeker });
      await sendMessage(w.tx, lister, { conversation_id, body: 'back' }, fakeDeps());
      expect((await listConversations(w.tx, lister)).items).toHaveLength(1);
    }));

  it('the seeker can block the lister too, and nobody blocks themselves or staff-free air', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { conversation_id, actor } = await open(w, s);
      await say(w, s.seeker, conversation_id, 'hello');
      expect(await refused(w, () => blockUser(w.tx, actor, { user_id: s.seeker }))).toBe('cannot_block_self');
      expect(await refused(w, () => blockUser(w.tx, actor, { user_id: crypto.randomUUID() }))).toBe('profile_not_found');
      await blockUser(w.tx, actor, { user_id: s.lister });
      const lister = await w.asUser(s.lister);
      expect(await refused(w, () => sendMessage(w.tx, lister, { conversation_id, body: 'x' }, fakeDeps()))).toBe('conversation_blocked');
      await w.asService();
      const mod = await w.profile('moderator');
      const staff = await w.asUser(mod);
      expect(await refused(w, () => blockUser(w.tx, staff, { user_id: s.seeker }))).toBe('forbidden');
    }));

  it('a block reaches every thread of the pair, whichever listing it is about', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await w.asService();
      const second = await w.listing(s.lister, { status: 'active', photos: 3 });
      const a = await open(w, s);
      const seeker = await w.asUser(s.seeker);
      const b = await openConversation(w.tx, seeker, { listing_id: second }, fakeDeps());
      const lister = await w.asUser(s.lister);
      await blockUser(w.tx, lister, { user_id: s.seeker });
      await w.asService();
      const rows = await w.rows<{ status: string }>(`SELECT status::text FROM conversations WHERE id = ANY($1::uuid[])`, [a.conversation_id, b.conversation_id]);
      expect(rows.map((r) => r.status)).toEqual(['blocked', 'blocked']);
      expect(await w.one<{ blocked: boolean }>(`SELECT public._pair_blocked($1::uuid, $2::uuid) AS blocked`, s.seeker, s.lister)).toEqual({ blocked: true });
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// the listing leaves
// ---------------------------------------------------------------------------------------------------------------------

d('a listing that is no longer available', () => {
  it('keeps the thread readable, refuses further sends, says so in the thread, and opens again with the listing', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { conversation_id } = await open(w, s);
      await say(w, s.seeker, conversation_id, 'Interested');
      await service(w, () => w.rows(`SELECT public._transition_listing($1::uuid, 'paused'::"ListingStatus")`, s.listing));

      const seeker = await w.asUser(s.seeker);
      const header = await getConversation(w.tx, seeker, { id: conversation_id });
      expect(header).toMatchObject({ status: 'closed', closed_reason: 'paused', can_send: false });
      const page = await listMessages(w.tx, seeker, { conversation_id }, fakeDeps());
      expect(page.items.map((m) => m.body ?? m.system_code)).toEqual(['Interested', 'listing_unavailable']);
      expect(page.items[1]).toMatchObject({ kind: 'system', sender_id: null, system_vars: { reason: 'paused' } });
      expect(await refused(w, () => sendMessage(w.tx, seeker, { conversation_id, body: 'still there?' }, fakeDeps()))).toBe('conversation_closed');
      const lister = await w.asUser(s.lister);
      expect(await refused(w, () => sendMessage(w.tx, lister, { conversation_id, body: 'x' }, fakeDeps()))).toBe('conversation_closed');
      expect(await refused(w, () => requestAttachmentUpload(w.tx, seeker, { conversation_id, content_type: 'image/png', size_bytes: 10 }, fakeDeps()))).toBe('conversation_closed');
      // marking read, archiving and reading all still work
      await markRead(w.tx, lister, { conversation_id });
      await setArchived(w.tx, lister, { conversation_id, archived: true });
      // a system line is not an unread message
      expect((await getUnreadCount(w.tx, seeker)).count).toBe(0);

      await service(w, () => w.rows(`SELECT public._transition_listing($1::uuid, 'active'::"ListingStatus")`, s.listing));
      await w.asUser(s.seeker);
      expect((await getConversation(w.tx, seeker, { id: conversation_id })).status).toBe('open');
      await sendMessage(w.tx, seeker, { conversation_id, body: 'thanks' }, fakeDeps());
      const after = await listMessages(w.tx, seeker, { conversation_id }, fakeDeps());
      expect(after.items.map((m) => m.body ?? m.system_code)).toEqual(['Interested', 'listing_unavailable', 'listing_available', 'thanks']);
    }));

  it('a listing that is rented, or removed, closes it with that reason; blocked wins over closed', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { conversation_id } = await open(w, s);
      await say(w, s.seeker, conversation_id, 'hi');
      await service(w, () => w.rows(`SELECT public._transition_listing($1::uuid, 'rented'::"ListingStatus")`, s.listing));
      const seeker = await w.asUser(s.seeker);
      expect((await getConversation(w.tx, seeker, { id: conversation_id })).closed_reason).toBe('rented');
      const lister = await w.asUser(s.lister);
      await blockUser(w.tx, lister, { user_id: s.seeker });
      expect((await getConversation(w.tx, seeker, { id: conversation_id })).status).toBe('blocked');
      await unblockUser(w.tx, lister, { user_id: s.seeker });
      expect((await getConversation(w.tx, seeker, { id: conversation_id })).status).toBe('closed');
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// archive, mute, suspended
// ---------------------------------------------------------------------------------------------------------------------

d('archive, mute and a suspended account', () => {
  it('archive moves a thread to its own box until the other side writes; mute keeps it out of the badge', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { conversation_id } = await open(w, s);
      await say(w, s.seeker, conversation_id, 'hi');
      const lister = await w.asUser(s.lister);
      expect((await getUnreadCount(w.tx, lister)).count).toBe(1);
      expect(await setMuted(w.tx, lister, { conversation_id, muted: true })).toEqual({ archived: false, muted: true });
      expect((await getUnreadCount(w.tx, lister)).count).toBe(0);
      await setMuted(w.tx, lister, { conversation_id, muted: false });
      await setArchived(w.tx, lister, { conversation_id, archived: true });
      expect((await listConversations(w.tx, lister)).items).toHaveLength(0);
      expect((await listConversations(w.tx, lister, { box: 'archived' })).items).toHaveLength(1);
      await say(w, s.seeker, conversation_id, 'ping');
      await w.asUser(s.lister);
      expect((await listConversations(w.tx, lister)).items).toHaveLength(1);
    }));

  it('the inbox searches the listing title and the other person, and pages', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      await w.asService();
      const second = await w.listing(s.lister, { status: 'active', photos: 3, title: 'Studio near Meskel Square' });
      const a = await open(w, s);
      await say(w, s.seeker, a.conversation_id, 'one');
      const seeker = await w.asUser(s.seeker);
      const b = await openConversation(w.tx, seeker, { listing_id: second }, fakeDeps());
      await say(w, s.seeker, b.conversation_id, 'two');
      await w.asUser(s.seeker);
      expect((await listConversations(w.tx, seeker, { q: 'meskel' })).items.map((c) => c.id)).toEqual([b.conversation_id]);
      expect((await listConversations(w.tx, seeker, { q: '100%' })).items).toHaveLength(0);
      const page = await listConversations(w.tx, seeker, { limit: 1 });
      expect(page.items.map((c) => c.id)).toEqual([b.conversation_id]);
      const next = await listConversations(w.tx, seeker, { limit: 1, before: page.next_before! });
      expect(next.items.map((c) => c.id)).toEqual([a.conversation_id]);
    }));

  it('a suspended user still reads their threads but every write is account_suspended', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { conversation_id } = await open(w, s);
      const sent = await say(w, s.lister, conversation_id, 'welcome');
      await w.asService();
      await w.rows(`UPDATE profiles SET status = 'suspended' WHERE id = $1::uuid`, s.seeker);
      const seeker = await w.asUser(s.seeker);
      expect((await listMessages(w.tx, seeker, { conversation_id }, fakeDeps())).items).toHaveLength(1);
      expect((await getConversation(w.tx, seeker, { id: conversation_id })).id).toBe(conversation_id);
      expect((await listConversations(w.tx, seeker)).items).toHaveLength(1);
      for (const fn of [
        () => sendMessage(w.tx, seeker, { conversation_id, body: 'x' }, fakeDeps()),
        () => markRead(w.tx, seeker, { conversation_id }),
        () => hideMessage(w.tx, seeker, { message_id: sent.message.id }),
        () => blockUser(w.tx, seeker, { user_id: s.lister }),
        () => reportMessage(w.tx, seeker, { message_id: sent.message.id, reason: 'spam' }),
      ]) {
        expect(await refused(w, fn)).toBe('account_suspended');
      }
      // the doors hold the same line without the service
      expect(await w.refusal(() => w.rows(`SELECT * FROM public._send_message('${conversation_id}'::uuid, 'x')`))).toMatch(/account_suspended/);
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// report and the moderator
// ---------------------------------------------------------------------------------------------------------------------

d('report and the moderator\'s window', () => {
  async function reported(w: World) {
    const s = await scene(w);
    const { conversation_id } = await open(w, s);
    const bad = await say(w, s.seeker, conversation_id, 'Send money to my account 1000123456789');
    await say(w, s.lister, conversation_id, 'No.');
    const lister = await w.asUser(s.lister);
    const { report_id } = await reportMessage(w.tx, lister, { message_id: bad.message.id, reason: 'scam', note: 'asks for money' });
    await w.asService();
    const mod = await w.profile('moderator');
    return { s, conversation_id, bad, report_id, mod };
  }

  it('a moderator reads only a thread with an open report, every read is audited, and closing the report shuts the door', () =>
    inWorld(async (w) => {
      const { s, conversation_id, mod } = await reported(w);
      const calm = await open(w, { seeker: s.other, listing: s.listing });
      await say(w, s.other, calm.conversation_id, 'a private chat nobody reported');

      const moderator = await w.asUser(mod);
      const queue = await listReportedConversations(w.tx, moderator);
      expect(queue.items).toHaveLength(1);
      expect(queue.items[0]).toMatchObject({ conversation_id, open_reports: 1, reasons: ['scam'] });
      expect(JSON.stringify(queue)).not.toMatch(/money/);

      expect(await refused(w, () => readReportedConversation(w.tx, moderator, { conversation_id: calm.conversation_id }, fakeDeps()))).toBe('forbidden');
      const read = await readReportedConversation(w.tx, moderator, { conversation_id }, fakeDeps());
      expect(read.items.map((m) => m.body)).toEqual(['No.', 'Send money to my account 1000123456789']);
      expect(read.items.map((m) => m.reported)).toEqual([false, true]);

      await w.asService();
      const audit = await w.rows<{ action: string; actor_id: string }>(
        `SELECT action, actor_id FROM audit_logs WHERE entity_type = 'conversation' AND entity_id = $1::uuid ORDER BY created_at, action DESC`, conversation_id); // same transaction, so the same created_at: the tiebreaker keeps it deterministic (it failed intermittently in the R5.3 re-run)
      expect(audit.map((a) => a.action)).toEqual(['message_reported', 'conversation_read_by_staff']);
      expect(audit[1]!.actor_id).toBe(mod);
      const none = await w.rows(`SELECT 1 FROM audit_logs WHERE entity_id = $1::uuid`, calm.conversation_id);
      expect(none).toHaveLength(0);

      await w.asUser(mod);
      expect(await resolveReportedConversation(w.tx, moderator, { conversation_id, outcome: 'resolved', note: 'warned' })).toEqual({ closed: 1 });
      expect(await refused(w, () => readReportedConversation(w.tx, moderator, { conversation_id }, fakeDeps()))).toBe('forbidden');
      expect((await listReportedConversations(w.tx, moderator)).items).toHaveLength(0);
      expect(await refused(w, () => resolveReportedConversation(w.tx, moderator, { conversation_id, outcome: 'resolved' }))).toBe('not_found');
    }));

  it('the reported text survives a delete, and its images are not removed from the bucket', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { conversation_id } = await open(w, s);
      const deps = fakeDeps();
      const seeker = await w.asUser(s.seeker);
      const slot = await requestAttachmentUpload(w.tx, seeker, { conversation_id, content_type: 'image/png', size_bytes: 10 }, deps);
      deps.uploaded.add(slot.key);
      const sent = await sendMessage(w.tx, seeker, { conversation_id, body: 'pay here', attachment_keys: [slot.key] }, deps);
      const lister = await w.asUser(s.lister);
      await reportMessage(w.tx, lister, { message_id: sent.message.id, reason: 'scam' });
      await w.asUser(s.seeker);
      await deleteMessage(w.tx, seeker, { message_id: sent.message.id }, deps);
      expect(deps.deleted).toEqual([]);

      await w.asService();
      const mod = await w.profile('admin');
      const admin = await w.asUser(mod);
      const read = await readReportedConversation(w.tx, admin, { conversation_id }, deps);
      expect(read.items[0]).toMatchObject({ body: 'pay here', deleted: true, reported: true });
      expect(read.items[0]!.attachments).toEqual([{ key: slot.key, url: `https://get.test/${slot.key}` }]);
    }));

  it('refuses a report of your own message, a system line, a bad reason, and a second report is the first', () =>
    inWorld(async (w) => {
      const { s, bad, report_id } = await reported(w);
      const seeker = await w.asUser(s.seeker);
      expect(await refused(w, () => reportMessage(w.tx, seeker, { message_id: bad.message.id, reason: 'spam' }))).toBe('cannot_report_own_message');
      const lister = await w.asUser(s.lister);
      expect(await refused(w, () => reportMessage(w.tx, lister, { message_id: bad.message.id, reason: 'nonsense' as never }))).toBe('invalid_reason');
      expect((await reportMessage(w.tx, lister, { message_id: bad.message.id, reason: 'scam' })).report_id).toBe(report_id);
    }));

  it('finance and users cannot reach the window', () =>
    inWorld(async (w) => {
      const { s, conversation_id } = await reported(w);
      await w.asService();
      const fin = await w.profile('finance');
      const finance = await w.asUser(fin);
      expect(await refused(w, () => listReportedConversations(w.tx, finance))).toBe('forbidden');
      expect(await refused(w, () => readReportedConversation(w.tx, finance, { conversation_id }, fakeDeps()))).toBe('forbidden');
      const user = await w.asUser(s.other);
      expect(await refused(w, () => listReportedConversations(w.tx, user))).toBe('forbidden');
      expect(await refused(w, () => resolveReportedConversation(w.tx, user, { conversation_id, outcome: 'dismissed' }))).toBe('forbidden');
      // and not around the service either
      expect(await w.refusal(() => w.rows(`SELECT * FROM public._moderation_read_conversation('${conversation_id}')`))).toMatch(/forbidden/);
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// push claim, digest, retention
// ---------------------------------------------------------------------------------------------------------------------

d('push, digest and retention (service role)', () => {
  it('the push claim is one per thread per recipient per window, and never for a muted thread', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { conversation_id } = await open(w, s);
      await say(w, s.seeker, conversation_id, 'hi');
      await w.asService();
      const claim = () => w.one<{ ok: boolean }>(`SELECT public._message_push_claim($1::uuid, $2::uuid) AS ok`, conversation_id, s.lister);
      expect((await claim()).ok).toBe(true);
      expect((await claim()).ok).toBe(false);
      await w.rows(`UPDATE conversation_participants SET last_push_at = clock_timestamp() - interval '3 minutes' WHERE conversation_id = $1::uuid AND profile_id = $2::uuid`, conversation_id, s.lister);
      expect((await claim()).ok).toBe(true);
      await w.rows(`UPDATE conversation_participants SET muted = true, last_push_at = NULL WHERE conversation_id = $1::uuid AND profile_id = $2::uuid`, conversation_id, s.lister);
      expect((await claim()).ok).toBe(false);
    }));

  it('a send queues exactly one push job for the other side, not for system lines', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { conversation_id } = await open(w, s);
      const sent = await say(w, s.seeker, conversation_id, 'hi');
      await service(w, () => w.rows(`SELECT public._transition_listing($1::uuid, 'paused'::"ListingStatus")`, s.listing));
      const jobs = await w.rows<{ payload: { message_id: string; recipient_id: string } }>(
        `SELECT payload FROM job_outbox WHERE kind = 'message.push' AND payload ->> 'conversation_id' = $1`, conversation_id);
      expect(jobs).toHaveLength(1);
      expect(jobs[0]!.payload).toMatchObject({ message_id: sent.message.id, recipient_id: s.lister });
    }));

  it('the digest candidates are unread messages older than 12 hours, once', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { conversation_id } = await open(w, s);
      const sent = await say(w, s.seeker, conversation_id, 'hello?');
      await w.asService();
      await w.rows(`UPDATE profiles SET email = 'lister@example.com' WHERE id = $1::uuid`, s.lister);
      const candidates = () => w.rows<{ recipient_id: string; unread_count: number; newest_seq: bigint; conversation_id: string }>(
        `SELECT * FROM public._digest_candidates() WHERE conversation_id = $1::uuid`, conversation_id);
      expect(await candidates(), 'too fresh').toHaveLength(0);
      await w.rows(`UPDATE messages SET created_at = clock_timestamp() - interval '13 hours' WHERE id = $1::uuid`, sent.message.id);
      const rows = await candidates();
      expect(rows).toHaveLength(1);
      expect(rows[0]).toMatchObject({ recipient_id: s.lister, unread_count: 1 });
      await w.rows(`SELECT public._mark_digest_sent($1::jsonb)`, JSON.stringify([{ conversation_id, profile_id: s.lister, through_seq: Number(rows[0]!.newest_seq) }]));
      expect(await candidates(), 'counted once').toHaveLength(0);
      // a read, a mute and a block each take a thread out
      await w.rows(`UPDATE conversation_participants SET digest_through_seq = 0 WHERE conversation_id = $1::uuid`, conversation_id);
      await w.rows(`UPDATE conversation_participants SET muted = true WHERE conversation_id = $1::uuid AND profile_id = $2::uuid`, conversation_id, s.lister);
      expect(await candidates(), 'muted').toHaveLength(0);
      await w.rows(`UPDATE conversation_participants SET muted = false, last_read_message_id = $2::uuid WHERE conversation_id = $1::uuid AND profile_id = $3::uuid`, conversation_id, sent.message.id, s.lister);
      expect(await candidates(), 'read').toHaveLength(0);
    }));

  it('a deleted account\'s messages are soft-deleted at once and purged after 90 days, with their image keys handed to the cron first', () =>
    inWorld(async (w) => {
      const s = await scene(w);
      const { conversation_id } = await open(w, s);
      const deps = fakeDeps();
      const seeker = await w.asUser(s.seeker);
      const slot = await requestAttachmentUpload(w.tx, seeker, { conversation_id, content_type: 'image/png', size_bytes: 10 }, deps);
      deps.uploaded.add(slot.key);
      await sendMessage(w.tx, seeker, { conversation_id, body: 'secret', attachment_keys: [slot.key] }, deps);
      await say(w, s.lister, conversation_id, 'the lister\'s own message stays');

      await w.asService();
      await w.rows(`UPDATE profiles SET status = 'deleted' WHERE id = $1::uuid`, s.seeker);
      const lister = await w.asUser(s.lister);
      const page = await listMessages(w.tx, lister, { conversation_id }, deps);
      expect(page.items.map((m) => [m.deleted, m.body])).toEqual([[true, null], [false, "the lister's own message stays"]]);

      await w.asService();
      expect(await w.rows(`SELECT * FROM public._messages_due_for_purge()`), 'not yet').toHaveLength(0);
      await w.rows(`UPDATE messages SET deleted_at = clock_timestamp() - interval '91 days' WHERE sender_id = $1::uuid`, s.seeker);
      const due = await w.rows<{ message_id: string; attachment_keys: string[] }>(`SELECT * FROM public._messages_due_for_purge()`);
      expect(due).toHaveLength(1);
      expect(due[0]!.attachment_keys).toEqual([slot.key]);
      expect(await w.one<{ n: number }>(`SELECT public._purge_messages($1::uuid[]) AS n`, [due[0]!.message_id])).toEqual({ n: 1 });
      expect(await w.rows(`SELECT 1 FROM messages WHERE sender_id = $1::uuid`, s.seeker)).toHaveLength(0);
      expect(await w.rows(`SELECT 1 FROM messages WHERE sender_id = $1::uuid`, s.lister)).toHaveLength(1);
    }));

  it('the realtime triggers exist on messages, participants and conversations', () =>
    inWorld(async (w) => {
      await w.asService();
      const t = await w.rows<{ tgname: string }>(
        `SELECT tgname FROM pg_trigger WHERE NOT tgisinternal AND tgname IN ('trg_notify_message', 'trg_notify_participant', 'trg_notify_conversation', 'trg_conversations_follow_listing', 'trg_messages_follow_account') ORDER BY 1`);
      expect(t.map((r) => r.tgname)).toHaveLength(5);
    }));
});

// ---------------------------------------------------------------------------------------------------------------------
// the status guard
// ---------------------------------------------------------------------------------------------------------------------

describe.skipIf(!hasDb)('conversation status guard (S0.4 assertTransitionGuarded)', () => {
  let tx: Tx;
  let n = 0;
  let lister: string;
  let seeker: string;
  let listing: string;

  beforeAll(async () => {
    tx = await openRolledBackTx();
    await keep(tx, async () => {
      lister = await idOf(tx, `INSERT INTO profiles (id, full_name, role) VALUES (gen_random_uuid(), 'T guard lister', 'user') RETURNING id`);
      seeker = await idOf(tx, `INSERT INTO profiles (id, full_name, role) VALUES (gen_random_uuid(), 'T guard seeker', 'user') RETURNING id`);
      const city = await idOf(tx, `INSERT INTO cities (name) VALUES ('T guard city ' || gen_random_uuid()) RETURNING id`);
      const sub = await idOf(tx, `INSERT INTO sub_cities (city_id, name) VALUES ($1::uuid, 'T') RETURNING id`, [city]);
      listing = await idOf(
        tx,
        `INSERT INTO listings (title, price, property_type, purpose, sub_city_id, owner_id, status, updated_at) VALUES ('T guard listing', 1, 'apartment', 'rent', $1::uuid, $2::uuid, 'draft', now()) RETURNING id`,
        [sub, lister],
      );
    });
  });
  afterAll(() => closeRolledBackTx(tx));

  // one row per probe: the unique (listing, seeker) pair needs a fresh seeker each time
  const rowIn = async (from: string) => {
    const s = await idOf(tx, `INSERT INTO profiles (id, full_name, role) VALUES (gen_random_uuid(), $1, 'user') RETURNING id`, [`T guard seeker ${n++}`]);
    return idOf(tx, `INSERT INTO conversations (listing_id, seeker_id, lister_id, status) VALUES ($1::uuid, $2::uuid, $3::uuid, $4::"ConversationStatus") RETURNING id`, [listing, s, lister, from]);
  };

  it.each([
    ['open', 'closed'],
    ['closed', 'open'],
    ['open', 'blocked'],
    ['blocked', 'open'],
    ['closed', 'blocked'],
    ['blocked', 'closed'],
  ])('conversation: %s -> %s is on the graph, and only under the door flag', async (from, to) => {
    await assertTransitionGuarded(tx, 'conversations', from, to, rowIn);
  });

  it('the graph is exactly the six edges, in enforce mode, and a bare status write is refused', async () => {
    const { rows } = await tx.query<{ f: string; t: string }>(`SELECT from_status AS f, to_status AS t FROM workflow_transitions WHERE entity = 'conversation' ORDER BY 1, 2`);
    expect(rows).toHaveLength(6);
    const { rows: mode } = await tx.query<{ mode: string }>(`SELECT mode FROM workflow_guard_mode WHERE entity = 'conversation'`);
    expect(mode).toEqual([{ mode: 'enforce' }]);
    const rid = await rowIn('open');
    await tx.query('SAVEPOINT bare');
    await expect(tx.query(`UPDATE conversations SET status = 'closed' WHERE id = $1::uuid`, [rid])).rejects.toThrow(/illegal_transition/);
    await tx.query('ROLLBACK TO SAVEPOINT bare');
  });
});

export { codeOf };
