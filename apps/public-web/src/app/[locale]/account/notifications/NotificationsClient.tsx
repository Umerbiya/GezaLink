'use client';

import { useState, useEffect } from 'react';
import { getNotifications, markNotificationRead, markAllNotificationsRead } from '@kiraylink/api/public/notifications';
import { Check, ClipboardList, Home, DollarSign, Info, Bell, Loader2 } from 'lucide-react';
import Link from 'next/link';

export function NotificationsClient({ userId }: { userId: string }) {
  const [notifications, setNotifications] = useState<any[]>([]);
  const [filter, setFilter] = useState<'all' | 'unread'>('all');
  const [isLoading, setIsLoading] = useState(true);
  const [isLoadingMore, setIsLoadingMore] = useState(false);
  const [nextCursor, setNextCursor] = useState<string | null>(null);

  const loadData = async (cursor?: string) => {
    try {
      if (cursor) setIsLoadingMore(true);
      else setIsLoading(true);

      const data = await getNotifications(userId, cursor);
      
      if (cursor) {
        setNotifications(prev => [...prev, ...data.items]);
      } else {
        setNotifications(data.items);
      }
      setNextCursor(data.nextCursor || null);
    } catch (e) {
      console.error(e);
    } finally {
      setIsLoading(false);
      setIsLoadingMore(false);
    }
  };

  useEffect(() => {
    loadData();
  }, [userId]);

  const handleMarkAsRead = async (id: string, e: React.MouseEvent) => {
    e.preventDefault();
    e.stopPropagation();
    await markNotificationRead(id);
    setNotifications((prev) => prev.map(n => n.id === id ? { ...n, is_read: true } : n));
  };

  const handleMarkAllAsRead = async () => {
    await markAllNotificationsRead(userId);
    setNotifications((prev) => prev.map(n => ({ ...n, is_read: true })));
  };

  // Setup Web Push
  useEffect(() => {
    const askPushPermission = async () => {
      // Check if permission already granted or denied
      if (!('Notification' in window) || !('serviceWorker' in navigator)) return;
      
      const hasAsked = localStorage.getItem('kiraylink_push_prompted');
      if (hasAsked) return; // Only ask on first visit to notifications page or via global prompt

      if (Notification.permission === 'default') {
        const permission = await Notification.requestPermission();
        localStorage.setItem('kiraylink_push_prompted', 'true');
        
        if (permission === 'granted') {
          // Register SW
          try {
            const reg = await navigator.serviceWorker.register('/sw.js');
            // Assuming push mechanism is set up, normally we'd do reg.pushManager.subscribe
            // But we need VAPID key which wasn't provided in the prompt. We'll leave it as a comment.
            /*
            const sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: '...' });
            await registerPushSubscription(userId, sub.toJSON());
            */
          } catch (e) {
            console.error('Service Worker registration failed:', e);
          }
        }
      }
    };
    
    askPushPermission();
  }, [userId]);

  const getIconForTemplate = (template_id: string) => {
    if (template_id.includes('lead')) return <ClipboardList size={20} className="text-blue-500" />;
    if (template_id.includes('showing')) return <Home size={20} className="text-emerald-500" />;
    if (template_id.includes('payout')) return <DollarSign size={20} className="text-amber-500" />;
    return <Info size={20} className="text-slate-500" />;
  };

  const getBgColorForTemplate = (template_id: string) => {
    if (template_id.includes('lead')) return 'bg-blue-100 border-blue-200';
    if (template_id.includes('showing')) return 'bg-emerald-100 border-emerald-200';
    if (template_id.includes('payout')) return 'bg-amber-100 border-amber-200';
    return 'bg-slate-100 border-slate-200';
  };

  const filteredNotifications = filter === 'unread' ? notifications.filter(n => !n.is_read) : notifications;

  // Group by day
  const grouped = filteredNotifications.reduce((acc, n) => {
    const date = new Date(n.created_at).toLocaleDateString(undefined, { weekday: 'long', month: 'short', day: 'numeric' });
    if (!acc[date]) acc[date] = [];
    acc[date].push(n);
    return acc;
  }, {} as Record<string, any[]>);

  if (isLoading && notifications.length === 0) {
    return (
      <div className="flex h-64 items-center justify-center">
        <Loader2 size={32} className="animate-spin text-indigo-600" />
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-slate-200 bg-white shadow-sm">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between border-b border-slate-100 px-6 py-4 gap-4">
        <div className="flex rounded-lg bg-slate-100 p-1">
          <button
            onClick={() => setFilter('all')}
            className={`rounded-md px-4 py-1.5 text-sm font-semibold transition-all ${filter === 'all' ? 'bg-white text-indigo-600 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
          >
            All
          </button>
          <button
            onClick={() => setFilter('unread')}
            className={`rounded-md px-4 py-1.5 text-sm font-semibold transition-all ${filter === 'unread' ? 'bg-white text-indigo-600 shadow-sm' : 'text-slate-600 hover:text-slate-900'}`}
          >
            Unread
          </button>
        </div>
        
        {notifications.some(n => !n.is_read) && (
          <button
            onClick={handleMarkAllAsRead}
            className="text-sm font-semibold text-indigo-600 hover:text-indigo-700 transition-colors"
          >
            Mark all as read
          </button>
        )}
      </div>

      <div className="p-0">
        {Object.keys(grouped).length === 0 ? (
          <div className="p-12 text-center">
            <Bell size={48} className="mx-auto text-slate-300" />
            <h3 className="mt-4 text-lg font-medium text-slate-900">No {filter === 'unread' ? 'unread ' : ''}notifications</h3>
            <p className="mt-2 text-slate-500">We'll let you know when there's an update.</p>
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {Object.entries(grouped as Record<string, any[]>).map(([date, items]) => (
              <div key={date}>
                <div className="bg-slate-50 px-6 py-2 text-xs font-bold uppercase tracking-wider text-slate-500">
                  {date}
                </div>
                <div className="divide-y divide-slate-50">
                  {items.map((n) => {
                    const Wrapper = n.deep_link ? Link : 'div';
                    return (
                      <Wrapper
                        key={n.id}
                        href={n.deep_link || '#'}
                        onClick={(e) => {
                          if (!n.is_read) handleMarkAsRead(n.id, e as any);
                        }}
                        className={`block px-6 py-4 transition-colors hover:bg-slate-50 ${n.is_read ? 'opacity-60' : 'bg-white'}`}
                      >
                        <div className="flex gap-4">
                          <div className={`mt-0.5 flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-xl border shadow-sm ${getBgColorForTemplate(n.template_id)}`}>
                            {getIconForTemplate(n.template_id)}
                          </div>
                          <div className="flex-1">
                            <div className="flex items-start justify-between gap-2">
                              <p className="text-base font-bold text-slate-900">{n.title || 'Notification'}</p>
                              {!n.is_read && (
                                <button
                                  onClick={(e) => handleMarkAsRead(n.id, e)}
                                  className="mt-1 flex-shrink-0 text-slate-400 hover:text-indigo-600"
                                  title="Mark as read"
                                >
                                  <Check size={16} />
                                </button>
                              )}
                            </div>
                            <p className="mt-1 text-sm text-slate-600">{n.body}</p>
                            <p className="mt-2 text-xs font-medium text-slate-400">
                              {new Date(n.created_at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                            </p>
                          </div>
                        </div>
                      </Wrapper>
                    );
                  })}
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
      
      {nextCursor && (
        <div className="border-t border-slate-100 p-4 text-center">
          <button
            onClick={() => loadData(nextCursor)}
            disabled={isLoadingMore}
            className="inline-flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2 text-sm font-semibold text-slate-700 shadow-sm transition-colors hover:bg-slate-50 disabled:opacity-50"
          >
            {isLoadingMore && <Loader2 size={16} className="animate-spin" />}
            Load More
          </button>
        </div>
      )}
    </div>
  );
}
