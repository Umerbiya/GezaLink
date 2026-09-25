import { redirect } from 'next/navigation';
import { getMyProfile, getListerVerificationQueue, getCallCenterWorkstation } from '@Gezalink/api';
import { ListerVerificationPanel } from '@/components/call-center/ListerVerificationPanel';
import { CallCenterHub } from '@/components/call-center/CallCenterHub';

export const metadata = { title: 'Lister Verification | Gezalink Portal' };

export default async function ListerVerificationPage() {
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'call_center_agent'].includes(actor.role)) redirect('/admin');

  const [{ data: rows, error }, hubRes] = await Promise.all([
    getListerVerificationQueue(),
    getCallCenterWorkstation(),
  ]);
  if (error || !rows) {
    return <div className="p-6 text-destructive">Failed to load the lister-verification queue: {error?.message}</div>;
  }

  return (
    <div className="max-w-5xl mx-auto py-2 space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <CallCenterHub summary={hubRes.data} role={actor.role} />
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Lister verification</h1>
        <p className="text-sm text-muted-foreground mt-1">
          §3 the distinct job of chasing an unresponsive lister — an offer that ghosted awaiting the
          owner, or a Path-A availability check we couldn’t confirm. Dial the lister, log attempts,
          then resolve: available keeps the listing live; unavailable or unreachable flags it for
          re-verification. Kept separate from the tenant lead queue so lister-chasing never skews
          conversion metrics.
        </p>
      </div>
      <ListerVerificationPanel rows={rows} />
    </div>
  );
}
