import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getMyNotificationPreferencesAction } from '@Gezalink/api/modules/notifications/actions';
import { NotificationPreferences } from '@/components/notifications/notification-preferences';
import { PageHeader } from '@/components/marketplace/page-shell';
import { PRIVATE_ROBOTS, pageTitle } from '@/lib/seo';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'notificationPrefs' });
  return { title: pageTitle(t('metaTitle')), robots: PRIVATE_ROBOTS };
}

/** The preference centre (S5.5): which notices reach the person, on which channel, and in which language. */
export default async function NotificationPreferencesPage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'notificationPrefs' });
  const res = await getMyNotificationPreferencesAction();
  if (res.error?.code === 'UNAUTHENTICATED') redirect(`/${locale}?signin=1&redirect=/account/notifications`);
  if (res.error) throw new Error(`notification preferences: ${res.error.message}`);
  return (
    <div className="max-w-3xl">
      <PageHeader title={t('title')} description={t('subtitle')} />
      <NotificationPreferences initial={res.data} />
    </div>
  );
}
