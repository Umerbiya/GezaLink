import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { getGuestOffer } from '@Gezalink/api/public/guest-offer-confirm';
import { Link2Off as LinkIcon } from 'lucide-react';
import { GuestOfferConfirm } from '@/components/marketplace/guest-offer-confirm';
import { EmptyState, PageContainer } from '@/components/marketplace/page-shell';

// The token is the credential: keep the page out of search indexes and out of Referer headers.
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'guestOffer.confirm' });
  return { title: t('metaTitle'), robots: { index: false, follow: false }, referrer: 'no-referrer' };
}

export default async function OfferConfirmPage({
  params,
}: {
  params: Promise<{ locale: string; token: string }>;
}) {
  const { locale, token } = await params;
  setRequestLocale(locale);
  const t = await getTranslations({ locale, namespace: 'guestOffer.confirm' });
  const res = await getGuestOffer(token);

  return (
    <PageContainer className="max-w-md py-12 sm:py-16">
      {res.error ? (
        <EmptyState
          icon={LinkIcon}
          tone="muted"
          title={<span role="heading" aria-level={1}>{t('invalidTitle')}</span>}
          body={res.error.code === 'RATE_LIMITED' ? t('rateLimited') : t('invalidBody')}
        />
      ) : (
        <GuestOfferConfirm token={token} offer={res.data} />
      )}
    </PageContainer>
  );
}
