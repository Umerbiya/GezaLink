'use client';

import { useCallback, useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { AlertTriangle, CheckCircle2, CircleAlert, Loader2 } from 'lucide-react';
import { previewChecksAction } from '@Gezalink/api/modules/listings/actions';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { stepForField, type WizardStep } from '@/lib/listing-wizard';

type Status = 'pass' | 'warn' | 'fail';
interface CheckRow { check: string; status: Status; details: Record<string, unknown> }
export interface ChecksState { rows: CheckRow[]; summary: { pass: number; warn: number; fail: number } }

const VARIANT: Record<Status, 'success' | 'warning' | 'deal'> = { pass: 'success', warn: 'warning', fail: 'deal' };
const ICON = { pass: CheckCircle2, warn: AlertTriangle, fail: CircleAlert } as const;

/**
 * The review step's live results: the six automated checks of spec §2 as the service would run them right now, stored nowhere
 * (`previewChecks`). The lister reads the same rows the moderator will, and each failing field points back to its step.
 */
export function ReviewChecks({ listingId, refreshKey, onResult, onGoToStep }: {
  listingId: string;
  refreshKey: number;
  onResult: (state: ChecksState | null) => void;
  onGoToStep: (step: WizardStep) => void;
}) {
  const t = useTranslations('wizard.review');
  const [state, setState] = useState<'running' | 'done' | 'failed'>('running');
  const [data, setData] = useState<ChecksState | null>(null);

  const run = useCallback(async () => {
    setState('running');
    const res = await previewChecksAction(listingId);
    if (res.error) {
      setState('failed');
      onResult(null);
      return;
    }
    const next = { rows: res.data.results as CheckRow[], summary: res.data.summary };
    setData(next);
    setState('done');
    onResult(next);
  }, [listingId, onResult]);

  // eslint-disable-next-line react-hooks/set-state-in-effect -- runs the checks on mount and on refresh: `run` sets the running state before it requests them
  useEffect(() => { void run(); }, [run, refreshKey]);

  const message = (r: CheckRow): string => {
    const key = `${r.check}.${r.status}`;
    if (r.check === 'required_fields' && r.status === 'fail') {
      const missing = (r.details.missing as string[] | undefined) ?? [];
      return t('messages.required_fields.fail', { fields: missing.map((f) => (t.has(`missing.${f}`) ? t(`missing.${f}` as never) : f)).join(', ') });
    }
    if (r.check === 'duplicate_photos' && r.status !== 'pass') return (t as unknown as (k: string, v?: Record<string, unknown>) => string)(`messages.${key}`, { count: Number(r.details.match_count ?? 0) });
    if (r.check === 'price_sanity' && r.status === 'warn') return t(r.details.below_market ? 'messages.price_sanity.warn_low' : 'messages.price_sanity.warn_high');
    return t.has(`messages.${key}`) ? t(`messages.${key}` as never) : t(`status.${r.status}` as never);
  };

  return (
    <section aria-labelledby="checks-heading" className="rounded-2xl border border-border bg-card p-5 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 id="checks-heading" className="text-base font-semibold">{t('checksTitle')}</h3>
          <p className="mt-0.5 text-sm text-muted-foreground">{t('checksHint')}</p>
        </div>
        <Button type="button" variant="outline" size="md" onClick={() => void run()} disabled={state === 'running'}>{t('rerun')}</Button>
      </div>
      <div aria-live="polite" className="mt-4">
        {state === 'running' && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> {t('running')}</p>}
        {state === 'failed' && <p className="text-sm text-danger-text">{t('checksFailed')}</p>}
        {state === 'done' && data && (
          <ul className="divide-y divide-border">
            {data.rows.map((r) => {
              const Icon = ICON[r.status];
              const missing = r.check === 'required_fields' ? ((r.details.missing as string[] | undefined) ?? []) : [];
              return (
                <li key={r.check} className="flex items-start gap-3 py-3">
                  <Icon className={r.status === 'pass' ? 'mt-0.5 size-5 shrink-0 text-brand-text' : r.status === 'warn' ? 'mt-0.5 size-5 shrink-0 text-gold-text' : 'mt-0.5 size-5 shrink-0 text-danger-text'} aria-hidden />
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                      {t(`checks.${r.check}` as never)}
                      <Badge variant={VARIANT[r.status]} size="sm">{t(`status.${r.status}`)}</Badge>
                    </p>
                    <p className="mt-0.5 text-sm text-muted-foreground">{message(r)}</p>
                    {missing.length > 0 && (
                      <div className="mt-1 flex flex-wrap gap-2">
                        {[...new Set(missing.map(stepForField))].map((step) => (
                          <Button key={step} type="button" variant="brand-link" size="sm" onClick={() => onGoToStep(step)}>{t('fix')}</Button>
                        ))}
                      </div>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </section>
  );
}
