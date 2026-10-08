'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Bell, Trash2, CheckCheck } from 'lucide-react';
import {
  deleteNotification as deleteNotificationAction,
  markNotificationRead,
  markAllNotificationsRead,
} from '@Gezalink/api/public/notifications';
import { resolveNotificationHref } from '@/lib/notification-link';
import { useRouter } from '@/i18n/navigation';
import { useSessionRecovery } from '@/hooks/use-session-recovery';
import { cn, timeAgo } from '@/lib/utils';

const UNDO_SECONDS = 5;

export interface NotificationItem {
  id: string;
  title: string;
  body: string;
  deep_link: string | null;
  is_read: boolean;
  created_at: string;
}

/**
 * Tenant notifications center — the web mirror of mobile `app/notifications.tsx`.
 * Rows mark-read + deep-link on open (guarded by a known-route allowlist), a
 * mark-all-read affordance clears the unread state, and delete runs through a 5s
 * undo window before it hits the server. The list is loaded once on the server
 * (a tenant's notifications are few); mutations update local state optimistically.
 */
export function NotificationsList({
  initialItems,
  recipientId,
}: {
  initialItems: NotificationItem[];
  recipientId: string;
}) {
  const t = useTranslations('notificationsCenter');
  const router = useRouter(); // locale-aware; accepts locale-stripped hrefs
  const recoverSession = useSessionRecovery();
  const recoverRef = useRef(recoverSession);
  useEffect(() => {
    recoverRef.current = recoverSession;
  });
  const [items, setItems] = useState<NotificationItem[]>(initialItems);

  // A row pressed for delete enters a 5s undo window (rendered inline in place of
  // the row) before it is actually removed from the server.
  const [pending, setPending] = useState<Record<string, number>>({});
  const timers = useRef<Record<string, ReturnType<typeof setInterval>>>({});

  const commitDelete = useCallback((id: string) => {
    setItems((prev) => prev.filter((n) => n.id !== id));
    setPending((prev) => {
      const { [id]: _gone, ...rest } = prev;
      return rest;
    });
    // The row is already gone locally; if the session expired the delete never
    // landed, so re-auth and re-issue it rather than letting it reappear.
    void deleteNotificationAction(id)
      .then((res) => {
        recoverRef.current(res, () => void deleteNotificationAction(id).catch(() => {}));
      })
      .catch(() => {});
  }, []);

  useEffect(
    () => () => {
      // Unmounting mid-undo-window must commit the delete, not silently cancel it —
      // otherwise the row is still on the server and reappears on the next load.
      Object.entries(timers.current).forEach(([id, timer]) => {
        clearInterval(timer);
        void deleteNotificationAction(id).catch(() => {});
      });
      timers.current = {};
    },
    [],
  );

  const requestDelete = useCallback(
    (id: string) => {
      let remaining = UNDO_SECONDS;
      setPending((prev) => ({ ...prev, [id]: remaining }));
      timers.current[id] = setInterval(() => {
        remaining -= 1;
        if (remaining <= 0) {
          clearInterval(timers.current[id]);
          delete timers.current[id];
          commitDelete(id);
        } else {
          setPending((prev) => ({ ...prev, [id]: remaining }));
        }
      }, 1000);
    },
    [commitDelete],
  );

  const undoDelete = useCallback((id: string) => {
    const timer = timers.current[id];
    if (timer) {
      clearInterval(timer);
      delete timers.current[id];
    }
    setPending((prev) => {
      const { [id]: _gone, ...rest } = prev;
      return rest;
    });
  }, []);

  const open = useCallback(
    (n: NotificationItem) => {
      // `run` recurses by its own name, which a useCallback binding cannot do.
      const run = async (item: NotificationItem): Promise<void> => {
        if (!item.is_read) {
          setItems((prev) => prev.map((x) => (x.id === item.id ? { ...x, is_read: true } : x)));
          const res = await markNotificationRead(item.id).catch(() => ({}));
          // Session expired: sign back in and replay the open (mark + deep-link)
          // instead of navigating into a route that would just bounce us back.
          if (recoverRef.current(res, () => void run({ ...item, is_read: false }))) return;
        }
        const href = resolveNotificationHref(item.deep_link);
        if (href) router.push(href);
      };
      return run(n);
    },
    [router],
  );

  const markAll = useCallback(() => {
    const run = async (): Promise<void> => {
      setItems((prev) => prev.map((n) => ({ ...n, is_read: true })));
      const res = await markAllNotificationsRead(recipientId).catch(() => ({}));
      recoverRef.current(res, () => void run());
    };
    return run();
  }, [recipientId]);

  const hasUnread = items.some((n) => !n.is_read);

  if (items.length === 0) {
    return (
      <div className="mt-6 grid place-items-center rounded-xl border border-dashed border-border py-16 text-center">
        <span className="grid size-12 place-items-center rounded-full bg-brand-light text-brand">
          <Bell className="size-5" />
        </span>
        <p className="mt-3 text-sm font-semibold">{t('emptyTitle')}</p>
        <p className="mt-1 text-xs text-muted-foreground">{t('emptyBody')}</p>
      </div>
    );
  }

  return (
    <div className="mt-6">
      {hasUnread ? (
        <div className="flex justify-end">
          <button
            type="button"
            onClick={() => void markAll()}
            className="flex items-center gap-1.5 rounded-full px-3 py-1.5 text-sm font-semibold text-brand transition-colors hover:bg-brand-light"
          >
            <CheckCheck className="size-4" /> {t('markAllRead')}
          </button>
        </div>
      ) : null}

      <div className="mt-2 space-y-3">
        {items.map((n) => {
          const remaining = pending[n.id];
          if (remaining !== undefined) {
            return (
              <div
                key={n.id}
                className="flex items-center justify-between rounded-xl border border-border bg-card p-4"
              >
                <span className="text-sm text-muted-foreground">{t('deleted')}</span>
                <button
                  type="button"
                  onClick={() => undoDelete(n.id)}
                  className="text-sm font-semibold text-brand hover:underline"
                >
                  {t('undo', { seconds: remaining })}
                </button>
              </div>
            );
          }
          return (
            <div
              key={n.id}
              className={cn(
                'flex items-start gap-3 rounded-xl border p-4 transition-shadow',
                n.is_read ? 'border-border bg-card' : 'border-brand/30 bg-brand/[0.06]',
              )}
            >
              <button
                type="button"
                onClick={() => void open(n)}
                className="min-w-0 flex-1 text-left"
              >
                <div className="flex items-center gap-2">
                  {!n.is_read ? <span className="size-2 shrink-0 rounded-full bg-brand" /> : null}
                  <p className="min-w-0 flex-1 truncate text-sm font-semibold">{n.title}</p>
                  <span className="shrink-0 text-xs text-muted-foreground">{timeAgo(n.created_at)}</span>
                </div>
                {n.body ? <p className="mt-1 text-xs leading-relaxed text-muted-foreground">{n.body}</p> : null}
              </button>
              <button
                type="button"
                aria-label={t('deleteLabel')}
                onClick={() => requestDelete(n.id)}
                className="shrink-0 rounded-md p-1.5 text-muted-foreground transition-colors hover:bg-danger/10 hover:text-danger"
              >
                <Trash2 className="size-4" />
              </button>
            </div>
          );
        })}
      </div>
    </div>
  );
}
