'use client';

import { useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { AlertTriangle } from 'lucide-react';
import * as Sentry from '@sentry/nextjs';

/**
 * Error boundary for the results page (L9) — mobile shows an explicit error state
 * with a retry, so web matches instead of falling through to the app-level error.
 * `reset()` re-runs the failed server render (a fresh search attempt).
 */
export default function ListingsError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useTranslations('errors');

  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <div className="mx-auto max-w-7xl px-4 py-6 sm:px-6 lg:px-8">
      <div className="grid place-items-center rounded-xl border border-dashed border-border py-20 text-center">
        <AlertTriangle className="size-10 text-muted-foreground" />
        <p className="mt-4 text-lg font-medium">{t('listingsErrorTitle')}</p>
        <p className="mt-1 text-sm text-muted-foreground">{t('genericErrorBody')}</p>
        <button
          onClick={reset}
          className="mt-4 rounded-full bg-primary px-6 py-2.5 text-sm font-medium text-primary-foreground hover:opacity-90"
        >
          {t('retry')}
        </button>
      </div>
    </div>
  );
}
