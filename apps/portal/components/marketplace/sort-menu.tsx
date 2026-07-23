'use client';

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

const OPTIONS: { value: SearchSort; label: string }[] = [
  { value: 'newest', label: 'Newest first' },
  { value: 'price_asc', label: 'Price: Low to High' },
  { value: 'price_desc', label: 'Price: High to Low' },
  { value: 'relevance', label: 'Relevance' },
];

export function SortMenu() {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const current = (searchParams.get('sort') as SearchSort) ?? 'newest';

  const onChange = (sort: SearchSort | null) => {
    if (!sort) return;
    const filters = parseSearchFilters(searchParams);
    router.push({ pathname, query: filtersToQuery({ ...filters, sort }) });
  };

  return (
    <Select value={current} onValueChange={onChange}>
      <SelectTrigger className="w-[180px]" aria-label="Sort listings">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {OPTIONS.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
