import { useTranslations } from 'next-intl';
import Link from 'next/link';

export default function NotFound() {
  const t = useTranslations('errors');

  return (
    <div className="flex h-[50vh] flex-col items-center justify-center text-center px-4">
      <h2 className="text-3xl font-bold text-slate-900">{t('notFound')}</h2>
      <p className="mt-2 text-slate-500">{t('notFoundMessage')}</p>
      
      <div className="mt-6">
        <p className="text-sm font-semibold text-slate-600 mb-3">{t('searchSuggestion')}</p>
        <Link
          href="/"
          className="rounded-lg bg-indigo-600 px-6 py-2.5 text-sm font-semibold text-white transition-colors hover:bg-indigo-700"
        >
          {t('goHome')}
        </Link>
      </div>
    </div>
  );
}
