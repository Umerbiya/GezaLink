import { getMyProfile } from '@Gezalink/api';
import { getListing, getEffectiveCommissionRule, getCompanyPaymentAccounts } from '@Gezalink/api';
import { getCloseCandidates } from '@Gezalink/api/actions/agreements';
import { notFound, redirect } from 'next/navigation';
import { CloseDealPicker } from '@/components/transactions/CloseDealPicker';
import { DealClosedForm } from '@/components/transactions/DealClosedForm';
import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { ArrowLeft, Handshake } from 'lucide-react';

interface PageProps {
  params: Promise<{ listingId: string }>;
  searchParams: Promise<{ offerId?: string }>;
}

export async function generateMetadata() {
  return { title: `Close Deal | Gezalink Portal` };
}

const NO_BROKER_SOURCES = new Set(['owner_self_listed', 'subcity_admin_sourced']);
// Matches closeListingDeal's allowed closer roles (packages/api/src/transactions.ts).
const CLOSER_ROLES = ['subcity_admin', 'city_admin', 'local_broker', 'super_admin'];

/**
 * Closing a deal (stage-3.md Phase 3.5, D10): the **designated closer** — the
 * assignment cascade's pick, or `super_admin` for support, never an advisor — picks
 * the accepted offer this deal closes, reads the code off the signed form, and
 * enters it. `getCloseCandidates` is where that authority is judged against this
 * listing; `closeListingDeal` judges it again, and the SQL a third time.
 */
export default async function CloseDealPage({ params, searchParams }: PageProps) {
  const resolved = await params;
  const { offerId: requestedOfferId } = await searchParams;

  const { data: actor } = await getMyProfile();
  if (!actor || !CLOSER_ROLES.includes(actor.role)) {
    redirect('/admin');
  }

  const { data: listing, error } = await getListing(resolved.listingId);
  if (error || !listing) notFound();

  const candidates = await getCloseCandidates(resolved.listingId);
  if (candidates.error?.code === 'FORBIDDEN') {
    return (
      <div className="mx-auto max-w-xl space-y-4 py-8">
        <h1 className="text-xl font-semibold">You are not the assigned closer</h1>
        <p className="text-muted-foreground">
          Only the closer assigned to this listing can close its deal. If you ran the showing or captured the agreement,
          your part is done — the closer reads the code off the form and finishes it.
        </p>
        <Link href={`/admin/listings/${resolved.listingId}`}>
          <Button variant="outline">Back to Listing</Button>
        </Link>
      </div>
    );
  }
  if (candidates.error || !candidates.data) {
    return <div className="p-6 text-destructive">Failed to load this listing&apos;s offers: {candidates.error?.message}</div>;
  }

  // A deal closes one accepted offer; the listing is `under_offer` or `reserved`
  // by the time it does (an active listing is closeable too, for a legacy close).
  if (!['active', 'under_offer', 'reserved'].includes(listing.status)) {
    return (
      <div className="flex h-full flex-col items-center justify-center space-y-4">
        <p className="text-muted-foreground">This listing cannot be closed in its current status.</p>
        <Link href={`/admin/listings/${resolved.listingId}`}>
          <Button variant="outline">Back to Listing</Button>
        </Link>
      </div>
    );
  }

  // Which accepted offer is this deal closing? The one in the URL, if it can be
  // closed; otherwise the closer picks.
  const offer = requestedOfferId
    ? candidates.data.candidates.find((o) => o.offerId === requestedOfferId && o.ready)
    : undefined;
  if (!offer) {
    return (
      <div className="mx-auto max-w-xl space-y-4 py-8">
        <h1 className="text-xl font-semibold">Which offer is this deal closing?</h1>
        {requestedOfferId ? (
          <p className="text-sm text-muted-foreground">
            That offer cannot be closed yet — its signed form has to be photographed first, and a backup offer cannot close.
          </p>
        ) : null}
        <CloseDealPicker listingId={resolved.listingId} data={candidates.data} />
        <Link href={`/admin/listings/${resolved.listingId}`}>
          <Button variant="outline">Back to Listing</Button>
        </Link>
      </div>
    );
  }

  // The exact versioned rule closeListingDeal will freeze on the transaction —
  // the preview and the real split can never diverge (replaces the legacy
  // CommissionSetting lookup, which used a different table than the close).
  const contractType = listing.purpose === 'rent' ? ('rental' as const) : ('sale' as const);
  const { data: rule } = await getEffectiveCommissionRule(
    listing.sub_city?.city_id ?? null,
    contractType,
    listing.listing_source,
  );

  const commissionRule = rule
    ? {
      total_commission_pct: rule.total_commission_pct,
      broker_pct: rule.broker_pct,
      subcity_pct: rule.subcity_pct,
      city_pct: rule.city_pct,
      company_pct: rule.company_pct,
    }
    : null;

  const hasBroker =
    !NO_BROKER_SOURCES.has(listing.listing_source) && !!listing.local_broker_id;

  const cityId = listing.sub_city?.city_id ?? null;
  const { data: paymentAccounts } = await getCompanyPaymentAccounts(cityId, { activeOnly: true });

  return (
    <div className="max-w-2xl mx-auto space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500 py-2">
      <div className="flex items-center gap-4">
        <Link href={`/admin/listings/${resolved.listingId}`}>
          <Button variant="ghost" size="sm" className="text-muted-foreground hover:text-foreground -ml-2">
            <ArrowLeft className="h-4 w-4" /> Back to Listing
          </Button>
        </Link>
      </div>
      <div className="flex items-start gap-3">
        <div className="mt-0.5 flex h-10 w-10 items-center justify-center rounded-lg bg-indigo-500/10">
          <Handshake className="h-5 w-5 text-indigo-400" />
        </div>
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Close Deal</h1>
          <p className="text-sm text-muted-foreground">{listing.title}</p>
          <p className="text-xs text-muted-foreground mt-1">
            Record the price and terms both parties agreed to by phone. The system computes all
            commissions and generates the legal agreement for signatures.
          </p>
        </div>
      </div>

      <DealClosedForm
        listing={listing}
        completedShowings={offer.showings.map((sh) => ({
          id: sh.id,
          created_at: sh.completedAt ?? new Date().toISOString(),
          client: { full_name: offer.customerName },
        }))}
        commissionRule={commissionRule}
        hasBroker={hasBroker}
        offerId={offer.offerId}
        paymentAccounts={paymentAccounts ?? []}
      />
    </div>
  );
}
