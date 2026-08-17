import type { Metadata } from 'next';
import { setRequestLocale } from 'next-intl/server';
import { Tag } from 'lucide-react';
import { getDiscountedListings } from '@Gezalink/api/public/search';
import { splitDiscountSections } from '@/lib/discount';
import { PropertyGrid } from '@/components/marketplace/property-grid';
import { Link } from '@/i18n/navigation';

export const metadata: Metadata = { title: 'Deals & discounts · GezaLink' };

// Deals expire by the clock, not a cron — revalidate often so an expired price
// drop never lingers in a cached render (the split helper re-checks at read time).
export const revalidate = 60;

const SECTION_META = {
  endingSoon: {
    title: 'Ending soon',
    subtitle: 'These price drops expire within the next 24 hours.',
  },
  priceDrops: {
    title: 'Price drops',
    subtitle: 'Recently reduced — grab them before the deal ends.',
  },
} as const;

export default async function DiscountsPage({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  setRequestLocale(locale);

  const items = await getDiscountedListings();
  const { endingSoon, priceDrops } = splitDiscountSections(items);
  const sections = [
    { key: 'endingSoon' as const, data: endingSoon },
    { key: 'priceDrops' as const, data: priceDrops },
  ].filter((s) => s.data.length > 0);

  return (
    <div className="mx-auto max-w-7xl px-4 py-8 sm:px-6 lg:px-8">
      <header>
        <p className="text-[11px] font-bold uppercase tracking-wider text-[var(--danger)]">
          Limited-time
        </p>
        <h1 className="mt-1 text-2xl font-bold tracking-tight">Deals &amp; discounts</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Owner-set price drops, live right now. Prices revert automatically when the timer ends.
        </p>
      </header>

      {sections.length === 0 ? (
        <div className="mt-10 grid place-items-center rounded-xl border border-dashed border-border py-20 text-center">
          <div className="grid size-16 place-items-center rounded-full bg-[var(--danger)]/10">
            <Tag className="size-6 text-[var(--danger)]" />
          </div>
          <p className="mt-4 text-lg font-medium">No active discounts right now</p>
          <p className="mt-1 max-w-sm text-sm text-muted-foreground">
            Check back soon — price drops appear here the moment owners post them.
          </p>
          <Link
            href="/listings"
            className="mt-4 rounded-full bg-brand px-4 py-2 text-sm font-medium text-primary-foreground hover:opacity-90"
          >
            Browse all listings
          </Link>
        </div>
      ) : (
        <div className="mt-8 space-y-12">
          {sections.map((section) => {
            const meta = SECTION_META[section.key];
            return (
              <section key={section.key}>
                <div className="mb-4 flex items-center gap-2">
                  <h2 className="text-xl font-bold tracking-tight">{meta.title}</h2>
                  <span className="rounded-full bg-[var(--danger)]/10 px-2 py-0.5 text-xs font-bold text-[var(--danger)]">
                    {section.data.length}
                  </span>
                </div>
                <p className="mb-5 text-sm text-muted-foreground">{meta.subtitle}</p>
                <PropertyGrid items={section.data} />
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
