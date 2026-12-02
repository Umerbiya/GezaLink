import { getTranslations } from 'next-intl/server';
import { ArrowRight } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { PageContainer } from '@/components/marketplace/page-shell';
import { buttonVariants } from '@/components/ui/button';
import { StoreBadges } from '@/components/marketplace/store-badges';

/**
 * Owner-acquisition band: one pitch, one primary action, and a store link for each app that is
 * actually published (`APP_STORE_LINKS`; an unset one is simply not shown).
 */
export async function ListPropertyBand() {
  const t = await getTranslations('home');
  return (
    <section aria-labelledby="home-owner-title" className="py-16 lg:py-20">
      <PageContainer>
        <div className="flex flex-col gap-6 rounded-3xl bg-gradient-to-br from-brand-dark via-brand to-brand/80 p-8 text-primary-foreground sm:p-12 lg:flex-row lg:items-center lg:justify-between">
          <div className="max-w-xl">
            <h2 id="home-owner-title" className="text-2xl font-bold heading-1 sm:text-3xl">
              {t('ownerBandTitle')}
            </h2>
            <p className="mt-3 text-primary-foreground/85">{t('ownerBandBody')}</p>
          </div>
          <div className="flex shrink-0 flex-col gap-3 sm:flex-row sm:items-center">
            <Link
              href="/dashboard"
              className={buttonVariants({ variant: 'secondary', size: 'touch', shape: 'pill', className: 'text-foreground' })}
            >
              {t('ownerBandCta')} <ArrowRight aria-hidden />
            </Link>
            <StoreBadges tone="onBrand" />
          </div>
        </div>
      </PageContainer>
    </section>
  );
}
