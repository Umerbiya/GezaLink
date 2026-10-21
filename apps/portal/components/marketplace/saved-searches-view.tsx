'use client';

import { useLocale, useTranslations } from 'next-intl';
import { ArrowRight, Search, Trash2 } from 'lucide-react';
import { useSavedSearchesStore } from '@/stores/saved-searches';
import { useAuthStore } from '@/stores/auth';
import { filtersToQuery } from '@/lib/search-params';
import { Link } from '@/i18n/navigation';
import { FindMeDialog } from '@/components/marketplace/find-me-dialog';
import { EmptyState } from '@/components/marketplace/page-shell';
import { Skeleton } from '@/components/marketplace/skeletons';
import { ctaVariants } from '@/components/marketplace/cta';

export function SavedSearchesView() {
  const t = useTranslations('savedSearches');
  const locale = useLocale();
  const hydrated = useSavedSearchesStore((s) => s.hydrated);
  const serverMode = useSavedSearchesStore((s) => s.serverMode);
  const items = useSavedSearchesStore((s) => s.items);
  const remove = useSavedSearchesStore((s) => s.remove);
  const userId = useAuthStore((s) => s.userId);

  // A logged-in user's searches live in the DB and only reach the store once the
  // sync orchestrator flips it into server mode. Until then, show a loading state
  // instead of the "no saved searches" empty state to avoid a false-empty flash.
  const loading = !hydrated || (Boolean(userId) && !serverMode);

  if (loading) {
    return (
      <ul className="space-y-3" aria-busy="true">
        {[0, 1, 2].map((i) => (
          <li key={i} className="rounded-2xl border border-border bg-card p-5">
            <Skeleton className="h-4 w-48" />
            <Skeleton className="mt-2.5 h-3 w-24" />
          </li>
        ))}
      </ul>
    );
  }

  if (items.length === 0) {
    return (
      <EmptyState
        icon={Search}
        title={t('emptyTitle')}
        body={t('emptyBody')}
        action={
          <Link href="/listings" className={ctaVariants()}>
            {t('startSearching')}
          </Link>
        }
      />
    );
  }

  return (
    <ul className="space-y-3">
      {items.map((s) => (
        <li
          key={s.id}
          className="group flex flex-col gap-3 rounded-2xl border border-border bg-card p-4 shadow-sm transition-colors hover:border-brand/30 sm:flex-row sm:items-center sm:gap-4 sm:p-5"
        >
          <Link
            href={{ pathname: '/listings', query: filtersToQuery(s.filters) }}
            className="flex min-w-0 flex-1 items-center gap-3 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-brand-light text-brand" aria-hidden>
              <Search className="size-4" />
            </span>
            <span className="min-w-0">
              <span className="block truncate font-semibold text-foreground">{s.name}</span>
              <span className="block text-xs text-muted-foreground">
                {t('savedOn', { date: new Date(s.createdAt).toLocaleDateString(locale === 'am' ? 'am-ET' : 'en-GB') })}
              </span>
            </span>
            <ArrowRight
              className="ml-auto size-4 shrink-0 text-muted-foreground transition-transform group-hover:translate-x-0.5 group-hover:text-brand"
              aria-hidden
            />
          </Link>
          <div className="flex items-center gap-2 border-t border-border pt-3 sm:border-0 sm:pt-0">
            {/* Per-search: the brief is already written, so this turns the
                passive "tell me if one appears" into "go and look for it". */}
            <FindMeDialog filters={s.filters} savedSearchId={s.id} />
            <button
              type="button"
              aria-label={t('deleteLabel')}
              onClick={() => remove(s.id)}
              className="ml-auto grid size-9 place-items-center rounded-full text-muted-foreground transition-colors hover:bg-danger-bg hover:text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring sm:ml-0"
            >
              <Trash2 className="size-4" aria-hidden />
            </button>
          </div>
        </li>
      ))}
    </ul>
  );
}
