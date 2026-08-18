import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getTenantProfile } from '@Gezalink/api/public/tenant-account';
import { getNotifications } from '@Gezalink/api/public/notifications';
import { NotificationsList, type NotificationItem } from '@/components/marketplace/notifications-list';

// Personalised, session-scoped — never cache.
export const dynamic = 'force-dynamic';

export const metadata: Metadata = { title: 'Notifications · GezaLink' };

interface RawNotification {
  id: string;
  title: string;
  body: string;
  deep_link: string | null;
  is_read: boolean;
  created_at: Date | string;
}

export default async function NotificationsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;

  // Middleware guards anonymous access; this catches a lapsed session / non-tenant
  // between the cookie check and here.
  const { data: profile } = await getTenantProfile();
  if (!profile) redirect(`/${locale}?signin=1&redirect=/notifications`);

  const res = await getNotifications(profile.id);
  const items: NotificationItem[] = ((res.items ?? []) as RawNotification[]).map((n) => ({
    id: n.id,
    title: n.title,
    body: n.body,
    deep_link: n.deep_link,
    is_read: n.is_read,
    created_at: new Date(n.created_at).toISOString(),
  }));

  return (
    <div className="mx-auto max-w-3xl px-4 py-8 sm:px-6 lg:px-8">
      <h1 className="text-2xl font-bold tracking-tight">Notifications</h1>
      <p className="mt-1 text-sm text-muted-foreground">
        Updates on your offers, viewings and enquiries.
      </p>

      <NotificationsList initialItems={items} recipientId={profile.id} />
    </div>
  );
}
