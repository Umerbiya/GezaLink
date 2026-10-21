import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { PageHeader } from '@/components/marketplace/page-shell';
import { PRIVATE_ROBOTS } from '@/lib/seo';
import { getTranslations } from 'next-intl/server';
import { getTenantProfile } from '@Gezalink/api/public/tenant-account';
import { getNotifications } from '@Gezalink/api/public/notifications';
import { NotificationsList, type NotificationItem } from '@/components/marketplace/notifications-list';

// Personalised, session-scoped — never cache.
export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'notificationsCenter' });
  return { title: t('metaTitle'), robots: PRIVATE_ROBOTS };
}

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
  const t = await getTranslations({ locale, namespace: 'notificationsCenter' });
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
    <div className="max-w-3xl">
      <PageHeader title={t('title')} description={t('subtitle')} />

      <NotificationsList initialItems={items} recipientId={profile.id} />
    </div>
  );
}
