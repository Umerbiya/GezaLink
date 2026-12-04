import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { InboxFrame } from '@/components/inbox/inbox-frame';
import { ThreadList } from '@/components/inbox/thread-list';
import { isFlagEnabled } from '@/lib/flags';
import { PRIVATE_ROBOTS, pageTitle } from '@/lib/seo';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'inbox' });
  return { title: pageTitle(t('metaTitle')), robots: PRIVATE_ROBOTS };
}

/**
 * The inbox (S5.6, spec `engagement.md` §1): the thread list on one side, the open conversation on the other. Behind the `v2_messaging`
 * release flag (the pages answer 404 while it is off); the member layout above has already sent a guest to sign in.
 */
export default async function InboxLayout({ children }: { children: React.ReactNode }) {
  if (!(await isFlagEnabled('v2_messaging'))) notFound();
  return <InboxFrame list={<ThreadList />}>{children}</InboxFrame>;
}
