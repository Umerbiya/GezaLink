'use client';

import { Plus, X } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { VIEWING_LIMITS } from '@Gezalink/core-sdk/viewings';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { pickerDays, TIME_OPTIONS, type PickerRow } from '@/lib/viewings';

/**
 * One to three times for a viewing (S5.3, spec `engagement.md` §3): a day and a half-hour start per row, 30 minutes long, in Addis Ababa
 * time. The picker offers today to thirty days ahead; "at least two hours from now" and "no overlap" are the server's rules and
 * `validateViewingSlots` checks them before the round trip, so the picker does not hide a start that is too soon, it lets the check say so.
 * Rows are plain controlled fields (a native date input and a select), which is what a phone keyboard and a screen reader do best.
 */
export function SlotPicker({ rows, onChange, idPrefix = 'slot' }: { rows: PickerRow[]; onChange: (rows: PickerRow[]) => void; idPrefix?: string }) {
  const t = useTranslations('viewings.picker');
  const { min, max } = pickerDays();
  const set = (i: number, patch: Partial<PickerRow>) => onChange(rows.map((r, j) => (j === i ? { ...r, ...patch } : r)));

  return (
    <fieldset className="space-y-3">
      <legend className="text-sm font-medium">{t('legend')}</legend>
      <p className="text-xs text-muted-foreground">{t('help', { minutes: VIEWING_LIMITS.slotDefaultMinutes })}</p>
      <ul className="space-y-2">
        {rows.map((row, i) => (
          <li key={i} className="flex flex-wrap items-end gap-2">
            <label className="min-w-[10rem] flex-1 space-y-1" htmlFor={`${idPrefix}-date-${i}`}>
              <span className="block text-xs text-muted-foreground">{t('day', { n: i + 1 })}</span>
              <Input id={`${idPrefix}-date-${i}`} type="date" required min={min} max={max} value={row.date} onChange={(e) => set(i, { date: e.target.value })} />
            </label>
            <label className="w-28 space-y-1" htmlFor={`${idPrefix}-time-${i}`}>
              <span className="block text-xs text-muted-foreground">{t('time')}</span>
              <select
                id={`${idPrefix}-time-${i}`}
                required
                value={row.time}
                onChange={(e) => set(i, { time: e.target.value })}
                className="h-11 w-full rounded-md border border-input bg-background px-3 text-sm"
              >
                <option value="" disabled>{t('timePlaceholder')}</option>
                {TIME_OPTIONS.map((o) => (
                  <option key={o} value={o}>{o}</option>
                ))}
              </select>
            </label>
            {rows.length > 1 ? (
              <Button type="button" variant="ghost" size="md" aria-label={t('remove', { n: i + 1 })} onClick={() => onChange(rows.filter((_, j) => j !== i))}>
                <X aria-hidden />
              </Button>
            ) : null}
          </li>
        ))}
      </ul>
      {rows.length < VIEWING_LIMITS.maxSlots ? (
        <Button type="button" variant="outline" size="md" onClick={() => onChange([...rows, { date: '', time: '' }])}>
          <Plus aria-hidden />
          {t('add')}
        </Button>
      ) : null}
    </fieldset>
  );
}
