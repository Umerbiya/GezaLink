'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { PropertyGrid } from '@/components/marketplace/property-grid';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { sortDeals, type DealSort, type DiscountItem } from '@/lib/discount';
import type { PropertyCardData } from '@/lib/marketplace-types';

type Deal = PropertyCardData & DiscountItem;

/**
 * The `/discounts` sections with a sort control. The page stays statically rendered (ISR), so the
 * sort is client state rather than a query parameter; it re-orders within each section and does
 * not move a listing between "Ending soon" and "Price drops".
 */
export function DealsView({
  sections,
}: {
  sections: { key: 'endingSoon' | 'priceDrops'; items: Deal[] }[];
}) {
  const t = useTranslations('discounts');
  const [sort, setSort] = useState<DealSort>('ending');
  const options: { value: DealSort; label: string }[] = [
    { value: 'ending', label: t('sortEnding') },
    { value: 'discount', label: t('sortDiscount') },
    { value: 'price', label: t('sortPrice') },
  ];

  return (
    <>
      <div className="mt-8 flex justify-end">
        <Select items={options} value={sort} onValueChange={(v) => v && setSort(v as DealSort)}>
          <SelectTrigger size="md" className="w-[200px]" aria-label={t('sortAria')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {options.map((o) => (
              <SelectItem key={o.value} value={o.value}>
                {o.label}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <div className="mt-6 space-y-14">
        {sections.map((section) => (
          <section key={section.key} aria-labelledby={`deals-${section.key}`}>
            <div className="mb-5 flex flex-wrap items-baseline gap-x-3 gap-y-1">
              <h2 id={`deals-${section.key}`} className="text-xl font-bold heading-2 sm:text-2xl">
                {t(`${section.key}Title`)}
              </h2>
              <span className="rounded-full bg-danger-bg px-2.5 py-0.5 text-xs font-bold tabular-nums text-danger-text">
                {section.items.length}
              </span>
              <p className="w-full text-sm text-muted-foreground">{t(`${section.key}Subtitle`)}</p>
            </div>
            <PropertyGrid items={sortDeals(section.items, sort)} />
          </section>
        ))}
      </div>
    </>
  );
}
