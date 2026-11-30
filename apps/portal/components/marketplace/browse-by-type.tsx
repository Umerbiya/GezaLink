import { getTranslations } from 'next-intl/server';
import { House, Building2, Building, Store, Trees, type LucideIcon } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { PageContainer } from '@/components/marketplace/page-shell';
import type { SearchPropertyType } from '@/lib/marketplace-types';

const TYPES: { value: SearchPropertyType; key: string; icon: LucideIcon }[] = [
  { value: 'house', key: 'typeHouse', icon: House },
  { value: 'apartment', key: 'typeApartment', icon: Building2 },
  { value: 'condo', key: 'typeCondo', icon: Building },
  { value: 'commercial', key: 'typeCommercial', icon: Store },
  { value: 'land', key: 'typeLand', icon: Trees },
];

/**
 * Five tiles, one per property type, each a link to `/listings` pre-filtered to it. Counts come
 * from the same `LISTING_DISCOVERABLE` rule the results use, so a tile never promises homes the
 * page then fails to show; a type with none is left out. Without counts (facets unavailable) it
 * shows every type unlabelled rather than disappearing.
 */
export async function BrowseByType({ counts }: { counts: Partial<Record<SearchPropertyType, number>> | null }) {
  const t = await getTranslations('home');
  const tCard = await getTranslations('card');
  const tiles = TYPES.filter((ty) => counts == null || (counts[ty.value] ?? 0) > 0);
  if (tiles.length === 0) return null;

  return (
    <section aria-labelledby="home-types-title" className="py-16 lg:py-20">
      <PageContainer>
        <h2 id="home-types-title" className="text-2xl font-bold heading-1 sm:text-3xl">
          {t('browseByTypeTitle')}
        </h2>
        <ul className="mt-8 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {tiles.map(({ value, key, icon: Icon }) => (
            <li key={value}>
              <Link
                href={{ pathname: '/listings', query: { property_type: value } }}
                className="group flex h-full flex-col gap-3 rounded-2xl border border-border bg-card p-4 shadow-sm transition-[border-color,box-shadow] hover:border-brand/40 hover:shadow-md focus-visible:outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
              >
                <span className="grid size-11 place-items-center rounded-xl bg-brand-light text-brand-text" aria-hidden>
                  <Icon className="size-5" />
                </span>
                <span className="font-semibold text-foreground">{tCard(key)}</span>
                {counts && <span className="-mt-2 text-sm text-muted-foreground">{t('typeCount', { count: counts[value] ?? 0 })}</span>}
              </Link>
            </li>
          ))}
        </ul>
      </PageContainer>
    </section>
  );
}
