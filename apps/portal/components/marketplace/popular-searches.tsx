import { getTranslations } from 'next-intl/server';
import { landingPath, type LandingKey } from '@Gezalink/core-sdk/seo';
import { Link } from '@/i18n/navigation';
import { PageContainer } from '@/components/marketplace/page-shell';
import { buttonVariants } from '@/components/ui/button';

export interface PopularSearch {
  city_name: string;
  city_slug: string;
  type: LandingKey['type'];
  purpose: LandingKey['purpose'];
  count: number;
}

/** Links to the busiest landing pages (S6.6): a crawler and a visitor both get from the home page to `/addis-ababa/apartments-for-rent`. */
export async function PopularSearches({ searches }: { searches: PopularSearch[] }) {
  if (searches.length === 0) return null;
  const t = await getTranslations('home');
  const tl = await getTranslations('landing');
  return (
    <section aria-labelledby="home-landing-title" className="py-16 lg:py-20">
      <PageContainer>
        <h2 id="home-landing-title" className="text-2xl font-bold heading-1 sm:text-3xl">{t('landingTitle')}</h2>
        <p className="mt-2 max-w-lg text-muted-foreground">{t('landingSubtitle')}</p>
        <ul className="mt-6 flex flex-wrap gap-2">
          {searches.map((s) => (
            <li key={`${s.city_slug}-${s.purpose}-${s.type}`}>
              <Link
                href={landingPath(s.city_slug, { type: s.type, purpose: s.purpose })}
                className={buttonVariants({ variant: 'outline', size: 'md', shape: 'pill' })}
              >
                {tl(s.purpose === 'rent' ? 'titleRent' : 'titleSale', { types: tl(`types.${s.type ?? 'all'}`), city: s.city_name })}
              </Link>
            </li>
          ))}
        </ul>
      </PageContainer>
    </section>
  );
}
