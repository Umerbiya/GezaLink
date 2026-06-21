'use client';

import { useState, useEffect, useRef } from 'react';
import { Bell, Check, ClipboardList, Home, DollarSign, Info } from 'lucide-react';
import { createBrowserClient } from '@supabase/ssr';
import { getUnreadCount, getNotifications, markNotificationRead, markAllNotificationsRead } from '@kiraylink/api/public/notifications';
import Link from 'next/link';

export function NotificationBell({ userId }: { userId: string }) {
  const [unreadCount, setUnreadCount] = useState(0);
  const [notifications, setNotifications] = useState<any[]>([]);
  const [isOpen, setIsOpen] = useState(false);
  const wrapperRef = useRef<HTMLDivElement>(null);
  const supabase = createBrowserClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!
  );

  useEffect(() => {
    function handleClickOutside(event: MouseEvent) {
      if (wrapperRef.current && !wrapperRef.current.contains(event.target as Node)) {
        setIsOpen(false);
      }
    }
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const loadData = async () => {
    try {
      const [count, list] = await Promise.all([
        getUnreadCount(userId),
        getNotifications(userId)
      ]);
      setUnreadCount(count);
      setNotifications(list.items);
    } catch (e) {
      console.error(e);
    }
  };

  useEffect(() => {
    loadData();

    // Supabase Realtime subscription
    const channel = supabase.channel('in_app_notifications')
      .on(
        'postgres_changes',
        {
          event: 'INSERT',
          schema: 'public',
          table: 'in_app_notifications',
          filter: `recipient_id=eq.${userId}`
        },
        (payload) => {
          if (!payload.new.is_read) {
            setUnreadCount((c) => c + 1);
            setNotifications((prev) => [payload.new, ...prev].slice(0, 20));
          }
        }
      )
      .on(
        'postgres_changes',
        {
          event: 'UPDATE',
          schema: 'public',
          table: 'in_app_notifications',
          filter: `recipient_id=eq.${userId}`
        },
        (payload) => {
          setNotifications((prev) => prev.map(n => n.id === payload.new.id ? payload.new : n));
          // re-calculate unread count ideally, but simple reload is safe
          loadData();
        }
      )
      .subscribe();

    return () => {
      supabase.removeChannel(channel);
    };
  }, [userId]);

  const handleMarkAsRead = async (id: string, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    await markNotificationRead(id);
    setUnreadCount((c) => Math.max(0, c - 1));
    setNotifications((prev) => prev.map(n => n.id === id ? { ...n, is_read: true } : n));
  };

  const handleMarkAllAsRead = async () => {
    await markAllNotificationsRead(userId);
    setUnreadCount(0);
    setNotifications((prev) => prev.map(n => ({ ...n, is_read: true })));
  };

  const getIconForTemplate = (template_id: string) => {
    if (template_id.includes('lead')) return <ClipboardList size={16} className="text-blue-500" />;
    if (template_id.includes('showing')) return <Home size={16} className="text-emerald-500" />;
    if (template_id.includes('payout')) return <DollarSign size={16} className="text-amber-500" />;
    return <Info size={16} className="text-slate-500" />;
  };

  const getBgColorForTemplate = (template_id: string) => {
    if (template_id.includes('lead')) return 'bg-blue-100';
    if (template_id.includes('showing')) return 'bg-emerald-100';
    if (template_id.includes('payout')) return 'bg-amber-100';
    return 'bg-slate-100';
  };

  return (
    <div className="relative" ref={wrapperRef}>
      <button
        onClick={() => setIsOpen(!isOpen)}
        aria-label="Notifications"
        className="relative flex h-11 w-11 items-center justify-center rounded-full text-slate-600 transition-colors hover:bg-slate-100"
      >
        <Bell size={20} />
        {unreadCount > 0 && (
          <span aria-live="polite" aria-atomic="true" className="absolute right-2 top-2 flex h-2 w-2 items-center justify-center rounded-full bg-rose-500 ring-2 ring-white">
            <span className="sr-only">{unreadCount} unread notifications</span>
          </span>
        )}
      </button>

      {isOpen && (
        <div className="absolute right-0 top-full mt-2 w-80 overflow-hidden rounded-xl border border-slate-200 bg-white shadow-xl z-50">
          <div className="flex items-center justify-between border-b border-slate-100 bg-slate-50 px-4 py-3">
            <h3 className="text-sm font-bold text-slate-900">Notifications</h3>
            {unreadCount > 0 && (
              <button onClick={handleMarkAllAsRead} className="text-xs font-semibold text-indigo-600 hover:text-indigo-700">
                Mark all read
              </button>
            )}
          </div>
          
          <div className="max-h-96 overflow-y-auto">
            {notifications.length === 0 ? (
              <div className="p-8 text-center">
                <Bell size={32} className="mx-auto text-slate-300" />
                <p className="mt-2 text-sm font-medium text-slate-500">No notifications yet</p>
              </div>
            ) : (
              <div className="divide-y divide-slate-100">
                {notifications.map((n) => {
                  const Wrapper = n.deep_link ? Link : 'div';
                  return (
                    <Wrapper
                      key={n.id}
                      href={n.deep_link || '#'}
                      onClick={(e) => {
                        if (!n.is_read) {
                          handleMarkAsRead(n.id, e as any);
                        }
                        setIsOpen(false);
                      }}
                      className={`block px-4 py-3 transition-colors hover:bg-slate-50 ${n.is_read ? 'opacity-60' : 'bg-white'}`}
                    >
                      <div className="flex gap-3">
                        <div className={`mt-0.5 flex h-8 w-8 flex-shrink-0 items-center justify-center rounded-full ${getBgColorForTemplate(n.template_id)}`}>
                          {getIconForTemplate(n.template_id)}
                        </div>
                        <div className="flex-1">
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-sm font-semibold text-slate-900 line-clamp-1">{n.title || 'Notification'}</p>
                            {!n.is_read && (
                              <button
                                onClick={(e) => handleMarkAsRead(n.id, e)}
                                className="mt-0.5 flex-shrink-0 text-slate-400 hover:text-indigo-600"
                                title="Mark as read"
                                aria-label="Mark as read"
                              >
                                <Check size={14} />
                              </button>
                            )}
                          </div>
                          <p className="mt-0.5 text-xs text-slate-600 line-clamp-2">{n.body}</p>
                          <p className="mt-1.5 text-[10px] font-medium text-slate-400">
                            {new Date(n.created_at).toLocaleDateString()} at {new Date(n.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                          </p>
                        </div>
                      </div>
                    </Wrapper>
                  );
                })}
              </div>
            )}
          </div>
          
          <div className="border-t border-slate-100 bg-slate-50 p-2 text-center">
            <Link
              href="/account/notifications"
              onClick={() => setIsOpen(false)}
              className="text-xs font-semibold text-indigo-600 hover:text-indigo-700"
            >
              View all notifications
            </Link>
          </div>
        </div>
      )}
    </div>
  );
}
