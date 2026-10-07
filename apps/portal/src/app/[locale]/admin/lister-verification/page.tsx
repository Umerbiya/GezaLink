import { redirect } from 'next/navigation';
import { getMyProfile, getListerVerificationQueue } from '@Gezalink/api';
import { ListerVerificationPanel } from '@/components/lister-verification/ListerVerificationPanel';

export const metadata = { title: 'Lister Verification | Gezalink Portal' };

/**
 * The property-side chase queue, moved out of `/admin/call-center` (stage-3.md
 * Phase 3.1/3.2). Intake chases listers across their cities; an advisor sees only
 * the tasks on their own requirements — that row scoping is
 * `getListerVerificationQueue`'s, not this page's.
 */
const ROLES = ['super_admin', 'intake_agent', 'advisor'];

export default async function ListerVerificationPage() {
  const { data: actor } = await getMyProfile();
  if (!actor || !ROLES.includes(actor.role)) redirect('/admin');

  const { data: rows, error } = await getListerVerificationQueue();
  if (error || !rows) {
    return <div className="p-6 text-destructive">Failed to load the lister-verification queue: {error?.message}</div>;
  }

  return (
    <div className="mx-auto max-w-5xl space-y-6 py-2 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Lister verification</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          The distinct job of chasing an unresponsive lister — an offer that ghosted awaiting the
          owner, or an availability check we couldn’t confirm. Dial the lister, log attempts,
          then resolve: available keeps the listing live; unavailable or unreachable flags it for
          re-verification. Kept separate from the customer inbox so lister-chasing never skews
          conversion metrics.
        </p>
      </div>
      <ListerVerificationPanel rows={rows} />
    </div>
  );
}
