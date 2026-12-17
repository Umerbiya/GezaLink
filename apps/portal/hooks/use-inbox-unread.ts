'use client';

import { useQuery } from '@tanstack/react-query';
import { getUnreadCountAction } from '@Gezalink/api/modules/engagement/actions';
import { messagingEnabledAction } from '@/lib/flag-actions';
import { useHydrated } from '@/hooks/use-hydrated';
import { POLL_MS } from '@/lib/inbox';
import { useAuthStore } from '@/stores/auth';

/**
 * Is the messaging release on for this visitor? One shared query, so every button on a page asks once.
 *
 * `false` until the page has hydrated, whatever the shared cache already holds: a component that hydrates after the header may find the
 * answer in the cache on its first client render, and the server HTML (rendered with an empty cache) has no button there (React error
 * #418, dec-13 R5.3 F5). The query still starts at once; only the answer is held back for one render.
 */
export function useMessagingEnabled(): boolean {
  const hydrated = useHydrated();
  const { data } = useQuery({
    queryKey: ['flag', 'v2_messaging'],
    queryFn: () => messagingEnabledAction(),
    staleTime: 5 * 60_000,
  });
  return hydrated && data === true;
}

/**
 * The unread count of the signed-in member's inbox, for the header and the account menu. Nothing is asked for a guest or while the release
 * is off, so the public header stays network-free. It refetches every 30 seconds and whenever a thread is read (the thread invalidates it).
 */
export function useInboxUnread(): { enabled: boolean; signedIn: boolean; count: number } {
  const enabled = useMessagingEnabled();
  const signedIn = useAuthStore((s) => Boolean(s.userId));
  const { data } = useQuery({
    queryKey: ['inbox', 'unread'],
    queryFn: async () => {
      const res = await getUnreadCountAction();
      if (res.error) throw new Error(res.error.message);
      return res.data.count;
    },
    enabled: enabled && signedIn,
    staleTime: 10_000,
    refetchInterval: POLL_MS.unread,
    refetchIntervalInBackground: false,
  });
  return { enabled, signedIn, count: enabled && signedIn ? (data ?? 0) : 0 };
}
