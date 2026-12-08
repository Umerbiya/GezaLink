import { describe, expect, it } from 'vitest';

import { previewOf, pushForMessage, pushNotice, type MessagePushDeps, type PushCandidate, type PushNotice } from '../jobs/message-push.ts';
import { Presence } from '../realtime/presence.ts';

const base: PushCandidate = {
  conversation_id: 'c1',
  listing_title: '2-bed apartment, Bole',
  sender_name: 'Sara',
  kind: 'text',
  body: 'Is it still available?',
  deleted: false,
  conversation_status: 'open',
  recipient_active: true,
  already_read: false,
};

function deps(over: Partial<PushCandidate> | null, o: { present?: boolean; claim?: boolean } = {}) {
  const pushed: Array<{ to: string; notice: PushNotice }> = [];
  const keys: Array<string | undefined> = [];
  const claims: Array<[string, string, number]> = [];
  const d: MessagePushDeps = {
    load: async () => (over === null ? null : { ...base, ...over }),
    isPresent: () => o.present ?? false,
    claim: async (c, r, w) => {
      claims.push([c, r, w]);
      return o.claim ?? true;
    },
    push: async (to, notice, dedupeKey) => {
      pushed.push({ to, notice });
      keys.push(dedupeKey);
    },
  };
  return { d, pushed, claims, keys };
}

const job = { message_id: 'm1', recipient_id: 'r1' };

describe('message.push', () => {
  it('hands a chat message to notifications.send as message.new, with the sender, the listing and the thread', async () => {
    const { d, pushed, claims } = deps({});
    expect(await pushForMessage(job, d)).toBe('sent');
    expect(pushed).toEqual([
      {
        to: 'r1',
        notice: { key: 'message.new', vars: { sender_name: 'Sara', listing_title: '2-bed apartment, Bole', preview: 'Is it still available?', photo: false }, conversationId: 'c1' },
      },
    ]);
    expect(claims).toEqual([['c1', 'r1', 120]]);
  });

  it('makes the push idempotent on the job id, so a job run again after its lease ran out sends nothing twice (dec-8 M2)', async () => {
    const withJob = deps({});
    await pushForMessage(job, withJob.d, { jobId: '42' });
    expect(withJob.keys).toEqual(['job:42']);
    const noJob = deps({});
    await pushForMessage(job, noJob.d);
    expect(noJob.keys).toEqual([undefined]);
  });

  it.each([
    ['the message was deleted', { deleted: true }, 'gone'],
    ['the thread is blocked', { conversation_status: 'blocked' }, 'gone'],
    ['the recipient is not active', { recipient_active: false }, 'gone'],
    ['the recipient already read it', { already_read: true }, 'read'],
  ] as const)('sends nothing when %s', async (_name, over, outcome) => {
    const { d, pushed, claims } = deps({ ...over });
    expect(await pushForMessage(job, d)).toBe(outcome);
    expect(pushed).toEqual([]);
    expect(claims, 'no debounce slot is spent on a push that is not sent').toEqual([]);
  });

  it('sends nothing when the message is gone', async () => {
    const { d, pushed } = deps(null);
    expect(await pushForMessage(job, d)).toBe('gone');
    expect(pushed).toEqual([]);
  });

  it('sends nothing to a person who has the thread open, and spends no debounce slot', async () => {
    const { d, pushed, claims } = deps({}, { present: true });
    expect(await pushForMessage(job, d)).toBe('present');
    expect(pushed).toEqual([]);
    expect(claims).toEqual([]);
  });

  it('sends nothing when a push already went in the window, or the thread is muted (the claim says no)', async () => {
    const { d, pushed } = deps({}, { claim: false });
    expect(await pushForMessage(job, d)).toBe('debounced');
    expect(pushed).toEqual([]);
  });

  it('refuses a payload with no message or recipient (the drain retries and parks it)', async () => {
    await expect(pushForMessage({ message_id: 'm1' }, deps({}).d)).rejects.toThrow(/payload/);
  });
});

describe('what a message becomes', () => {
  it('shortens a long preview and collapses whitespace; an image with no caption has no preview and is flagged as a photo', () => {
    expect(previewOf('a  b\n\nc')).toBe('a b c');
    const long = previewOf('word '.repeat(60));
    expect(long.length).toBeLessThanOrEqual(120);
    expect(long.endsWith('…')).toBe(true);
    expect(previewOf(null)).toBe('');
    expect(pushNotice({ ...base, kind: 'image', body: null })).toMatchObject({ key: 'message.new', vars: { preview: '', photo: true } });
    expect(pushNotice({ ...base, kind: 'image', body: 'the kitchen' })).toMatchObject({ key: 'message.new', vars: { preview: 'the kitchen', photo: true } });
  });

  it('turns an offer card into offer.<event> with its amount, and a viewing card into viewing.<event> with its time', () => {
    expect(pushNotice({ ...base, kind: 'offer', body: null, system_vars: { event: 'countered', amount: '12000.00' } })).toEqual({
      key: 'offer.countered',
      vars: { sender_name: 'Sara', listing_title: '2-bed apartment, Bole', amount: '12000.00' },
      conversationId: 'c1',
    });
    expect(pushNotice({ ...base, kind: 'viewing', body: null, system_vars: { event: 'confirmed', starts_at: '2026-12-10T07:30:00.000Z' } })).toEqual({
      key: 'viewing.confirmed',
      vars: { sender_name: 'Sara', listing_title: '2-bed apartment, Bole', starts_at: '2026-12-10T07:30:00.000Z' },
      conversationId: 'c1',
    });
  });

  it('treats an offer with no event as submitted, and a card event this build does not know as a plain message', () => {
    expect(pushNotice({ ...base, kind: 'offer', body: null, system_vars: null })).toMatchObject({ key: 'offer.submitted' });
    expect(pushNotice({ ...base, kind: 'offer', body: 'x', system_vars: { event: 'teleported' } })).toMatchObject({ key: 'message.new' });
  });
});

describe('presence', () => {
  it('is present while a connection is open and fresh, and counts every connection of the person', () => {
    let t = 0;
    const p = new Presence(() => t);
    const a = p.join('c1', 'u1');
    const b = p.join('c1', 'u1');
    expect(p.isPresent('c1', 'u1')).toBe(true);
    expect(p.isPresent('c1', 'u2')).toBe(false);
    expect(p.isPresent('c2', 'u1')).toBe(false);
    a.leave();
    expect(p.isPresent('c1', 'u1'), 'the second device is still there').toBe(true);
    b.leave();
    b.leave(); // a second close event changes nothing
    expect(p.isPresent('c1', 'u1')).toBe(false);
    expect(p.size()).toBe(0);
  });

  it('stops counting a connection that nobody has refreshed for a minute, and a heartbeat brings it back', () => {
    let t = 0;
    const p = new Presence(() => t);
    const j = p.join('c1', 'u1');
    t = 59_000;
    expect(p.isPresent('c1', 'u1')).toBe(true);
    t = 61_000;
    expect(p.isPresent('c1', 'u1')).toBe(false);
    j.touch();
    expect(p.isPresent('c1', 'u1')).toBe(true);
  });
});
