'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Search } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useRouter } from '@/i18n/navigation';
import { parseSearchFilters, filtersToQuery } from '@/lib/search-params';
import { cn } from '@/lib/utils';

/**
 * Free-text search. Merges `q` into the current filter set and navigates to
 * `/listings`, preserving any active filters. Locale-aware via the i18n router.
 */
export function SearchBar({
  placeholder,
  className,
  size = 'md',
}: {
  /** Overrides the default translated placeholder (the home hero passes its own). */
  placeholder?: string;
  className?: string;
  /** `lg` for hero placements; `md` for toolbars. */
  size?: 'md' | 'lg';
}) {
  const t = useTranslations('listings');
  const router = useRouter();
  const searchParams = useSearchParams();
  const [value, setValue] = useState(searchParams.get('q') ?? '');

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    const filters = parseSearchFilters(searchParams);
    const next = { ...filters, q: value.trim() || undefined };
    router.push({ pathname: '/listings', query: filtersToQuery(next) });
  };

  const lg = size === 'lg';

  return (
    <form onSubmit={submit} className={cn('group relative', className)} role="search">
      <Search
        className={cn(
          'pointer-events-none absolute top-1/2 -translate-y-1/2 text-muted-foreground transition-colors group-focus-within:text-brand',
          lg ? 'left-5 size-5' : 'left-4 size-[18px]',
        )}
        aria-hidden
      />
      <input
        type="search"
        value={value}
        onChange={(e) => setValue(e.target.value)}
        placeholder={placeholder ?? t('searchPlaceholder')}
        aria-label={t('searchAria')}
        maxLength={200}
        className={cn(
          'w-full rounded-full border border-border bg-card text-foreground shadow-sm outline-none transition-[border-color,box-shadow] placeholder:text-muted-foreground/80 hover:border-foreground/20 focus-visible:border-brand focus-visible:ring-4 focus-visible:ring-brand/15',
          lg ? 'h-14 pl-13 pr-32 text-base' : 'h-12 pl-11 pr-28 text-sm',
        )}
      />
      <button
        type="submit"
        className={cn(
          'absolute right-1.5 top-1/2 -translate-y-1/2 rounded-full bg-primary font-semibold text-primary-foreground transition-colors hover:bg-brand-dark focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-card',
          lg ? 'h-11 px-6 text-sm' : 'h-9 px-5 text-sm',
        )}
      >
        {t('searchButton')}
      </button>
    </form>
  );
}
