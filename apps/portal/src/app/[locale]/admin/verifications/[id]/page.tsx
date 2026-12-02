import { notFound } from 'next/navigation';
import { z } from 'zod';
import { getVerificationDetailAction } from '@Gezalink/api/modules/identity/actions';
import { VerificationDetailView } from '@/components/verifications/VerificationDetailView';
import { parseVerificationTab } from '@/lib/verifications';

export const metadata = { title: 'Review verification | Gezalink Portal' };

export default async function VerificationDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ tab?: string }>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  // A stray non-uuid segment is a 404, not a database error.
  if (!z.string().uuid().safeParse(id).success) notFound();

  const res = await getVerificationDetailAction(id);
  if (res.error?.code === 'NOT_FOUND') notFound();
  if (res.error || !res.data) {
    const denied = res.error?.code === 'FORBIDDEN' || res.error?.code === 'ASSIGNMENT_BLOCKED';
    return (
      <div className="mx-auto max-w-3xl py-10 text-center">
        <p className="text-sm font-medium text-foreground">This verification could not be loaded.</p>
        <p className="mt-1 text-sm text-muted-foreground">
          {denied ? 'Your account cannot review verifications right now.' : 'Try again in a moment.'}
        </p>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-7xl animate-in fade-in slide-in-from-bottom-4 py-2 duration-500">
      <VerificationDetailView detail={res.data} backTab={parseVerificationTab(sp.tab)} />
    </div>
  );
}
