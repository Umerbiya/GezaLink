'use client';

import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Lock } from 'lucide-react';
import {
  getMyNotificationPreferencesAction,
  setMyNotificationLocaleAction,
  setMyNotificationPreferenceAction,
} from '@Gezalink/api/modules/notifications/actions';
import type { NotificationLocale, NotificationPreferenceCell } from '@Gezalink/core-sdk/notifications';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { CHANNEL_COLUMNS, preferenceErrorKey, toRows } from '@/lib/notification-prefs';
import { cn } from '@/lib/utils';

export interface PreferencesData {
  locale: NotificationLocale;
  cells: NotificationPreferenceCell[];
}

/**
 * The preference centre (S5.5, spec `engagement.md` §5): a matrix of category by channel, the language the notices are written in, and the
 * rule on the page that billing and security cannot be switched off. Each switch saves on its own and is rolled back, with the reason, if the
 * server refuses. The server is the authority: a locked switch is drawn on and disabled, and the door refuses it anyway.
 *
 * `initial` comes from the server on the member page; the staff settings page has none and the component asks once it has mounted.
 */
export function NotificationPreferences({ initial }: { initial?: PreferencesData }) {
  const t = useTranslations('notificationPrefs');
  const [data, setData] = useState<PreferencesData | null>(initial ?? null);
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [busy, setBusy] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const fail = (error: { code?: string; message?: string }) => {
    const key = preferenceErrorKey(error);
    setProblem(t(key as never));
  };

  useEffect(() => {
    if (initial) return;
    let live = true;
    void getMyNotificationPreferencesAction().then((res) => {
      if (!live) return;
      if (res.error) fail(res.error);
      else setData(res.data);
    });
    return () => {
      live = false;
      if (timer.current) clearTimeout(timer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const flash = () => {
    setSaved(true);
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(() => setSaved(false), 2500);
  };

  const toggle = async (cell: NotificationPreferenceCell, enabled: boolean) => {
    if (!data || cell.locked) return;
    setProblem(null);
    setSaved(false);
    const before = data;
    setData({ ...data, cells: data.cells.map((c) => (c.category === cell.category && c.channel === cell.channel ? { ...c, enabled } : c)) });
    setBusy(true);
    const res = await setMyNotificationPreferenceAction({ category: cell.category, channel: cell.channel, enabled });
    setBusy(false);
    if (res.error) {
      setData(before);
      fail(res.error);
    } else flash();
  };

  const chooseLocale = async (locale: NotificationLocale) => {
    if (!data || data.locale === locale) return;
    setProblem(null);
    setSaved(false);
    const before = data;
    setData({ ...data, locale });
    setBusy(true);
    const res = await setMyNotificationLocaleAction({ locale });
    setBusy(false);
    if (res.error) {
      setData(before);
      fail(res.error);
    } else flash();
  };

  if (!data) {
    return (
      <p role={problem ? 'alert' : 'status'} className="text-sm text-muted-foreground">
        {problem ?? t('loading')}
      </p>
    );
  }

  const rows = toRows(data.cells);

  return (
    <div className="space-y-6">
      <section aria-labelledby="notification-language" className="space-y-2">
        <h2 id="notification-language" className="text-base font-semibold">
          {t('languageTitle')}
        </h2>
        <p className="text-sm text-muted-foreground">{t('languageHint')}</p>
        <div className="flex gap-2" role="group" aria-labelledby="notification-language">
          {(['en', 'am'] as const).map((locale) => (
            <Button
              key={locale}
              type="button"
              size="md"
              variant={data.locale === locale ? 'default' : 'outline'}
              aria-pressed={data.locale === locale}
              disabled={busy}
              onClick={() => void chooseLocale(locale)}
            >
              {t(`locales.${locale}`)}
            </Button>
          ))}
        </div>
      </section>

      <section aria-labelledby="notification-matrix" className="space-y-3">
        <h2 id="notification-matrix" className="text-base font-semibold">
          {t('matrixTitle')}
        </h2>
        <p className="text-sm text-muted-foreground">{t('lockedRule')}</p>

        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[22rem] border-collapse text-left text-sm">
            <caption className="sr-only">{t('matrixTitle')}</caption>
            <thead>
              <tr className="border-b border-border bg-muted/40">
                <th scope="col" className="px-3 py-2 font-medium">
                  {t('categoryHeading')}
                </th>
                {CHANNEL_COLUMNS.map((channel) => (
                  <th key={channel} scope="col" className="w-20 px-2 py-2 text-center font-medium">
                    {t(`channels.${channel}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((row) => (
                <tr key={row.category} className="border-b border-border last:border-0">
                  <th scope="row" className="px-3 py-3 align-top font-normal">
                    <span className="flex items-center gap-1.5 font-medium">
                      {t(`categories.${row.category}.title`)}
                      {row.locked && (
                        <>
                          <Lock aria-hidden className="size-3.5 text-muted-foreground" />
                          <span className="text-xs font-normal text-muted-foreground">{t('alwaysOn')}</span>
                        </>
                      )}
                    </span>
                    <span className="mt-0.5 block text-xs font-normal text-muted-foreground">{t(`categories.${row.category}.hint`)}</span>
                    {row.offByDefault && <span className="mt-0.5 block text-xs font-normal text-muted-foreground">{t('offByDefault')}</span>}
                  </th>
                  {CHANNEL_COLUMNS.map((channel) => {
                    const cell = row.cells[channel];
                    return (
                      <td key={channel} className={cn('px-2 py-3 text-center align-top', !cell && 'text-muted-foreground')}>
                        {cell ? (
                          <Switch
                            checked={cell.enabled}
                            disabled={cell.locked || busy}
                            aria-label={t('switchLabel', { category: t(`categories.${row.category}.title`), channel: t(`channels.${channel}`) })}
                            onCheckedChange={(v) => void toggle(cell, v)}
                          />
                        ) : (
                          <span aria-label={t('notApplicable')}>–</span>
                        )}
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>

        <div aria-live="polite" className="min-h-5 text-sm text-muted-foreground">
          {saved ? t('saved') : null}
        </div>
        {problem && (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{problem}</AlertDescription>
          </Alert>
        )}
      </section>
    </div>
  );
}
