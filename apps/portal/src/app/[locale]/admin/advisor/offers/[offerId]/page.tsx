import Link from 'next/link';
import { redirect, notFound } from 'next/navigation';
import { getMyProfile, getAdvisorOfferDetail } from '@Gezalink/api';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { OfferEventTimeline } from '@/components/advisor/OfferEventTimeline';
import { OfferOutreachPanel } from '@/components/advisor/OfferOutreachPanel';

export const metadata = { title: 'Offer | Gezalink Portal' };

interface PageProps { params: Promise<{ offerId: string }> }

const STATUS_LABEL: Record<string, string> = {
  awaiting_owner: 'Awaiting owner',
  awaiting_tenant: 'Negotiating',
  accepted: 'Accepted',
  declined: 'Declined',
  withdrawn: 'Withdrawn',
  auto_declined: 'Auto-declined',
  fell_through: 'Fell through',
  ghost: 'Ghosted',
  expired: 'Expired',
};

const STATUS_VARIANT: Record<string, 'destructive' | 'default' | 'secondary' | 'outline'> = {
  awaiting_owner: 'default',
  awaiting_tenant: 'outline',
  accepted: 'secondary',
  declined: 'destructive',
  withdrawn: 'secondary',
  auto_declined: 'destructive',
  fell_through: 'destructive',
  ghost: 'destructive',
  expired: 'secondary',
};

const ETB = (v: string) => `${Number(v).toLocaleString('en-US')} ETB`;

function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString();
}

// Same role list as the route-rule prefix (§1) and getAdvisorOfferDetail's own
// gate — this only avoids rendering an error page; the action is authoritative.
const DETAIL_ROLES = ['super_admin', 'advisor', 'city_admin', 'subcity_admin'];
// Read-only oversight — mirrors ADVISOR_ACTION_ROLES in offers.ts: only the
// assigned advisor (or super_admin) may log outreach on a case that isn't theirs.
const CAN_ACT_ROLES = ['super_admin', 'advisor'];

/**
 * The advisor offer detail page (Phase 4 —
 * docs/advisor/sep_25_implementationplan.md §2.10, §4 Phase 4). The missing
 * per-offer route: terms, the negotiation thread, the staff outreach log, and
 * — when the offer has ghosted — the lister-verification chase riding
 * alongside it, all on one page so nothing requires leaving it. Reached from
 * the offer queue (/admin/call-center/offers), which now includes an
 * advisor's own ghosted offers for exactly this reason.
 */
export default async function AdvisorOfferDetailPage({ params }: PageProps) {
  const { offerId } = await params;
  const { data: actor } = await getMyProfile();
  if (!actor || !DETAIL_ROLES.includes(actor.role)) redirect('/admin');

  const { data: offer, error } = await getAdvisorOfferDetail(offerId);
  if (error?.code === 'NOT_FOUND') notFound();
  if (error || !offer) {
    return <div className="p-6 text-destructive">Failed to load this offer: {error?.message}</div>;
  }

  const canAct = CAN_ACT_ROLES.includes(actor.role);

  return (
    <div className="max-w-4xl mx-auto py-2 space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div>
        <Link href="/admin/call-center/offers" className="text-sm text-muted-foreground hover:text-foreground">
          ← Offer queue
        </Link>
        <div className="flex items-start justify-between gap-3 mt-2 flex-wrap">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight">{offer.tenant_name}</h1>
            <Link href={`/admin/listings/${offer.listing.id}`} className="text-sm text-primary hover:underline">
              {offer.listing.title}
            </Link>
            <p className="text-xs text-muted-foreground">{offer.listing.sub_city}, {offer.listing.city}</p>
          </div>
          <Badge variant={STATUS_VARIANT[offer.status] ?? 'outline'} className="text-sm">
            {STATUS_LABEL[offer.status] ?? offer.status}
          </Badge>
        </div>
      </div>

      {offer.backup_queued_at && (
        <div className="rounded-lg border border-blue-500/30 bg-blue-500/10 p-3 text-sm text-blue-700 dark:text-blue-400">
          SLA suspended since {new Date(offer.backup_queued_at).toLocaleString()} — a competing offer won the reserve. This offer will
          resume its clock automatically if that reserve breaks.
        </div>
      )}

      <div className="grid gap-3 sm:grid-cols-3">
        <Card>
          <CardContent className="py-4">
            <div className="text-xs text-muted-foreground">Initial offer</div>
            <div className="text-lg font-semibold tabular-nums">{ETB(offer.initial_amount)}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="py-4">
            <div className="text-xs text-muted-foreground">Current amount</div>
            <div className="text-lg font-semibold tabular-nums">{ETB(offer.current_amount)}</div>
          </CardContent>
        </Card>
        <Card>
          <CardContent className="py-4">
            <div className="text-xs text-muted-foreground">Move-in</div>
            <div className="text-lg font-semibold">{fmtDate(offer.move_in_date)}</div>
          </CardContent>
        </Card>
      </div>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Buyer details</CardTitle>
        </CardHeader>
        <CardContent className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
          <div>
            <div className="text-xs text-muted-foreground">Occupants</div>
            <div>{offer.occupant_count}</div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">Lease</div>
            <div>{offer.lease_duration_months ? `${offer.lease_duration_months} months` : '—'}</div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">Occupant type</div>
            <div className="capitalize">{offer.occupant_type ?? '—'}</div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">Pets</div>
            <div>{offer.has_pets ? 'Yes' : 'No'}</div>
          </div>
        </CardContent>
      </Card>

      {/* Two visually distinct, time-interleaved tracks — never merged (§2.10). */}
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
              status={offer.status}
              ghostAt={offer.ghost_at}
              listerTask={offer.lister_task}
              initialActions={offer.advisor_actions}
              canAct={canAct}
            />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
