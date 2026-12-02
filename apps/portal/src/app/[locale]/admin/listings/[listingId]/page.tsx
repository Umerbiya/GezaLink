import { redirect } from 'next/navigation';

// The listing's one detail page for staff is the moderation view (S3.3); it shows everything the old page did, plus the checks.
export default async function LegacyListingDetailPage({
  params,
}: {
  params: Promise<{ locale: string; listingId: string }>;
}) {
  const { locale, listingId } = await params;
  redirect(`/${locale}/admin/moderation/listings/${encodeURIComponent(listingId)}`);
}
