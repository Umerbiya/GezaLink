import Link from 'next/link';
import { redirect } from 'next/navigation';
import {
  getMyProfile, getAdvisorOfferQueue, getCallCenterWorkstation,
  type AdvisorOfferRow, type OfferPriorityBucket,
} from '@Gezalink/api';
import { CallCenterHub } from '@/components/call-center/CallCenterHub';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { OfferAdvisorActions } from '@/components/call-center/OfferAdvisorActions';

export const metadata = { title: 'Offer Queue | Gezalink Portal' };

const BUCKET_LABEL: Record<OfferPriorityBucket, string> = {
  breached: 'Breached',
  overdue: 'Overdue',
  fresh: 'Fresh',
  buyer_turn: 'Buyer’s turn',
};

const BUCKET_VARIANT: Record<OfferPriorityBucket, 'destructive' | 'default' | 'secondary' | 'outline'> = {
  breached: 'destructive',
  overdue: 'default',
  fresh: 'secondary',
  buyer_turn: 'outline',
};

const ETB = (v: string) => `${Number(v).toLocaleString('en-US')} ETB`;

function waitLabel(hours: number): string {
  if (hours < 1) return '<1h';
  if (hours < 24) return `${Math.round(hours)}h`;
  return `${Math.round(hours / 24)}d`;
}

// Advisors work this queue; call-center agents keep it for their pre-cutover
// assignments; City/SubCity Admins read it as oversight of their own advisors
// (advisor-role plan §5). Mirrors getAdvisorOfferQueue's own gate — which is the
// authoritative one; this only avoids rendering an error page.
const QUEUE_ROLES = ['super_admin', 'call_center_agent', 'advisor', 'city_admin', 'subcity_admin'];
// Oversight is read-only: only the assigned advisor nudges or logs outreach.
const OVERSIGHT_ROLES = ['city_admin', 'subcity_admin'];

export default async function AdvisorOfferQueuePage() {
  const { data: actor } = await getMyProfile();
  if (!actor || !QUEUE_ROLES.includes(actor.role)) redirect('/admin');
  const oversightOnly = OVERSIGHT_ROLES.includes(actor.role);
  // Both oversight roles and super_admin are looking at other people's queues.
  const showAdvisorColumn = oversightOnly || actor.role === 'super_admin';

  // The hub chrome is for the two call-center roles only: an advisor or an
  // overseeing admin lands here from their own sidebar entry and cannot open the
  // other four tabs, so the action returns nothing for them and the strip doesn't
  // render (Phase 6).
  const [{ data: rows, error }, hubRes] = await Promise.all([
    getAdvisorOfferQueue(),
    getCallCenterWorkstation(),
  ]);
  if (error) {
    return <div className="p-6 text-destructive">Failed to load the offer queue: {error.message}</div>;
  }

  const queue = rows ?? [];
  const count = (b: OfferPriorityBucket) => queue.filter((r) => r.priority.bucket === b).length;

  return (
    <div className="max-w-6xl mx-auto py-2 space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <CallCenterHub summary={hubRes.data} role={actor.role} />
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">
          {oversightOnly ? 'Advisor queue' : 'Offer queue'}
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          {oversightOnly
            ? 'Live managed offers held by the advisors you manage, in priority order. Read-only — the assigned advisor chases the owner; a stalled advisor is yours to reassign or block.'
            : 'Managed offers you advise, in priority order. Breached offers surface first — chase the owner so no buyer is left waiting.'}
        </p>
      </div>

      {/* SLA summary tiles */}
      <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
        {(['breached', 'overdue', 'fresh', 'buyer_turn'] as OfferPriorityBucket[]).map((b) => (
          <Card key={b}>
            <CardContent className="py-4">
              <div className="text-2xl font-semibold">{count(b)}</div>
              <div className="text-xs text-muted-foreground mt-0.5">{BUCKET_LABEL[b]}</div>
            </CardContent>
          </Card>
        ))}
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{queue.length} open offer{queue.length === 1 ? '' : 's'}</CardTitle>
        </CardHeader>
        <CardContent>
          {queue.length === 0 ? (
            <p className="text-sm text-muted-foreground py-8 text-center">Nothing in the queue right now.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-muted-foreground border-b">
                    <th className="py-2 pr-3 font-medium">Priority</th>
                    <th className="py-2 pr-3 font-medium">Waiting</th>
                    <th className="py-2 pr-3 font-medium">Buyer</th>
                    <th className="py-2 pr-3 font-medium">Listing</th>
                    <th className="py-2 pr-3 font-medium">Offer</th>
                    <th className="py-2 pr-3 font-medium">Strength</th>
                    <th className="py-2 pr-3 font-medium">Rounds</th>
                    {showAdvisorColumn ? <th className="py-2 pr-3 font-medium">Advisor</th> : null}
                    {oversightOnly ? null : <th className="py-2 pr-3 font-medium text-right">Action</th>}
                  </tr>
                </thead>
                <tbody>
                  {queue.map((r: AdvisorOfferRow) => (
                    <tr id={`offer-row-${r.id}`} key={r.id} className="border-b last:border-0 hover:bg-muted/40 transition-colors scroll-mt-24 target:bg-primary/5">
                      <td className="py-2.5 pr-3">
                        <Badge variant={BUCKET_VARIANT[r.priority.bucket]}>{BUCKET_LABEL[r.priority.bucket]}</Badge>
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums text-muted-foreground">
                        {r.status === 'awaiting_owner' ? waitLabel(r.priority.hours_waiting) : '—'}
                      </td>
                      <td className="py-2.5 pr-3">{r.tenant_name}</td>
                      <td className="py-2.5 pr-3">
                        <Link
                          href={`/admin/listings/${r.listing.id}`}
                          className="text-primary hover:underline font-medium"
                        >
                          {r.listing.title}
                        </Link>
                        <div className="text-xs text-muted-foreground">
                          {r.listing.sub_city}, {r.listing.city}
                        </div>
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums">{ETB(r.current_amount)}</td>
                      <td className="py-2.5 pr-3 tabular-nums text-muted-foreground">
                        {Math.round(r.priority.offer_strength * 100)}%
                      </td>
                      <td className="py-2.5 pr-3 tabular-nums text-muted-foreground">{r.rounds}</td>
                      {showAdvisorColumn ? (
                        <td className="py-2.5 pr-3 text-muted-foreground">{r.advisor_name ?? '—'}</td>
                      ) : null}
                      {oversightOnly ? null : (
                        <td className="py-2.5 pr-3 text-right">
                          <OfferAdvisorActions offerId={r.id} status={r.status} />
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
