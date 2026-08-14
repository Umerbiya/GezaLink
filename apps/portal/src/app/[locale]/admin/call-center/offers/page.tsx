import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getMyProfile, getAdvisorOfferQueue, type AdvisorOfferRow, type OfferPriorityBucket } from '@Gezalink/api';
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

export default async function AdvisorOfferQueuePage() {
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'call_center_agent'].includes(actor.role)) redirect('/admin');

  const { data: rows, error } = await getAdvisorOfferQueue();
  if (error) {
    return <div className="p-6 text-destructive">Failed to load the offer queue: {error.message}</div>;
  }

  const queue = rows ?? [];
  const count = (b: OfferPriorityBucket) => queue.filter((r) => r.priority.bucket === b).length;

  return (
    <div className="max-w-6xl mx-auto py-2 space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Offer queue</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Managed offers you advise, in priority order. Breached offers surface first — chase the owner so no
          buyer is left waiting.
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
                    {actor.role === 'super_admin' ? <th className="py-2 pr-3 font-medium">Advisor</th> : null}
                    <th className="py-2 pr-3 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {queue.map((r: AdvisorOfferRow) => (
                    <tr key={r.id} className="border-b last:border-0 hover:bg-muted/40 transition-colors">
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
                      {actor.role === 'super_admin' ? (
                        <td className="py-2.5 pr-3 text-muted-foreground">{r.advisor_name ?? '—'}</td>
                      ) : null}
                      <td className="py-2.5 pr-3 text-right">
                        <OfferAdvisorActions offerId={r.id} status={r.status} />
                      </td>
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
