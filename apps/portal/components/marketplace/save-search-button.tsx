'use client';

import { useTranslations } from 'next-intl';

import { useState } from 'react';
import { BookmarkPlus, Check } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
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

  if (!hasCriteria) return null;

  const onSave = () => {
    add(filters);
    toast.success(t('searchSaved'));
    setSaved(true);
    setTimeout(() => setSaved(false), 2500);
  };

  return (
    <Button type="button" variant="ghost" size="md" shape="pill" disabled={saved} onClick={onSave} className="text-sm">
      {saved ? <Check className="text-brand-text" aria-hidden /> : <BookmarkPlus aria-hidden />}
      {saved ? t('searchSaved') : t('saveSearch')}
    </Button>
  );
}
