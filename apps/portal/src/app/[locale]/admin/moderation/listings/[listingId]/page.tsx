import { notFound } from 'next/navigation';
import { z } from 'zod';
import { getModerationDetailAction } from '@Gezalink/api/modules/listings/actions';
import { ModerationDetailView } from '@/components/moderation/ModerationDetailView';
import { parseTab } from '@/lib/moderation';

export const metadata = { title: 'Review listing | Gezalink Portal' };

export default async function ModerationListingDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ listingId: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const { listingId } = await params;
  const sp = await searchParams;
  // A stray non-uuid segment (an image request resolving against this route) is a 404, not a database error.
  if (!z.string().uuid().safeParse(listingId).success) notFound();

  const res = await getModerationDetailAction(listingId);
  if (res.error?.code === 'NOT_FOUND') notFound();
  if (res.error || !res.data) {
    const denied = res.error?.code === 'FORBIDDEN' || res.error?.code === 'ASSIGNMENT_BLOCKED';
    return (
      <div className="mx-auto max-w-3xl py-10 text-center">
        <p className="text-sm font-medium text-foreground">This listing could not be loaded.</p>
        <p className="mt-1 text-sm text-muted-foreground">
          {denied ? 'Your account cannot moderate listings right now.' : 'Try again in a moment.'}
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl animate-in fade-in slide-in-from-bottom-4 py-2 duration-500">
      <ModerationDetailView detail={res.data} backTab={parseTab(sp.tab)} />
    </div>
  );
}
