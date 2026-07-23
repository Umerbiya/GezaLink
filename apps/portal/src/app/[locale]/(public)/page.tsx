import { getTranslations, setRequestLocale } from 'next-intl/server';
import { Link } from '@/i18n/navigation';

/**
 * Marketplace home — placeholder shell (P0). P1 fills this with the SSR
 * featured/boosted rail, category entry points and popular sub-cities via
 * `searchListings` from `@Gezalink/api/public/search`.
 */
export default async function HomePage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);
  const t = await getTranslations('home');

  return (
    <section className="mx-auto max-w-7xl px-4 py-20 sm:px-6 lg:px-8">
      <p className="text-sm font-medium text-primary">{t('trustedBadge')}</p>
      <h1 className="mt-4 max-w-3xl text-4xl font-bold tracking-tight sm:text-5xl">
        {t('heroTitle')}
      </h1>
      <p className="mt-4 max-w-2xl text-lg text-muted-foreground">{t('heroSubtitle')}</p>

      <div className="mt-8 flex flex-wrap gap-3">
        <Link
          href="/listings"
          className="rounded-full bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground hover:opacity-90"
        >
          {t('browseInventory')}
        </Link>
        <Link
          href="/owner"
          className="rounded-full border border-border px-6 py-3 text-sm font-semibold hover:bg-muted"
        >
          {t('listForFree')}
        </Link>
      </div>
    </section>
  );
}
