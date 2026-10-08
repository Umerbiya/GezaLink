'use client';

import React, { useCallback, useEffect, useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Bell, Check, CheckCheck, X, Loader2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import { getInAppNotifications, markInAppNotificationsRead, markSingleRead } from '@Gezalink/api';
import { useRealtimeTopics } from '@/hooks/use-realtime-topics';
import { resolveStaffNotificationHref } from '@/lib/notification-link';

type InAppNotification = {
  id: string;
  template_id: string;
  title: string;
  body: string;
  deep_link: string | null;
  is_read: boolean;
  created_at: string;
};

type Props = {
  recipientId: string;
  initialNotifications: InAppNotification[];
};

function timeAgo(dateStr: string): string {
  const seconds = Math.floor((Date.now() - new Date(dateStr).getTime()) / 1000);
  if (seconds < 60) return 'just now';
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`;
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`;
  return `${Math.floor(seconds / 86400)}d ago`;
}

const TEMPLATE_ICON_MAP: Record<string, string> = {
  showing_commission_claim: '🏠',
  requirement_assigned: '👤',
  requirement_reassigned_to: '👤',
  requirement_reassigned_from: '↪️',
  requirement_expiring: '⏳',
  requirement_expired: '⌛',
  showing_outcome_recorded: '🏠',
  offer_draft_ready: '📝',
  listing_unavailable_advisor: '🚫',
  renewal_reminder: '📋',
  renewal_reminder_advance: '⏰',
  payout_approved: '✅',
  payout_settled: '💰',
  listing_approved: '🟢',
  listing_demoted: '🔻',
  listing_rejected: '❌',
  dispute_opened: '🚨',
  document_expiring: '📄',
};

export function NotificationBell({ recipientId, initialNotifications }: Props) {
  const router = useRouter();
  const [isOpen, setIsOpen] = useState(false);
  const [notifications, setNotifications] = useState<InAppNotification[]>(initialNotifications);
  const [isPending, startTransition] = useTransition();
  const dropdownRef = useRef<HTMLDivElement>(null);

  const unreadCount = notifications.filter((n) => !n.is_read).length;

  // ── Live updates ─────────────────────────────────────────────────────────
  // This was a Supabase Realtime `postgres_changes` subscription on
  // `in_app_notifications`, filtered by `recipient_id`, authorized by the user's
  // Supabase JWT (the table has RLS on, one policy, granted to `authenticated`).
  // Phase 2 removed that JWT, so it was replaced with a 60s poll as an interim
  // measure. This is **Phase 5**: `GET /v1/events?topics=notifications:<id>`
  // (`apps/api/src/routes/v1/events.ts`), fed by a `pg_notify` trigger on
  // `in_app_notifications` INSERT
  // (`20260929120000_realtime_notify_triggers`). The event carries no payload —
  // it refetches through the same server action the poll used.
  const refresh = useCallback(async () => {
    const res = await getInAppNotifications().catch(() => null);
    if (!res?.data) return;
    // Prisma returns `created_at` as a Date; this component's contract (and
    // `timeAgo`) is a string, because the rows used to arrive as JSON from a
    // Realtime payload. Normalise at the boundary rather than loosening the type.
    setNotifications(
      res.data.map((n) => ({
        id: n.id,
        template_id: n.template_id,
        title: n.title,
        body: n.body,
        deep_link: n.deep_link,
        is_read: n.is_read,
        created_at: n.created_at.toISOString(),
      })),
    );
  }, []);

  useRealtimeTopics([`notifications:${recipientId}`], refresh);

  // ── Close on outside click ───────────────────────────────────────────────
  useEffect(() => {
    function handleClickOutside(e: MouseEvent) {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleMarkAllRead = () => {
    startTransition(async () => {
      await markInAppNotificationsRead();
      setNotifications((prev) => prev.map((n) => ({ ...n, is_read: true })));
    });
  };

  const handleClickNotification = (n: InAppNotification) => {
    startTransition(async () => {
      if (!n.is_read) {
        await markSingleRead(n.id);
        setNotifications((prev) =>
          prev.map((notif) => (notif.id === n.id ? { ...notif, is_read: true } : notif)),
        );
      }
      const href = resolveStaffNotificationHref(n.deep_link, n.template_id);
      if (href) {
        setIsOpen(false);
        router.push(href);
      }
    });
  };

  return (
    <div className="relative" ref={dropdownRef}>
      {/* Bell button */}
      <button
        id="notification-bell-btn"
        aria-label={`Notifications${unreadCount > 0 ? ` (${unreadCount} unread)` : ''}`}
        onClick={() => setIsOpen((o) => !o)}
        className={cn(
          'relative flex h-9 w-9 items-center justify-center rounded-lg transition-colors',
          'text-muted-foreground hover:text-foreground hover:bg-muted',
          isOpen && 'bg-muted text-foreground',
        )}
      >
        <Bell className="h-4.5 w-4.5 h-[18px] w-[18px]" />

        {/* Badge */}
        {unreadCount > 0 && (
          <span
            className={cn(
              'absolute -top-0.5 -right-0.5 flex items-center justify-center',
              'min-w-[18px] h-[18px] rounded-full bg-indigo-500 border-2 border-background',
              'text-[10px] font-bold text-white leading-none px-1',
            )}
          >
            {unreadCount > 99 ? '99+' : unreadCount}
          </span>
        )}
      </button>

      {/* Dropdown panel */}
      {isOpen && (
        <div
          className={cn(
            'absolute right-0 top-full mt-2 z-50',
            'w-80 sm:w-96 rounded-xl border border-border',
            'bg-popover/95 backdrop-blur-md shadow-2xl',
            'animate-in fade-in slide-in-from-top-2 duration-150',
          )}
        >
          {/* Header */}
          <div className="flex items-center justify-between px-4 py-3 border-b border-border">
            <div className="flex items-center gap-2">
              <Bell className="h-4 w-4 text-indigo-400" />
              <span className="text-sm font-semibold text-foreground">Notifications</span>
              {unreadCount > 0 && (
                <span className="bg-indigo-500/20 text-indigo-300 text-xs font-medium px-2 py-0.5 rounded-full">
                  {unreadCount} new
                </span>
              )}
            </div>
            <div className="flex items-center gap-1">
              {unreadCount > 0 && (
                <button
                  id="mark-all-read-btn"
                  onClick={handleMarkAllRead}
                  disabled={isPending}
                  title="Mark all as read"
                  className="flex items-center gap-1 text-xs text-muted-foreground hover:text-indigo-400 transition-colors px-2 py-1 rounded-md hover:bg-muted disabled:opacity-50"
                >
                  {isPending ? (
                    <Loader2 className="h-3 w-3 animate-spin" />
                  ) : (
                    <CheckCheck className="h-3 w-3" />
                  )}
                  Mark all read
                </button>
              )}
              <button
                onClick={() => setIsOpen(false)}
                className="text-muted-foreground/70 hover:text-muted-foreground p-1 rounded transition-colors"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          {/* Notification list */}
          <div className="max-h-[420px] overflow-y-auto">
            {notifications.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-12 text-center">
                <div className="h-10 w-10 rounded-full bg-card flex items-center justify-center mb-3">
                  <Bell className="h-5 w-5 text-muted-foreground/70" />
                </div>
                <p className="text-sm text-muted-foreground">No notifications yet</p>
                <p className="text-xs text-muted-foreground/70 mt-1">You&apos;re all caught up!</p>
              </div>
            ) : (
              <div className="divide-y divide-zinc-800/60">
                {notifications.map((notif) => (
                  <button
                    key={notif.id}
                    onClick={() => handleClickNotification(notif)}
                    className={cn(
                      'w-full text-left px-4 py-3.5 transition-colors group',
                      'hover:bg-card',
                      !notif.is_read && 'bg-indigo-500/[0.04]',
                    )}
                  >
                    <div className="flex items-start gap-3">
                      {/* Template icon */}
                      <div className={cn(
                        'h-8 w-8 rounded-lg flex items-center justify-center text-base flex-shrink-0 mt-0.5',
                        !notif.is_read ? 'bg-indigo-500/15' : 'bg-muted',
                      )}>
                        <span>{TEMPLATE_ICON_MAP[notif.template_id] ?? '🔔'}</span>
                      </div>

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <p className={cn(
                            'text-xs font-semibold truncate',
                            !notif.is_read ? 'text-foreground' : 'text-muted-foreground',
                          )}>
                            {notif.title}
                          </p>
                          <div className="flex items-center gap-1 flex-shrink-0">
                            {!notif.is_read && (
                              <span className="h-1.5 w-1.5 rounded-full bg-indigo-400 flex-shrink-0" />
                            )}
                            <span className="text-[10px] text-muted-foreground/70 whitespace-nowrap">
                              {timeAgo(notif.created_at)}
                            </span>
                          </div>
                        </div>
                        <p className="text-xs text-muted-foreground mt-0.5 line-clamp-2 leading-relaxed">
                          {notif.body}
                        </p>
                        {resolveStaffNotificationHref(notif.deep_link, notif.template_id) && (
                          <p className="text-[10px] text-indigo-400 mt-1 group-hover:underline">
                            View details →
                          </p>
                        )}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Footer */}
          {notifications.length > 0 && (
            <div className="border-t border-border px-4 py-2.5">
              <button
                onClick={() => {
                  setIsOpen(false);
                  router.push('/admin/notifications');
                }}
                className="text-xs text-muted-foreground hover:text-indigo-400 transition-colors w-full text-center"
              >
                View all notification logs →
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
