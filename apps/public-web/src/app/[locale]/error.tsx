'use client';

import { useTranslations } from 'next-intl';

export default function GlobalError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const t = useTranslations('errors');

  return (
    <div className="flex h-[50vh] flex-col items-center justify-center text-center">
      <h2 className="text-2xl font-bold text-slate-900">{t('globalError')}</h2>
      <p className="mt-2 text-slate-500">{t('globalErrorMessage')}</p>
      <button
        onClick={() => reset()}
        className="mt-6 rounded-lg bg-indigo-600 px-6 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-indigo-700"
      >
        {t('retry')}
      </button>
    </div>
  );
}
