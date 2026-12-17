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

  it('is safe with no inbox query mounted', async () => {
    await expect(refreshInbox(new QueryClient())).resolves.toBeUndefined();
  });
});
