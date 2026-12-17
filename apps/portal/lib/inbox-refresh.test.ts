import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { refreshInbox } from './inbox';

/**
 * dec-13 R5.3 F3: a realtime event refetched every inbox query at once, then `markRead` did it again. Next runs Server Actions one at a
 * time in the order they were called, so the thread's messages (the only thing a reader waits for) queued behind the badge, the list and
 * the header, and the next message queued behind the last one's housekeeping: 7 to 15 s late in a signed-in browser.
 */
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The page as the screens mount it. `inThread: false` is any other page (only the badge is mounted). */
function page({ inThread = true } = {}) {
  const qc = new QueryClient();
  const calls: string[] = [];
  const watch = (key: unknown[], name: string) => {
    let first = true;
    const o = new QueryObserver(qc, { queryKey: key, queryFn: async () => { if (!first) calls.push(name); first = false; return name; }, staleTime: 60_000 });
    o.subscribe(() => {});
  };
  watch(['inbox', 'unread'], 'unread');
  if (inThread) {
    watch(['inbox', 'list', 'all', ''], 'list');
    watch(['inbox', 'thread', 'c1'], 'header');
    watch(['inbox', 'messages', 'c1'], 'messages'); // registered last, as on the page
  }
  return { qc, calls, load: () => qc.refetchQueries({ queryKey: ['inbox'] }) };
}

describe('refreshInbox', () => {
  it("asks for the open thread's messages before anything else", async () => {
    const { qc, calls, load } = page();
    await load();
    await refreshInbox(qc, { quietMs: 0 });
    expect(calls[0]).toBe('messages');
  });

  it('leaves the housekeeping (badge, list, header) until the thread has been quiet, so the next message is not queued behind it', async () => {
    const { qc, calls, load } = page();
    await load();
    await refreshInbox(qc, { quietMs: 60 });
    expect(calls).toEqual(['messages']); // only the messages were asked for
    await sleep(120);
    expect([...calls].sort()).toEqual(['header', 'list', 'messages', 'unread']);
  });

  it('coalesces: messages arriving close together cost one housekeeping round, not one each', async () => {
    const { qc, calls, load } = page();
    await load();
    await refreshInbox(qc, { quietMs: 80 });
    await sleep(30);
    await refreshInbox(qc, { quietMs: 80 });
    await sleep(30);
    await refreshInbox(qc, { quietMs: 80 });
    await sleep(160);
    expect(calls.filter((c) => c === 'messages')).toHaveLength(3);
    expect(calls.filter((c) => c === 'unread')).toHaveLength(1);
    expect(calls.filter((c) => c === 'list')).toHaveLength(1);
  });

  it('refreshes the badge at once when no thread is open (nothing is waiting for a message)', async () => {
    const { qc, calls, load } = page({ inThread: false });
    await load();
    await refreshInbox(qc, { quietMs: 5_000 });
    expect(calls).toEqual(['unread']);
  });

  it('can leave the messages out (the read pointer changes the badge, the list and the header, never the messages)', async () => {
    const { qc, calls, load } = page();
    await load();
    await refreshInbox(qc, { messages: false, quietMs: 0 });
    await sleep(20);
    expect([...calls].sort()).toEqual(['header', 'list', 'unread']);
  });

  it('is safe with no inbox query mounted', async () => {
    await expect(refreshInbox(new QueryClient(), { quietMs: 0 })).resolves.toBeUndefined();
  });
});
