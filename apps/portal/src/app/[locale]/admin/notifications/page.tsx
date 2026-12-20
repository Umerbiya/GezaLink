import { redirect } from 'next/navigation';
import { getMyProfile, getNotificationLogs, errorMessage } from '@Gezalink/api';
import { NotificationLogTable } from '@/components/notifications/NotificationLogTable';

export const metadata = { title: 'Notification Log | Gezalink Portal' };

export default async function NotificationsPage({
  searchParams,
}: {
  searchParams: { status?: string; channel?: string; template?: string };
}) {
  // Role guard — only Super Admin and City Admin may access the log viewer
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'city_admin'].includes(actor.role)) {
    redirect('/admin');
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
        <p className="text-muted-foreground">Failed to load notification logs: {errorMessage(error)}</p>
      </div>
    );
  }

  return (
    <div className="animate-in fade-in slide-in-from-bottom-4 duration-500">
      {/* eslint-disable-next-line @typescript-eslint/no-explicit-any -- the timestamps are Dates here, NotificationLogTable types them as strings (follow-up: align that type) */}
      <NotificationLogTable logs={logs as any[]} />
    </div>
  );
}
