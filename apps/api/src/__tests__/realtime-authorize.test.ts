/**
 * `authorizeTopics` — migration plan §16 risk 6:
 *
 * > **SSE topic authorization** — a new surface replacing RLS-filtered
 * > realtime | High | Medium | Server-side `authorizeTopics`; deny-by-default;
 * > test cross-user subscription attempts
 *
 * The one topic left, `notifications:<id>`, needs no database: it is a string
 * comparison against `identity.id`, which is exactly why a cross-user attempt can be
 * asserted here without a fixture. The staff-queue topics (`requirements:<id>`,
 * `verifications:all`) were dropped in v2 S1.5 and now fall to deny-by-default.
 */

import { randomUUID } from 'node:crypto';
import { describe, expect, it } from 'vitest';

import { authorizeTopics, type TopicDeps } from '../realtime/authorize.ts';

describe('authorizeTopics / deny-by-default', () => {
  it('a guest (null identity) is authorized for nothing', async () => {
    const allowed = await authorizeTopics(null, ['notifications:me', 'verifications:all', 'requirements:me']);
    expect(allowed).toEqual([]);
  });

  it('an unrecognised topic is dropped, not passed through', async () => {
    const id = randomUUID();
    const allowed = await authorizeTopics({ id }, [`weird_topic:${id}`]);
    expect(allowed).toEqual([]);
  });

  it('a caller may subscribe to their own notifications topic', async () => {
    const id = randomUUID();
    const allowed = await authorizeTopics({ id }, [`notifications:${id}`]);
    expect(allowed).toEqual([`notifications:${id}`]);
  });

  it('the retired staff-queue topics are refused, even for the caller\'s own id', async () => {
    const id = randomUUID();
    const allowed = await authorizeTopics({ id }, [`requirements:${id}`, 'verifications:all']);
    expect(allowed).toEqual([]);
  });

  it('a caller cannot subscribe to another user\'s notifications topic', async () => {
    const me = randomUUID();
    const someoneElse = randomUUID();
    const allowed = await authorizeTopics({ id: me }, [`notifications:${someoneElse}`]);
    expect(allowed).toEqual([]);
  });

  it('one bad topic in a list does not poison the good ones', async () => {
    const me = randomUUID();
    const someoneElse = randomUUID();
    const allowed = await authorizeTopics({ id: me }, [
      `notifications:${someoneElse}`,
      `notifications:${me}`,
    ]);
    expect(allowed).toEqual([`notifications:${me}`]);
  });
});

describe('authorizeTopics / v2 S5.1 chat topics', () => {
  const inThread = (members: Record<string, string[]>): TopicDeps => ({
    isParticipant: async (identity, conversationId) => (members[conversationId] ?? []).includes(identity.id),
  });

  it('a participant hears their conversation; anyone else is refused, silently', async () => {
    const me = randomUUID();
    const stranger = randomUUID();
    const conv = randomUUID();
    const deps = inThread({ [conv]: [me, randomUUID()] });
    expect(await authorizeTopics({ id: me }, [`conversation:${conv}`], deps)).toEqual([`conversation:${conv}`]);
    expect(await authorizeTopics({ id: stranger }, [`conversation:${conv}`], deps)).toEqual([]);
    expect(await authorizeTopics(null, [`conversation:${conv}`], deps)).toEqual([]);
  });

  it('your own inbox, and only yours', async () => {
    const me = randomUUID();
    const other = randomUUID();
    expect(await authorizeTopics({ id: me }, [`inbox:${me}`, `inbox:${other}`], inThread({}))).toEqual([`inbox:${me}`]);
  });

  it('a malformed conversation id never reaches the database', async () => {
    let asked = 0;
    const deps: TopicDeps = { isParticipant: async () => (asked++, true) };
    const me = randomUUID();
    expect(await authorizeTopics({ id: me }, ['conversation:', 'conversation:*', "conversation:1' OR '1'='1", 'conversation:not-a-uuid'], deps)).toEqual([]);
    expect(asked).toBe(0);
  });

  it('a failed lookup is a refusal, not an answer', async () => {
    const me = randomUUID();
    const conv = randomUUID();
    const { defaultTopicDeps } = await import('../realtime/authorize.ts');
    // no database in this suite: withUser throws, and the default dependency must read that as "no"
    expect(await defaultTopicDeps.isParticipant({ id: me }, conv).catch(() => 'threw')).toBe(false);
  });

  it('keeps the good topics when one is bad', async () => {
    const me = randomUUID();
    const conv = randomUUID();
    const deps = inThread({ [conv]: [me] });
    expect(await authorizeTopics({ id: me }, [`notifications:${me}`, `conversation:${randomUUID()}`, `conversation:${conv}`, `inbox:${me}`], deps)).toEqual([
      `notifications:${me}`,
      `conversation:${conv}`,
      `inbox:${me}`,
    ]);
  });
});
