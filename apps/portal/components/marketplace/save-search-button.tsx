'use client';

import { useTranslations } from 'next-intl';

import { useState } from 'react';
import { BookmarkPlus, Check } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { useSavedSearchesStore } from '@/stores/saved-searches';
import { parseSearchFilters, activeFilterCount } from '@/lib/search-params';

/**
 * Saves the current search (URL filters) to the guest store with an auto-named
 * label (§3.5). Persisted locally and synced to the profile on login. No auth
 * required — guests may save searches, same as favorites.
 */
export function SaveSearchButton() {
  const t = useTranslations('common');
  const searchParams = useSearchParams();
  const add = useSavedSearchesStore((s) => s.add);
  const [saved, setSaved] = useState(false);

  const filters = parseSearchFilters(searchParams);
  const hasCriteria = activeFilterCount(filters) > 0 || Boolean(filters.q);

  const onSave = () => {
    add(filters);
    setSaved(true);
    setTimeout(() => setSaved(false), 2500);
  };

  return (
    <button
      type="button"
      disabled={!hasCriteria || saved}
      onClick={onSave}
      className="inline-flex h-9 items-center gap-1.5 rounded-md border border-border bg-background px-3 text-sm font-medium transition-colors hover:bg-muted disabled:opacity-50"
    >
      {saved ? <Check className="size-4 text-primary" /> : <BookmarkPlus className="size-4" />}
      {saved ? t('searchSaved') : t('saveSearch')}
    </button>
  );
}
