import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getMyProfile } from '@Gezalink/api';
import { getOfferDetail } from '@Gezalink/api/actions/offers';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { OfferEventTimeline } from '@/components/offers/OfferEventTimeline';
import { OfferOutreachPanel } from '@/components/offers/OfferOutreachPanel';
import {
  OFFER_CLOSE_REASON_LABEL, OFFER_STATE_LABEL, OFFER_STATE_VARIANT,
} from '@/components/offers/offer-meta';
import { requirementHref } from '@/components/advisor/advisor-meta';
import { RespondOnBehalfPanel } from '@/components/offers/OfferOnBehalfPanel';
import { Button } from '@/components/ui/button';

export const metadata = { title: 'Offer | Gezalink Portal' };

interface PageProps { params: Promise<{ id: string }> }

const ETB = (v: string) => `${Number(v).toLocaleString('en-US')} ETB`;
const fmtDate = (d: Date | string) => new Date(d).toLocaleDateString();

/**
 *
 * Access is the action's: `getOfferDetail` asks the permission matrix against
 * the real offer row, so an advisor sees only offers on their own requirements
 * and a scoped admin only their scope. `route-rules.ts` is the coarse door.
 *
 * Writing the outreach log is the requirement's **current advisor** only
 * (`canAct`). Answering on a party's behalf follows D4: the advisor for the
 * customer's side, intake / SubCity admin / super admin for the property side.
 */
export default async function OfferDetailPage({ params }: PageProps) {
  const { id } = await params;
  const [{ data: actor }, res] = await Promise.all([getMyProfile(), getOfferDetail(id)]);
  if (!actor) redirect('/admin');
  if (res.error?.code === 'NOT_FOUND') notFound();
  if (res.error?.code === 'FORBIDDEN') redirect('/admin');
  if (res.error || !res.data) {
    return <div className="p-6 text-destructive">Failed to load this offer: {res.error?.message}</div>;
  }
  const offer = res.data;
  const canAct = actor.role === 'advisor' && offer.advisor.id === actor.id;
  // D4: the requirement's advisor answers for the customer, never the property
  // side; intake and SubCity admins answer for the property side after a ghost
  // call. The domain enforces both again — this only decides who is shown a button.
  const showCustomerSide = canAct && offer.state === 'countered';
  const showPropertySide =
    offer.state === 'submitted' && ['intake_agent', 'subcity_admin', 'super_admin'].includes(actor.role);

  return (
    <div className="mx-auto max-w-4xl space-y-6 py-2 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div>
        {offer.requirementId ? (
          <Link href={requirementHref(offer.requirementId, 'offers')} className="text-sm text-muted-foreground hover:text-foreground">
            ← Requirement
          </Link>
        ) : null}
        <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{offer.customer.name ?? 'Unnamed customer'}</h1>
            <Link href={`/admin/listings/${offer.listing.id}`} className="text-sm text-primary hover:underline">
              {offer.listing.title}
            </Link>
            <p className="text-xs text-muted-foreground">{offer.listing.subCity}, {offer.listing.city}</p>
          </div>
          <div className="flex flex-col items-end gap-1.5">
            <Badge variant={OFFER_STATE_VARIANT[offer.state] ?? 'outline'} className="text-sm">
              {OFFER_STATE_LABEL[offer.state] ?? offer.state}
            </Badge>
            {offer.ghost && <Badge variant="destructive">Gone quiet</Badge>}
          </div>
        </div>
        {offer.closeReason && (
          <p className="mt-2 text-sm text-muted-foreground">{OFFER_CLOSE_REASON_LABEL[offer.closeReason] ?? offer.closeReason}</p>
        )}
        {offer.advisor.name && (
          <p className="mt-1 text-xs text-muted-foreground">Advisor: {offer.advisor.name}</p>
        )}
      </div>

      {(showCustomerSide || showPropertySide) && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-muted/30 p-3 text-sm">
          <span className="text-muted-foreground">
            {showCustomerSide ? 'The customer has a counter to answer.' : 'The property side has not answered.'}
          </span>
          <RespondOnBehalfPanel
            offerId={offer.id}
            party={showCustomerSide ? 'tenant' : 'owner'}
            currentAmount={offer.currentAmount}
          />
        </div>
      )}

      {offer.state === 'accepted' && !offer.backupQueuedAt && canAct && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-primary/30 bg-primary/5 p-3 text-sm">
          <span className="text-muted-foreground">
            The offer is accepted. When the customer is ready to sign, capture the Agreement — it takes the reserve.
          </span>
          <Link href={`/admin/agreements/new?offerId=${offer.id}`}>
            <Button size="sm">Customer ready to sign → Agreement</Button>
          </Link>
        </div>
      )}

      {offer.backupQueuedAt && (
        <div className="rounded-lg border border-blue-500/30 bg-blue-500/10 p-3 text-sm text-blue-700 dark:text-blue-400">
          SLA suspended since {new Date(offer.backupQueuedAt).toLocaleString()} — a competing offer won the reserve. This offer will
          resume its clock automatically if that reserve breaks.
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <CardContent className="py-4">
            <div className="text-xs text-muted-foreground">Initial offer</div>
            <div className="text-lg font-semibold tabular-nums">{ETB(offer.initialAmount)}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="py-4">
            <div className="text-xs text-muted-foreground">Current amount</div>
            <div className="text-lg font-semibold tabular-nums">{ETB(offer.currentAmount)}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="py-4">
            <div className="text-xs text-muted-foreground">Move-in</div>
            <div className="text-lg font-semibold">{fmtDate(offer.moveInDate)}</div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Tenant details</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
          <div>
            <div className="text-xs text-muted-foreground">Occupants</div>
            <div>{offer.occupantCount}</div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">Lease</div>
            <div>{offer.leaseDurationMonths ? `${offer.leaseDurationMonths} months` : '—'}</div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">Occupant type</div>
            <div className="capitalize">{offer.occupantType ?? '—'}</div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">Pets</div>
            <div>{offer.hasPets ? 'Yes' : 'No'}</div>
          </div>
        </CardContent>
      </Card>

      {/* Two visually distinct, time-interleaved tracks — never merged. */}
      <div className="grid gap-4 sm:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Negotiation</CardTitle>
          </CardHeader>
          <CardContent>
            <OfferEventTimeline events={offer.events} />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Advisor activity</CardTitle>
          </CardHeader>
          <CardContent>
            <OfferOutreachPanel
              offerId={offer.id}
              requirementId={offer.requirementId}
              state={offer.state}
              awaiting={offer.awaiting}
              ghostAt={offer.ghostAt}
              listerTask={offer.listerTask}
              initialActivities={offer.activities}
              canAct={canAct}
            />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
