import { describe, expect, it } from 'vitest';

import { pushCopy, pushForMessage, type MessagePushDeps, type PushCandidate } from '../jobs/message-push.ts';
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
  recipient_locale: 'en',
  already_read: false,
};

function deps(over: Partial<PushCandidate> | null, o: { present?: boolean; claim?: boolean } = {}) {
  const pushed: Array<{ to: string; title: string; body: string; deepLink: string }> = [];
  const claims: Array<[string, string, number]> = [];
  const d: MessagePushDeps = {
    load: async () => (over === null ? null : { ...base, ...over }),
    isPresent: () => o.present ?? false,
    claim: async (c, r, w) => {
      claims.push([c, r, w]);
      return o.claim ?? true;
    },
    push: async (to, m) => {
      pushed.push({ to, title: m.title, body: m.body, deepLink: m.deepLink });
    },
  };
  return { d, pushed, claims };
}

const job = { message_id: 'm1', recipient_id: 'r1' };

describe('message.push', () => {
  it('sends a push with the sender, the listing and a deep link to the thread', async () => {
    const { d, pushed, claims } = deps({});
    expect(await pushForMessage(job, d)).toBe('sent');
    expect(pushed).toEqual([{ to: 'r1', title: 'Sara · 2-bed apartment, Bole', body: 'Is it still available?', deepLink: '/inbox/c1' }]);
    expect(claims).toEqual([['c1', 'r1', 120]]);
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

describe('push copy', () => {
  it('shortens a long message, collapses whitespace and says "Sent a photo" for an image with no caption, in both languages', () => {
    expect(pushCopy({ ...base, body: 'a  b\n\nc' }).body).toBe('a b c');
    const long = pushCopy({ ...base, body: 'word '.repeat(60) }).body;
    expect(long.length).toBeLessThanOrEqual(120);
    expect(long.endsWith('…')).toBe(true);
    expect(pushCopy({ ...base, kind: 'image', body: null }).body).toBe('Sent a photo');
    expect(pushCopy({ ...base, kind: 'image', body: null, recipient_locale: 'am' }).body).toBe('ፎቶ ልከዋል');
    expect(pushCopy({ ...base, kind: 'image', body: 'the kitchen' }).body).toBe('the kitchen');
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
