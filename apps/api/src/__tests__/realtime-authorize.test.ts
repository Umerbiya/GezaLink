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

import { authorizeTopics } from '../realtime/authorize.ts';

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
