import type { Metadata } from 'next';
import { setRequestLocale, getTranslations } from 'next-intl/server';
import ListingNotFound from '../listings/[id]/not-found';
import { PRIVATE_ROBOTS } from '@/lib/seo';

/**
 * The body of a 404 for a listing address (dec-13 R5.3, F4b). The listing page's own `notFound()` answers 200 once its `loading.tsx` has
 * streamed the shell, and a status cannot be changed after that, so the proxy asks `/api/listing-availability/<id>` and, for a hidden
 * (paused, pending, rejected, draft) or unknown listing, rewrites the address here with status 404. The words are the page's own
 * `not-found.tsx`. A visitor who types `/listing-unavailable` gets the same page with a 200, which is why it is `noindex` (and
 * disallowed in robots.txt), like `/gone`.
 */
export async function generateMetadata({ params }: { params: Promise<{ locale: string }> }): Promise<Metadata> {
  const { locale } = await params;
  const t = await getTranslations({ locale, namespace: 'errors' });
  return { title: t('listingNotFoundMeta'), robots: PRIVATE_ROBOTS };
}

export default async function ListingUnavailablePage({ params }: { params: Promise<{ locale: string }> }) {
  const { locale } = await params;
  setRequestLocale(locale);
  return <ListingNotFound />;
}
