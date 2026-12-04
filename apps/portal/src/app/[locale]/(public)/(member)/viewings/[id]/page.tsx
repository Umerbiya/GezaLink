import type { Metadata } from 'next';
import { notFound, redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getViewingAction } from '@Gezalink/api/modules/engagement/actions';
import { Link } from '@/i18n/navigation';
import { ViewingCard } from '@/components/viewings/viewing-card';
import { isFlagEnabled } from '@/lib/flags';
import { PRIVATE_ROBOTS, pageTitle } from '@/lib/seo';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'viewings' });
  return { title: pageTitle(t('detailMetaTitle')), robots: PRIVATE_ROBOTS };
}

/** One viewing (S5.3): the page a reminder or a card opens. Its history sits under the card. A person who is not one of its two sides gets a 404. */
export default async function ViewingPage({ params }: { params: Promise<{ locale: string; id: string }> }) {
  if (!(await isFlagEnabled('v2_viewings'))) notFound();
  const { locale, id } = await params;
  const t = await getTranslations({ locale, namespace: 'viewings' });
  const res = await getViewingAction({ id });
  if (res.error?.code === 'UNAUTHENTICATED') redirect(`/${locale}?signin=1&redirect=/viewings/${id}`);
  if (res.error) {
    if (res.error.message === 'viewing_not_found' || res.error.code === 'NOT_FOUND') notFound();
    throw new Error(`viewing: ${res.error.message}`);
  }
  const v = res.data;
  return (
    <div className="space-y-6">
      <Link href={v.my_role === 'lister' ? '/viewings/received' : '/viewings'} className="text-sm text-muted-foreground underline-offset-2 hover:underline">
        {t('detail.back')}
      </Link>
      <ViewingCard viewing={v} />
      <section aria-labelledby="history" className="space-y-2">
        <h2 id="history" className="text-sm font-semibold">{t('detail.history')}</h2>
        <ol className="space-y-1 text-sm text-muted-foreground">
          {v.events.map((e) => (
            <li key={e.id}>
              {t(`events.${e.event}` as never)} · {new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Addis_Ababa' }).format(new Date(e.at))}
            </li>
          ))}
        </ol>
      </section>
    </div>
  );
}
