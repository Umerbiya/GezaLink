import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { refreshInbox } from './inbox';

/**
 * dec-13 R5.3 F3: a realtime event refetched every inbox query at once, and Next runs Server Actions one at a time in the order they
 * were called, so the thread's messages (the only thing a reader waits for) queued behind the badge, the list and the header: 3 to 4
 * round trips before the new message showed. The messages go first now.
 */
function page() {
  const qc = new QueryClient();
  const calls: string[] = [];
  const watch = (key: unknown[], name: string) => {
    const o = new QueryObserver(qc, { queryKey: key, queryFn: async () => (calls.push(name), name), staleTime: 60_000 });
    o.subscribe(() => {});
    return o;
  };
  // registered in the order the screens mount: the header's badge, the list, the thread header, then the thread's messages (last)
  watch(['inbox', 'unread'], 'unread');
  watch(['inbox', 'list', 'all', ''], 'list');
  watch(['inbox', 'thread', 'c1'], 'header');
  watch(['inbox', 'messages', 'c1'], 'messages');
  return { qc, calls };
}

describe('refreshInbox', () => {
  it('asks for the open thread\'s messages before anything else', async () => {
    const { qc, calls } = page();
    await qc.refetchQueries({ queryKey: ['inbox'] }); // first load
    calls.length = 0;
    await refreshInbox(qc);
    expect(calls[0]).toBe('messages');
  });

  it('still refreshes every inbox query, each exactly once', async () => {
    const { qc, calls } = page();
    await qc.refetchQueries({ queryKey: ['inbox'] });
    calls.length = 0;
    await refreshInbox(qc);
    expect([...calls].sort()).toEqual(['header', 'list', 'messages', 'unread']);
  });

  it('refreshes the rest only once the messages are back, so the queue never holds the reader up', async () => {
    const qc = new QueryClient();
    const order: string[] = [];
    let releaseMessages!: () => void;
    const gate = new Promise<void>((r) => (releaseMessages = r));
    const watch = (key: unknown[], name: string, wait?: Promise<void>) => {
      let first = true;
      const o = new QueryObserver(qc, { queryKey: key, queryFn: async () => { if (first) { first = false; return name; } order.push(`${name}:start`); if (wait) await wait; order.push(`${name}:done`); return name; }, staleTime: 60_000 });
      o.subscribe(() => {});
    };
    watch(['inbox', 'unread'], 'unread');
    watch(['inbox', 'thread', 'c1'], 'header');
    watch(['inbox', 'messages', 'c1'], 'messages', gate);
    await qc.refetchQueries({ queryKey: ['inbox'] });
    const done = refreshInbox(qc);
    await new Promise((r) => setTimeout(r, 20));
    expect(order).toEqual(['messages:start']); // nothing else was asked while the messages are in flight
    releaseMessages();
    await done;
    expect(order.slice(0, 2)).toEqual(['messages:start', 'messages:done']);
    expect(order.slice(2).sort()).toEqual(['header:done', 'header:start', 'unread:done', 'unread:start']);
  });

  it('can leave the messages out (after the read pointer moved, which changes the badge, the list and the header, not the messages)', async () => {
    const { qc, calls } = page();
    await qc.refetchQueries({ queryKey: ['inbox'] });
    calls.length = 0;
    await refreshInbox(qc, { messages: false });
    expect([...calls].sort()).toEqual(['header', 'list', 'unread']);
  });

  it('is safe with no inbox query mounted', async () => {
    await expect(refreshInbox(new QueryClient())).resolves.toBeUndefined();
  });
});
