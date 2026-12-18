'use client';

import { useTranslations } from 'next-intl';
import { useQueryClient } from '@tanstack/react-query';
import { MessageSquare } from 'lucide-react';
import { unreadBadgeText } from '@Gezalink/core-sdk/messaging';
import { Link } from '@/i18n/navigation';
import { useInboxUnread } from '@/hooks/use-inbox-unread';
import { refreshInbox } from '@/lib/inbox';
import { useRealtimeTopics } from '@/hooks/use-realtime-topics';
import { useAuthStore } from '@/stores/auth';

/**
 * Header entry to the inbox with its unread badge (S5.6), beside the notifications bell. It renders nothing for a guest or while the
 * messaging release (`v2_messaging`) is off, and asks the server only for a signed-in member.
 *
 * It also holds the page's one realtime connection to the member's `inbox:<profile>` topic (the server fires it for every message the member
 * receives): an event refetches every inbox query (the badge, the thread list and the open thread), so the screens need no connection of
 * their own and polling is only a safety net.
 */
export function InboxLink() {
  const t = useTranslations('inbox');
  const { enabled, signedIn, count } = useInboxUnread();
  const userId = useAuthStore((s) => s.userId);
  const queryClient = useQueryClient();
  useRealtimeTopics(enabled && signedIn && userId ? [`inbox:${userId}`] : [], () => {
    void refreshInbox(queryClient);
  });
  if (!enabled || !signedIn) return null;
  const badge = unreadBadgeText(count);
  return (
    <Link
      href="/inbox"
      aria-label={badge ? t('linkUnread', { count }) : t('link')}
      className="relative grid size-10 place-items-center lg:size-9 rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <MessageSquare className="size-5" aria-hidden />
      {badge ? (
        <span className="absolute right-0 top-0.5 grid min-w-4 place-items-center rounded-full bg-danger-solid px-1 text-[10px] font-bold leading-4 text-white ring-2 ring-background">
          {badge}
        </span>
      ) : null}
    </Link>
  );
}
