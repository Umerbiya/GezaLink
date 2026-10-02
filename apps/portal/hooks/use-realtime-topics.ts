'use client';

import { useEffect, useRef } from 'react';

/**
 * `GET /v1/events` client — migration plan §8 (Phase 5, Realtime → SSE).
 *
 * Replaces the three portal `createBrowserClient(...).channel(...).on('postgres_changes', ...)`
 * subscriptions (`NotificationBell`, `LeadsTable`, `VerificationsTable`), all of
 * which had quietly delivered nothing since Phase 2 removed the Supabase JWT —
 * see each component's own comment for why. None of the three needs the
 * changed row: every event this endpoint emits is `event: <topic>\ndata: {}\n\n`,
 * so `onEvent` takes no payload and callers refetch through the server action
 * they already had.
 *
 * `apps/api` is a separate origin from the portal (`NEXT_PUBLIC_API_BASE_URL`;
 * see `docs/api/migration-to-rest-api.md` §17), so this is a genuine
 * cross-origin `EventSource` — `withCredentials: true` sends the Better Auth
 * session cookie, which requires `crossSubDomainCookies` to be configured in
 * `packages/auth` in any deployment where the two origins are different
 * subdomains (harmless on localhost, where they are cross-port but same-site).
 *
 * Silently no-ops with `NEXT_PUBLIC_API_BASE_URL` unset, the same convention
 * `enforceRatelimit()` uses for an unconfigured Redis — a dev environment that
 * never set it loses live updates, not the page.
 *
 * Reconnection is the browser's own: a native `EventSource` retries
 * automatically after a dropped connection, which is what the plan's exit
 * criterion ("reconnect after a 60s network drop") is asking to be true of —
 * there is deliberately no manual reconnect loop here to fight with it.
 */
export function useRealtimeTopics(topics: string[], onEvent: (topic: string) => void): void {
  const onEventRef = useRef(onEvent);
  useEffect(() => {
    onEventRef.current = onEvent;
  }, [onEvent]);

  const topicsKey = topics.filter(Boolean).join(',');

  useEffect(() => {
    if (!topicsKey) return;
    const base = process.env.NEXT_PUBLIC_API_BASE_URL;
    if (!base) return;

    const url = `${base.replace(/\/$/, '')}/v1/events?topics=${encodeURIComponent(topicsKey)}`;
    const source = new EventSource(url, { withCredentials: true });

    const topicList = topicsKey.split(',');
    const listeners = topicList.map((topic) => {
      const listener = () => onEventRef.current(topic);
      source.addEventListener(topic, listener);
      return listener;
    });

    return () => {
      topicList.forEach((topic, i) => source.removeEventListener(topic, listeners[i]));
      source.close();
    };
  }, [topicsKey]);
}
