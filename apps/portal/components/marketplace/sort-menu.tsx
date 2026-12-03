'use client';

import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { useRouter, usePathname } from '@/i18n/navigation';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { parseSearchFilters, filtersToQuery } from '@/lib/search-params';
import type { SearchSort } from '@/lib/marketplace-types';

const OPTIONS: { value: SearchSort; key: string }[] = [
  { value: 'relevance', key: 'relevance' },
  { value: 'newest', key: 'newest' },
  { value: 'price_asc', key: 'priceAsc' },
  { value: 'price_desc', key: 'priceDesc' },
];

export function SortMenu() {
  const t = useTranslations('listings');
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const current = (searchParams.get('sort') as SearchSort) ?? 'relevance';

  const onChange = (sort: SearchSort | null) => {
    if (!sort) return;
    const filters = parseSearchFilters(searchParams);
    router.push({ pathname, query: filtersToQuery({ ...filters, sort }) });
  };

  return (
    <Select
      items={OPTIONS.map((o) => ({ value: o.value, label: t(o.key) }))}
      value={current}
      onValueChange={onChange}
    >
      <SelectTrigger size="md" className="w-[180px]" aria-label={t('sortAria')}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {OPTIONS.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {t(o.key)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
