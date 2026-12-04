import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

import {
  deliveryOf,
  dayKey,
  dayLabelKind,
  isTransientSendError,
  mergeMessages,
  phraseText,
  QUICK_REPLIES,
  reconcilePending,
  resolveQuickReplies,
  retryDelayMs,
  STARTER_PROMPTS,
  unreadBadgeText,
  withDaySeparators,
  type PendingMessage,
} from './inbox';

const fixture = JSON.parse(readFileSync(join(__dirname, '../__fixtures__/inbox-ux.json'), 'utf8')) as {
  now: string;
  dayKey: Array<{ at: string; key: string }>;
  dayLabel: Array<{ key: string; kind: string }>;
  separators: { messages: Array<{ id: string; created_at: string }>; rows: string[] };
  unread: Array<{ count: number; text: string | null }>;
  quickReplies: Array<{ name: string; custom: unknown[] | null; locale: 'en' | 'am'; expected: string[] }>;
  transient: Array<{ code: string | null; transient: boolean }>;
  retry: Array<{ attempt: number; ms: number }>;
  delivery: Array<{ seq: number; readSeq: number; state: string }>;
};

describe('inbox UX rules (one fixture, run by core-sdk and api-client)', () => {
  it.each(fixture.dayKey)('day of $at is $key (Addis Ababa)', ({ at, key }) => expect(dayKey(at)).toBe(key));
  it.each(fixture.dayLabel)('$key reads as $kind', ({ key, kind }) => expect(dayLabelKind(key, fixture.now)).toBe(kind));
  it('puts a separator before the first message of each day', () => {
    const rows = withDaySeparators(fixture.separators.messages, fixture.now).map((r) => (r.type === 'day' ? `day:${r.key}:${r.kind}` : r.message.id));
    expect(rows).toEqual(fixture.separators.rows);
  });
  it.each(fixture.unread)('unread $count shows $text', ({ count, text }) => expect(unreadBadgeText(count)).toBe(text));
  it.each(fixture.quickReplies.map((c) => [c.name, c] as const))('quick replies: %s', (_n, c) => {
    expect(resolveQuickReplies(c.custom, c.locale)).toEqual(c.expected);
  });
  it.each(fixture.transient)('send error $code is transient: $transient', ({ code, transient }) => expect(isTransientSendError(code)).toBe(transient));
  it.each(fixture.retry)('retry $attempt waits $ms ms', ({ attempt, ms }) => expect(retryDelayMs(attempt)).toBe(ms));
  it.each(fixture.delivery)('seq $seq, other side read $readSeq is $state', ({ seq, readSeq, state }) => expect(deliveryOf(seq, readSeq)).toBe(state));
});

describe('inbox UX helpers', () => {
  it('has the three starter prompts and three quick replies of the spec, in both languages', () => {
    expect(STARTER_PROMPTS.map((p) => phraseText(p, 'en'))).toEqual(['Is this still available?', 'Can I schedule a viewing?', 'Is the price negotiable?']);
    for (const p of [...QUICK_REPLIES, ...STARTER_PROMPTS]) expect(phraseText(p, 'am').length).toBeGreaterThan(0);
  });

  it('drops a pending message once the thread holds it under its client id', () => {
    const pending = (client_id: string): PendingMessage => ({
      client_id, conversation_id: 'c', body: 'x', local_images: [], created_at: fixture.now, state: 'sending', attempts: 0, error: null,
    });
    const left = reconcilePending([{ client_id: 'a' }, { client_id: null }], [pending('a'), pending('b')]);
    expect(left.map((p) => p.client_id)).toEqual(['b']);
  });

  it('merges pages by id and orders by seq, newest copy winning', () => {
    const held = [{ id: 'a', seq: 1, v: 1 }, { id: 'c', seq: 3, v: 1 }];
    const merged = mergeMessages(held, [{ id: 'b', seq: 2, v: 1 }, { id: 'c', seq: 3, v: 2 }]);
    expect(merged.map((m) => `${m.id}${m.v}`)).toEqual(['a1', 'b1', 'c2']);
  });
});
