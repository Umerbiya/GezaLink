import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { notFound, redirect } from 'next/navigation';
import { getAgreementWorkspace } from '@Gezalink/api/actions/agreements';

import { AgreementCapture } from '@/components/agreements/AgreementCapture';

type Ref = { offerId: string } | { agreementId: string };

/**
 * The agreement capture screen, shared by `/admin/agreements/[id]` (an existing
 * agreement) and `/admin/agreements/new?offerId=` (reached from an accepted offer
 * or a completed showing). `new` for an offer that already has an agreement goes to
 * it — one live agreement per offer is the working assumption of every entry point.
 *
 * Access is the action's: `getAgreementWorkspace` shows the offer only to someone in
 * its oversight scope, one of its capturers, or its closer, and `route-rules.ts`
 * is the coarse door in front of that.
 */
export async function AgreementScreen({ reference }: { reference: Ref }) {
  const res = await getAgreementWorkspace(reference);
  if (res.error?.code === 'NOT_FOUND') notFound();
  if (res.error?.code === 'FORBIDDEN') redirect('/admin');
  if (res.error || !res.data) {
    return <div className="p-6 text-destructive">Failed to load this agreement: {res.error?.message}</div>;
  }
  const ws = res.data;
  if ('offerId' in reference && ws.agreement) redirect(`/admin/agreements/${ws.agreement.id}`);

  return (
    <div className="mx-auto max-w-2xl space-y-4 pb-10">
      <Link href={`/admin/offers/${ws.offer.id}`} className="inline-flex items-center gap-1 text-sm text-muted-foreground">
        <ArrowLeft className="h-4 w-4" /> Offer
      </Link>
      <h1 className="text-xl font-bold tracking-tight text-foreground">Agreement</h1>
      <AgreementCapture workspace={ws} />
    </div>
  );
}
