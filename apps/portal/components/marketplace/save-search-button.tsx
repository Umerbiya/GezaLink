'use client';

import { useId, useState } from 'react';
import { useTranslations } from 'next-intl';
import { BookmarkPlus, Check } from 'lucide-react';
import { useSearchParams } from 'next/navigation';
import { toast } from 'sonner';
import { ALERT_FREQUENCIES, DEFAULT_ALERT_FREQUENCY, type AlertFrequency } from '@Gezalink/core-sdk/saved-searches';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ChoiceGroup } from '@/components/marketplace/choice-group';
import { useSavedSearchesStore } from '@/stores/saved-searches';
import { useAuthStore } from '@/stores/auth';
import { parseSearchFilters, activeFilterCount } from '@/lib/search-params';

/**
 * Saves the current search (URL filters) with an auto-named label (§3.5) and how often it may alert (S6.3: as new homes appear, once a
 * day, once a week, or never). A guest can save; the search is kept on the device and its alerts start when they sign in, which the
 * dialog says in one line. Persisted locally and synced to the profile on login. The frequency lives in the saved filters
 * (`@Gezalink/core-sdk/saved-searches`), and the hourly cron reads it.
 */
export function SaveSearchButton() {
  const t = useTranslations('savedSearches');
  const tCommon = useTranslations('common');
  const searchParams = useSearchParams();
  const add = useSavedSearchesStore((s) => s.add);
  const signedIn = useAuthStore((s) => Boolean(s.userId));
  const [open, setOpen] = useState(false);
  const [frequency, setFrequency] = useState<AlertFrequency>(DEFAULT_ALERT_FREQUENCY);
  const [saved, setSaved] = useState(false);
  const legendId = useId();

  const filters = parseSearchFilters(searchParams);
  const hasCriteria = activeFilterCount(filters) > 0 || Boolean(filters.q);

  if (!hasCriteria) return null;

  const onSave = () => {
    add(filters, { alert: frequency });
    setOpen(false);
    toast.success(tCommon('searchSaved'));
    setSaved(true);
    setTimeout(() => setSaved(false), 2500);
  };

  return (
    <>
      <Button type="button" variant="ghost" size="md" shape="pill" disabled={saved} onClick={() => setOpen(true)} className="text-sm">
        {saved ? <Check className="text-brand-text" aria-hidden /> : <BookmarkPlus aria-hidden />}
        {saved ? tCommon('searchSaved') : tCommon('saveSearch')}
      </Button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent closeLabel={tCommon('close')}>
          <DialogHeader>
            <DialogTitle>{t('saveDialogTitle')}</DialogTitle>
            <DialogDescription>{t('saveDialogBody')}</DialogDescription>
          </DialogHeader>

          <div className="space-y-3">
            <p id={legendId} className="text-sm font-medium text-foreground">{t('alerts.legend')}</p>
            <ChoiceGroup
              aria-labelledby={legendId}
              value={[frequency]}
              onChange={([next]) => next && setFrequency(next)}
              choices={ALERT_FREQUENCIES.map((f) => ({ value: f, label: t(`alerts.${f}`) }))}
              className="gap-2"
            />
            <p aria-live="polite" className="text-sm text-muted-foreground">{t(`alerts.${frequency}Help`)}</p>
            {frequency !== 'off' && !signedIn && (
              <p className="rounded-lg bg-muted px-3 py-2 text-sm text-muted-foreground">{t('alerts.guestNote')}</p>
            )}
          </div>

          <DialogFooter showCloseButton={false}>
            <Button type="button" variant="outline" size="md" onClick={() => setOpen(false)}>
              {tCommon('cancel')}
            </Button>
            <Button type="button" size="md" onClick={onSave}>
              {tCommon('saveSearch')}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
