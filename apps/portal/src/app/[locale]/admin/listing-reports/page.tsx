import { redirect } from 'next/navigation';

// v1 `listing-reports` is `moderation/reports` since S3.3 (spec roles-and-permissions §4); old bookmarks and stored
// notification links keep working.
export default async function LegacyListingReportsPage({
  params,
  searchParams,
}: {
  params: Promise<{ locale: string }>;
  searchParams: Promise<{ status?: string }>;
}) {
  const { locale } = await params;
  const { status } = await searchParams;
  redirect(`/${locale}/admin/moderation/reports${status ? `?status=${encodeURIComponent(status)}` : ''}`);
}
