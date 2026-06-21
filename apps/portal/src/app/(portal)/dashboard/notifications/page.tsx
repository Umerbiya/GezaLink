import { redirect } from 'next/navigation';
import { getMyProfile, getNotificationLogs } from '@kiraylink/api';
import { NotificationLogTable } from '@/components/notifications/NotificationLogTable';

export const metadata = { title: 'Notification Log | KirayLink Portal' };

export default async function NotificationsPage({
  searchParams,
}: {
  searchParams: { status?: string; channel?: string; template?: string };
}) {
  // Role guard — only Super Admin and City Admin may access the log viewer
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'city_admin'].includes(actor.role)) {
    redirect('/dashboard');
  }

  const resolved = await searchParams;

  const { data: logs, error } = await getNotificationLogs({
    status: resolved.status,
    channel: resolved.channel,
    template: resolved.template,
  });

  if (error || !logs) {
    return (
      <div className="flex h-full items-center justify-center">
        <p className="text-zinc-500">Failed to load notification logs: {error as any}</p>
      </div>
    );
  }

  return (
    <div className="max-w-7xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <NotificationLogTable logs={logs as any[]} />
    </div>
  );
}
