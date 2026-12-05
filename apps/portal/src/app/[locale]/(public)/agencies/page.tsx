import type { Metadata } from 'next';
import { getTranslations, setRequestLocale } from 'next-intl/server';
import { Building2, Search } from 'lucide-react';
import { listAgencies } from '@Gezalink/api/public/lister-profile';
import { AgencyCard } from '@/components/agency/agency-card';
import { EmptyState, PageContainer, PageHeader } from '@/components/marketplace/page-shell';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Link, getPathname } from '@/i18n/navigation';
import { localeAlternates, pageTitle } from '@/lib/seo';
import type { AppLocale } from '@/i18n/routing';


type SearchParams = Promise<{ q?: string | string[]; page?: string | string[] }>;

const first = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

export async function generateMetadata({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: SearchParams }): Promise<Metadata> {
  const { locale } = await params;
  const sp = await searchParams;
  const t = await getTranslations({ locale, namespace: 'agencies' });
  return {
    title: pageTitle(t('metaTitle')),
    description: t('metaDescription'),
    // A search or a later page canonicalises to the directory, so the long tail is not indexed.
    alternates: localeAlternates(locale, '/agencies'),
    robots: first(sp.q) || first(sp.page) ? { index: false, follow: true } : undefined,
  };
}

export default async function AgenciesPage({ params, searchParams }: { params: Promise<{ locale: string }>; searchParams: SearchParams }) {
  const { locale } = await params;
  setRequestLocale(locale);
  const sp = await searchParams;
  const q = (first(sp.q) ?? '').trim().slice(0, 80);
  const directory = await listAgencies({ q, page: Number.parseInt(first(sp.page) ?? '1', 10) });
  const t = await getTranslations('agencies');

  const base = getPathname({ href: '/agencies', locale: locale as AppLocale });
  const pageHref = (page: number) => {
    const query = new URLSearchParams();
    if (q) query.set('q', q);
    if (page > 1) query.set('page', String(page));
    const qs = query.toString();
    return qs ? `/agencies?${qs}` : '/agencies';
  };

  return (
    <PageContainer className="py-8 sm:py-12">
      <PageHeader title={t('title')} description={t('subtitle')} />

      <form action={base} method="get" role="search" aria-label={t('searchLabel')} className="mt-6 flex max-w-xl gap-2">
        <Input
          type="search"
          name="q"
          controlSize="md"
          defaultValue={q}
          maxLength={80}
          autoComplete="off"
          enterKeyHint="search"
          placeholder={t('searchPlaceholder')}
          aria-label={t('searchLabel')}
        />
        <Button type="submit" size="md" className="shrink-0">
          <Search aria-hidden /> {t('searchButton')}
        </Button>
      </form>

      <p className="mt-5 text-sm text-muted-foreground" aria-live="polite">
        {q ? t('resultsFor', { count: directory.total, q }) : t('count', { count: directory.total })}
      </p>

      <section className="mt-4" aria-label={t('resultsRegion')}>
        {directory.items.length === 0 ? (
          <EmptyState
            icon={Building2}
            tone="muted"
            title={q ? t('noMatchTitle') : t('emptyTitle')}
            body={q ? t('noMatchBody') : t('emptyBody')}
            action={
              q ? (
                <Link href="/agencies" className={buttonVariants({ variant: 'outline', size: 'md', shape: 'pill' })}>
                  {t('clearSearch')}
                </Link>
              ) : (
                <Link href="/listings" className={buttonVariants({ variant: 'outline', size: 'md', shape: 'pill' })}>
                  {t('browseListings')}
                </Link>
              )
            }
          />
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {directory.items.map((agency) => (
              <li key={agency.profile_id}>
                <AgencyCard agency={agency} />
              </li>
            ))}
          </ul>
        )}
      </section>

      {directory.page_count > 1 && (
        <nav aria-label={t('pagination')} className="mt-8 flex items-center justify-between gap-3">
          {directory.page > 1 ? (
            <Link href={pageHref(directory.page - 1)} className={buttonVariants({ variant: 'outline', size: 'md' })}>{t('prev')}</Link>
          ) : <span />}
          <span className="text-sm text-muted-foreground">{t('pageOf', { page: directory.page, count: directory.page_count })}</span>
          {directory.page < directory.page_count ? (
            <Link href={pageHref(directory.page + 1)} className={buttonVariants({ variant: 'outline', size: 'md' })}>{t('next')}</Link>
          ) : <span />}
        </nav>
      )}
    </PageContainer>
  );
}
