import { Suspense } from 'react';
import { useTranslations } from 'next-intl';
import { Compass } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { SearchBar } from '@/components/marketplace/search-bar';
import { PageContainer } from '@/components/marketplace/page-shell';
import { ctaVariants } from '@/components/marketplace/cta';

/**
 * Branded 404 for the public marketplace: unmatched URLs (via `[...rest]`) and
 * any `notFound()` under `(public)` that has no closer `not-found.tsx`.
 */
export default function PublicNotFound() {
  const t = useTranslations('errors');

  return (
    <PageContainer size="narrow" className="py-20 text-center sm:py-28">
      <span className="mx-auto grid size-16 place-items-center rounded-full bg-brand-light text-brand" aria-hidden>
        <Compass className="size-7" />
      </span>
      <p className="mt-6 text-sm font-semibold tabular-nums text-brand">404</p>
      <h1 className="mt-2 text-3xl font-bold tracking-[-0.02em] sm:text-4xl">{t('notFound')}</h1>
      <p className="mx-auto mt-3 max-w-md leading-relaxed text-muted-foreground">{t('notFoundMessage')}</p>

      <div className="mx-auto mt-10 max-w-lg text-left">
        <p className="mb-3 text-center text-sm font-medium text-muted-foreground">{t('searchSuggestion')}</p>
        <Suspense fallback={<div className="h-12 rounded-full bg-muted" />}>
          <SearchBar />
        </Suspense>
      </div>

      <div className="mt-8 flex flex-wrap items-center justify-center gap-3">
        <Link href="/" className={ctaVariants({ variant: 'outline' })}>
          {t('goHome')}
        </Link>
        <Link href="/listings" className={ctaVariants({ variant: 'secondary' })}>
          {t('browseAllListings')}
        </Link>
      </div>
    </PageContainer>
  );
}
