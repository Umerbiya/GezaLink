import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { getTranslations } from 'next-intl/server';
import { getOfferThread } from '@Gezalink/api/public/offers';
import { Link } from '@/i18n/navigation';
import { OfferThreadView } from '@/components/marketplace/offer-thread';
import { EmptyState } from '@/components/marketplace/page-shell';
import { buttonVariants } from '@/components/ui/button';
import { PRIVATE_ROBOTS } from '@/lib/seo';
import { ArrowLeft, MessageSquareOff } from 'lucide-react';

// Personalised, session-scoped — never cache.
export const dynamic = 'force-dynamic';

export async function generateMetadata({
  params,
}: {
  params: Promise<{ locale: string }>;
}): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'offers' });
  return { title: t('metaThreadTitle'), robots: PRIVATE_ROBOTS };
}

export default async function OfferThreadPage({
  params,
}: {
  params: Promise<{ locale: string; id: string }>;
}) {
  const { locale, id } = await params;
  const [t, res] = await Promise.all([
    getTranslations({ locale, namespace: 'offers' }),
    getOfferThread(id),
  ]);

  // Middleware blocks anonymous access; guard the lapsed-session edge case.
  if (res.code === 'unauthenticated') redirect(`/${locale}?signin=1&redirect=/offers`);

  if (!res.data) {
    return (
      <EmptyState
        as="h1"
        icon={MessageSquareOff}
        tone="muted"
        title={t('threadGone')}
        action={
          <Link href="/offers" className={buttonVariants({ variant: 'outline', size: 'md', shape: 'pill' })}>
            {t('backToOffersLink')}
          </Link>
        }
      />
    );
  }

  return (
    <div className="max-w-3xl">
      <div className="border-b border-border pb-4">
        <Link
          href="/offers"
          className="inline-flex items-center gap-1.5 rounded-sm text-sm font-medium text-muted-foreground transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        >
          <ArrowLeft className="size-4" aria-hidden /> {t('backToOffers')}
        </Link>
        <h1 className="mt-2 text-2xl font-bold heading-1">{t('threadTitle')}</h1>
      </div>
      <OfferThreadView initialThread={res.data} />
    </div>
  );
}
