import { getTranslations } from 'next-intl/server';
import { ArrowRight, MapPin } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { PageContainer } from '@/components/marketplace/page-shell';

/** Sub-city tiles with live counts, busiest first, each linking to `/listings` filtered to that area. */
export async function PopularAreas({ areas }: { areas: { id: string; name: string; count: number }[] }) {
  if (areas.length === 0) return null;
  const t = await getTranslations('home');

  return (
    <section aria-labelledby="home-areas-title" className="border-y border-border bg-muted/40 py-16 lg:py-20">
      <PageContainer>
        <div className="flex items-end justify-between gap-4">
          <h2 id="home-areas-title" className="text-2xl font-bold heading-1 sm:text-3xl">
            {t('popularAreasTitle')}
          </h2>
          <Link href="/map" className="hidden shrink-0 items-center gap-1 rounded-sm text-sm font-semibold text-brand-text outline-none focus-visible:ring-3 focus-visible:ring-ring/50 hover:underline sm:inline-flex">
            {t('exploreMap')} <ArrowRight className="size-4" aria-hidden />
          </Link>
        </div>
        <ul className="mt-8 grid grid-cols-1 gap-3 min-[420px]:grid-cols-2 lg:grid-cols-3">
          {areas.map((a) => (
            <li key={a.id}>
              <Link
                href={{ pathname: '/listings', query: { sub_city_id: a.id } }}
                className="flex items-center gap-3 rounded-2xl border border-border bg-card p-4 shadow-sm transition-[border-color,box-shadow] hover:border-brand/40 hover:shadow-md focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-brand-light text-brand-text" aria-hidden>
                  <MapPin className="size-5" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-semibold text-foreground">{a.name}</span>
                  <span className="block text-sm text-muted-foreground">{t('areaCount', { count: a.count })}</span>
                </span>
                <ArrowRight className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              </Link>
            </li>
          ))}
        </ul>
      </PageContainer>
    </section>
  );
}
