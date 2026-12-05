import type { Metadata } from 'next';
import { setRequestLocale, getTranslations } from 'next-intl/server';
import { Archive } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { EmptyState, PageContainer } from '@/components/marketplace/page-shell';
import { buttonVariants } from '@/components/ui/button';
import { PRIVATE_ROBOTS } from '@/lib/seo';

/**
 * The body of a 410 (S6.6). The proxy rewrites the address of a gone listing here and sets the status; a visitor who types `/gone` gets
 * the same page with a 200, which is why it is `noindex` (and disallowed in robots.txt).
 */
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'errors' });
  return { title: t('listingGoneMeta'), robots: PRIVATE_ROBOTS };
}

export default async function GonePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('errors');
  const tNav = await getTranslations('nav');
  return (
    <PageContainer size="narrow" className="py-16 sm:py-24">
      <EmptyState
        icon={Archive}
        as="h1"
        title={t('listingGone')}
        body={t('listingGoneBody')}
        action={
          <>
            <Link href="/listings" className={buttonVariants({ size: 'md', shape: 'pill' })}>
              {t('browseAllHomes')}
            </Link>
            <Link href="/listings?purpose=rent" className={buttonVariants({ variant: 'outline', size: 'md', shape: 'pill' })}>
              {tNav('rent')}
            </Link>
            <Link href="/listings?purpose=sale" className={buttonVariants({ variant: 'outline', size: 'md', shape: 'pill' })}>
              {tNav('buy')}
            </Link>
          </>
        }
      />
    </PageContainer>
  );
}
