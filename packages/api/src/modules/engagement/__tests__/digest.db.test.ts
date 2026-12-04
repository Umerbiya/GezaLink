/**
 * S5.1: the `message-digest` cron against a real database (the transaction is the rolled-back one of the module harness, as the service
 * role): one email per person for chat unread 12 hours, counted once, none for a person who switched the category off, a muted thread or a
 * system line; and the 90-day purge, images first.
 */
import { describe, expect, it } from 'vitest';

import { processMessageDigestCron, type MessageDigestDeps } from '../../../cron/message-digest';
import { send } from '../../notifications/send';
import { hasDatabase, inWorld, type World } from '../../../__tests__/module-harness';
import { sendMessage } from '../conversations';
import { fakeDeps, scene } from './helpers';

const d = describe.skipIf(!hasDatabase);

function cronDeps(w: World, over: Partial<MessageDigestDeps> & { failEmail?: () => boolean } = {}) {
  const sent: Array<{ to: string; subject: string; text: string }> = [];
  const removed: string[][] = [];
  const { failEmail, ...rest } = over;
  const deps: MessageDigestDeps = {
    db: w.tx,
    // the real `notifications.send` (templates table, preferences, log rows) over the rolled-back transaction, with the transports faked
    notify: (recipientId, vars, opts) =>
      send(
        {
          db: w.tx as never,
          push: async () => {},
          email: async (m) => {
            if (failEmail?.()) throw new Error('smtp down');
            sent.push({ to: m.to, subject: m.subject, text: m.text });
          },
          origin: () => 'https://gezalink.test',
        },
        'message.digest',
        recipientId,
        vars,
        opts,
      ),
    docsConfigured: () => false,
    removeObjects: async (keys) => {
      removed.push(keys);
    },
    ...rest,
  };
  return { deps, sent, removed };
}

/** A thread with one message from the seeker, 13 hours old, to a lister with an email. */
async function stale(w: World, email = 'lister@example.com') {
  const s = await scene(w);
  const seeker = await w.asUser(s.seeker);
  const { openConversation } = await import('../conversations');
  const { conversation_id } = await openConversation(w.tx, seeker, { listing_id: s.listing }, fakeDeps());
  const sent = await sendMessage(w.tx, seeker, { conversation_id, body: 'Is it still available?' }, fakeDeps());
  await w.asService();
  await w.rows(`UPDATE profiles SET email = $2 WHERE id = $1::uuid`, s.lister, email);
  await w.rows(`UPDATE messages SET created_at = clock_timestamp() - interval '13 hours' WHERE id = $1::uuid`, sent.message.id);
  return { s, conversation_id, message: sent.message };
}

d('processMessageDigestCron', () => {
  it('emails the person with unread messages older than 12 hours, once', () =>
    inWorld(async (w) => {
      const { s, conversation_id } = await stale(w);
      const { deps, sent } = cronDeps(w);
      const first = await processMessageDigestCron(new Date(), deps);
      expect(first).toMatchObject({ emailed: 1, failed: 0, skippedByPreference: 0 });
      const mine = sent.filter((m) => m.to === 'lister@example.com');
      expect(mine).toHaveLength(1);
      expect(mine[0]!.subject).toBe('You have 1 unread message on Gezalink');
      expect(mine[0]!.text).toContain('about A two bedroom apartment in Bole: 1 unread message');
      expect(mine[0]!.text).toContain(`https://gezalink.test/en/inbox/${conversation_id}`);
      expect(mine[0]!.text).not.toMatch(/!/);
      void s;
      const second = await processMessageDigestCron(new Date(), deps);
      expect(second.emailed, 'the same messages are not counted twice').toBe(0);
    }));

  it('writes in the recipient\'s language', () =>
    inWorld(async (w) => {
      const { s } = await stale(w);
      await w.asService();
      await w.rows(`UPDATE profiles SET notification_prefs = '{"locale":"am"}'::jsonb WHERE id = $1::uuid`, s.lister);
      const { deps, sent } = cronDeps(w);
      await processMessageDigestCron(new Date(), deps);
      expect(sent[0]!.subject).toMatch(/Gezalink/);
      expect(sent[0]!.subject).not.toMatch(/unread/);
      expect(sent[0]!.text).toContain('/am/inbox/');
    }));

  it('sends nothing to a person who switched messages email off, and does not look at them again', () =>
    inWorld(async (w) => {
      const { s } = await stale(w);
      await w.asService();
      await w.rows(`INSERT INTO notification_preferences (profile_id, category, channel, enabled) VALUES ($1::uuid, 'messages', 'email', false)`, s.lister);
      const { deps, sent } = cronDeps(w);
      const first = await processMessageDigestCron(new Date(), deps);
      expect(first).toMatchObject({ emailed: 0, skippedByPreference: 1 });
      expect(sent).toEqual([]);
      expect((await processMessageDigestCron(new Date(), deps)).skippedByPreference).toBe(0);
    }));

  it('a failed send leaves the messages for the next run', () =>
    inWorld(async (w) => {
      await stale(w);
      let fail = true;
      const { deps } = cronDeps(w, { failEmail: () => fail });
      const origError = console.error;
      console.error = () => {};
      try {
        expect(await processMessageDigestCron(new Date(), deps)).toMatchObject({ emailed: 0, failed: 1 });
      } finally {
        console.error = origError;
      }
      fail = false;
      expect(await processMessageDigestCron(new Date(), deps)).toMatchObject({ emailed: 1, failed: 0 });
    }));

  it('ignores a phone-only account (its address is synthetic) and a message the person already read', () =>
    inWorld(async (w) => {
      const a = await stale(w, '251911000000@phone.gezalink.invalid');
      const { deps, sent } = cronDeps(w);
      expect((await processMessageDigestCron(new Date(), deps)).recipients).toBe(0);
      await w.asService();
      await w.rows(`UPDATE profiles SET email = 'real@example.com' WHERE id = $1::uuid`, a.s.lister);
      await w.rows(`UPDATE conversation_participants SET last_read_message_id = $2::uuid WHERE conversation_id = $1::uuid AND profile_id = $3::uuid`, a.conversation_id, a.message.id, a.s.lister);
      expect((await processMessageDigestCron(new Date(), deps)).recipients).toBe(0);
      expect(sent).toEqual([]);
    }));

  it('purges the messages of an account deleted 90 days ago: the images first, then the rows', () =>
    inWorld(async (w) => {
      const { s, conversation_id } = await stale(w);
      await w.asService();
      const key = `messages/${conversation_id}/${crypto.randomUUID()}.png`;
      await w.rows(
        `INSERT INTO messages (conversation_id, sender_id, kind, attachment_keys) VALUES ($1::uuid, $2::uuid, 'image', ARRAY[$3]::text[])`,
        conversation_id, s.seeker, key,
      );
      await w.rows(`UPDATE profiles SET status = 'deleted' WHERE id = $1::uuid`, s.seeker);
      await w.rows(`UPDATE messages SET deleted_at = clock_timestamp() - interval '91 days' WHERE sender_id = $1::uuid`, s.seeker);

      const none = cronDeps(w);
      expect((await processMessageDigestCron(new Date(), none.deps)).purgeSkipped).toBe('private bucket not configured');
      expect(await w.rows(`SELECT 1 FROM messages WHERE sender_id = $1::uuid`, s.seeker)).toHaveLength(2);

      const { deps, removed } = cronDeps(w, { docsConfigured: () => true });
      expect(await processMessageDigestCron(new Date(), deps)).toMatchObject({ purged: 2, purgeSkipped: null });
      expect(removed).toEqual([[key]]);
      expect(await w.rows(`SELECT 1 FROM messages WHERE sender_id = $1::uuid`, s.seeker)).toHaveLength(0);

      // a bucket failure keeps the rows for the next run
      await w.asService();
      const { s: s2 } = await stale(w, 'two@example.com');
      await w.rows(`UPDATE profiles SET status = 'deleted' WHERE id = $1::uuid`, s2.seeker);
      await w.rows(`UPDATE messages SET deleted_at = clock_timestamp() - interval '91 days' WHERE sender_id = $1::uuid`, s2.seeker);
      const keyed = await w.one<{ id: string }>(`SELECT id FROM conversations WHERE seeker_id = $1::uuid`, s2.seeker);
      await w.rows(`UPDATE messages SET attachment_keys = ARRAY['messages/${keyed.id}/x.png'] WHERE sender_id = $1::uuid`, s2.seeker);
      const broken = cronDeps(w, {
        docsConfigured: () => true,
        removeObjects: async () => {
          throw new Error('r2 down');
        },
      });
      const origError = console.error;
      console.error = () => {};
      try {
        expect((await processMessageDigestCron(new Date(), broken.deps)).purgeSkipped).toBe('purge failed; retried next run');
      } finally {
        console.error = origError;
      }
      expect(await w.rows(`SELECT 1 FROM messages WHERE sender_id = $1::uuid`, s2.seeker)).toHaveLength(1);
    }));
});
