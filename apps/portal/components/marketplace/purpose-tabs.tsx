'use client';

import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useRouter, usePathname } from '@/i18n/navigation';
import { parseSearchFilters, filtersToQuery } from '@/lib/search-params';
import { cn } from '@/lib/utils';
import type { SearchPurpose } from '@/lib/marketplace-types';

export type PurposeTabValue = 'all' | SearchPurpose;

/**
 * Buy · Rent (· All) as pill tabs. Presentational: the value lives with the caller, either local
 * state (the home hero, which has no URL yet) or `UrlPurposeTabs` (the results toolbars). The
 * tabs switch a view of the same results rather than reveal panels, so there are no tab panels.
 */
export function PurposeTabs({
  value,
  onChange,
  includeAll = true,
  className,
}: {
  value: PurposeTabValue;
  onChange: (next: PurposeTabValue) => void;
  /** The results toolbar keeps "All"; the hero asks the visitor to pick a side. */
  includeAll?: boolean;
  className?: string;
}) {
  const t = useTranslations('listings');
  return (
    <Tabs value={value} onValueChange={(v) => onChange(v as PurposeTabValue)} className={className}>
      <TabsList
        aria-label={t('purposeAria')}
        className="group-data-horizontal/tabs:h-10 rounded-full bg-muted p-1"
      >
        {includeAll && <PurposeTab value="all">{t('purposeAll')}</PurposeTab>}
        <PurposeTab value="sale">{t('purposeBuy')}</PurposeTab>
        <PurposeTab value="rent">{t('purposeRent')}</PurposeTab>
      </TabsList>
    </Tabs>
  );
}

function PurposeTab({ value, children }: { value: PurposeTabValue; children: React.ReactNode }) {
  return (
    <TabsTrigger
      value={value}
      className={cn(
        // An inactive tab is `text-foreground/60` in the shared Tabs (4.44:1 on the muted track); the token is 4.5:1 or better.
        'rounded-full px-4 text-sm text-muted-foreground',
        'data-active:bg-primary data-active:text-primary-foreground dark:data-active:bg-primary dark:data-active:text-primary-foreground',
      )}
    >
      {children}
    </TabsTrigger>
  );
}

/** Mirrors `?purpose` and rewrites it, keeping every other filter and dropping pagination. */
export function UrlPurposeTabs({ includeAll = true, className }: { includeAll?: boolean; className?: string }) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const filters = parseSearchFilters(searchParams);

  return (
    <PurposeTabs
      value={filters.purpose ?? 'all'}
      includeAll={includeAll}
      className={className}
      onChange={(next) =>
        router.push({
          pathname,
          query: filtersToQuery({ ...filters, purpose: next === 'all' ? undefined : next }),
        })
      }
    />
  );
}
