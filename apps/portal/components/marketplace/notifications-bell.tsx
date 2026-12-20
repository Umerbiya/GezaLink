'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Bell } from 'lucide-react';
import { getUnreadCount } from '@Gezalink/api/public/notifications';
import { Link, usePathname } from '@/i18n/navigation';
import { useAuthStore } from '@/stores/auth';

/**
 * Header notifications entry with an unread badge (F4). A client island that only
 * fetches the unread count once the auth store confirms a signed-in user — guests
 * never trigger the lookup, keeping the public header network-free. Hidden entirely
 * for guests (they have no notifications surface).
 */
export function NotificationsBell() {
  const t = useTranslations('notificationsCenter');
  const ready = useAuthStore((s) => s.ready);
  const userId = useAuthStore((s) => s.userId);
  const pathname = usePathname();
  const [count, setCount] = useState(0);

  // The header sits in a persistent layout, so this island doesn't remount on
  // client navigation — re-poll the count on every route change (mobile's
  // refresh-on-focus equivalent) so reading notifications clears the badge.
  useEffect(() => {
    if (!ready || !userId) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- the count is cleared when nobody is signed in, before the next poll
      setCount(0);
      return;
    }
    let cancelled = false;
    getUnreadCount(userId)
      .then((c) => {
        if (!cancelled) setCount(c);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [ready, userId, pathname]);

  if (!userId) return null;

  return (
    <Link
      href="/notifications"
      aria-label={count > 0 ? t('bellUnread', { count }) : t('bell')}
      className="relative grid size-10 place-items-center lg:size-9 rounded-full text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
    >
      <Bell className="size-5" aria-hidden />
      {count > 0 ? (
        <span className="absolute right-0.5 top-0.5 grid min-w-4 place-items-center rounded-full bg-danger-solid px-1 text-[10px] font-bold leading-4 text-white ring-2 ring-background">
          {count > 9 ? '9+' : count}
        </span>
      ) : null}
    </Link>
  );
}
