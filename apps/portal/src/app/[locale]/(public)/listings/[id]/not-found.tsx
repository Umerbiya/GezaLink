import { useTranslations } from 'next-intl';
import { SearchX } from 'lucide-react';
import { Link } from '@/i18n/navigation';

export default function ListingNotFound() {
  const t = useTranslations('errors');
  return (
    <div className="mx-auto grid min-h-[60vh] max-w-lg place-items-center px-4 py-16 text-center">
      <div>
        <SearchX className="mx-auto size-12 text-muted-foreground" />
        <h1 className="mt-4 text-2xl font-bold tracking-tight">{t('listingNotFound')}</h1>
        <p className="mx-auto mt-2 max-w-sm text-sm text-muted-foreground">
          {t('listingNotFoundBody')}
        </p>
        <Link
          href="/listings"
          className="mt-6 inline-block rounded-full bg-primary px-6 py-3 text-sm font-semibold text-primary-foreground hover:opacity-90"
        >
          {t('browseInventory')}
        </Link>
      </div>
    </div>
  );
}
