import Link from 'next/link';
import type { OfferQueueRow } from '@Gezalink/api/domain/offers';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { NewOfferPanel, type OfferListingChoice } from '@/components/offers/NewOfferPanel';
import { GuestOfferPanel, GuestDraftActions } from '@/components/offers/GuestOfferPanel';
import { RespondOnBehalfPanel } from '@/components/offers/OfferOnBehalfPanel';
import { OFFER_STATE_LABEL, OFFER_STATE_VARIANT } from '@/components/offers/offer-meta';
import { formatEtb } from '@/components/intake/intake-meta';

export interface OffersCan {
  draft: boolean;
  /** P3.3: a customer with no app account; staff go through the phone-OTP + SMS-link flow. */
  guestOffer?: boolean;
  submit: boolean;
  respondForCustomer: boolean;
}

/**
 * Offers tab (stage-3.md Phase 3.4): offers on this requirement, grouped by
 * listing, with "New offer" (draft, or submit on behalf with consent) and, on a
 * counter awaiting the customer, "Respond for the customer". Each row opens
 * `/admin/offers/[id]` for the thread and the outreach log.
 *
 * The property-side counterpart ("respond for the owner") is deliberately **not**
 * here: the requirement's advisor must never act for the property side (D4), and
 * this tab is the advisor's. Intake and SubCity admins do it on the offer page.
 */
export function OffersTab({
  requirementId, offers, listings, defaults, can, closed, guestLinks,
}: {
  requirementId: string;
  offers: OfferQueueRow[];
  listings: OfferListingChoice[];
  defaults: { occupantCount: number | null; moveInFrom: string | null; amount: string | null };
  can: OffersCan;
  closed: boolean;
  /** Link state for guest drafts, keyed by offer id; only present for a viewer who may act on them. */
  guestLinks?: Record<string, { expiresAt: string | null; live: boolean }>;
}) {
  const byListing = new Map<string, { title: string; rows: OfferQueueRow[] }>();
  for (const o of offers) {
    const g = byListing.get(o.listing.id) ?? { title: o.listing.title, rows: [] };
    g.rows.push(o);
    byListing.set(o.listing.id, g);
  }

  return (
    <div className="space-y-4">
      {!closed && (
        <div className="flex flex-wrap justify-end gap-2">
          {can.guestOffer && (
            <GuestOfferPanel requirementId={requirementId} listings={listings} defaults={defaults} />
          )}
          <NewOfferPanel requirementId={requirementId} listings={listings} defaults={defaults} canDraft={can.draft} canSubmit={can.submit} />
        </div>
      )}
      {offers.length === 0 ? (
        <Card className="shadow-none"><CardContent className="p-6 text-sm text-muted-foreground">No offers on this requirement yet.</CardContent></Card>
      ) : (
        [...byListing.entries()].map(([listingId, g]) => (
          <Card key={listingId} className="shadow-none">
            <CardHeader className="pb-2">
              <CardTitle className="text-base"><Link href={`/admin/listings/${listingId}`} className="text-primary hover:underline">{g.title}</Link></CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="divide-y divide-border">
                {g.rows.map((o) => (
                  <li key={o.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                    <span>
                      <Link href={`/admin/offers/${o.id}`} className="font-medium text-primary hover:underline">{formatEtb(o.currentAmount)}</Link>
                      <span className="ml-2 text-xs text-muted-foreground">
                        {o.rounds} step{o.rounds === 1 ? '' : 's'} · {o.awaiting ? `waiting on the ${o.awaiting === 'customer' ? 'customer' : 'property side'}` : 'closed'}
                      </span>
                    </span>
                    <span className="flex flex-wrap items-center gap-2">
                      {o.ghost && <Badge variant="destructive">Gone quiet</Badge>}
                      <Badge variant={OFFER_STATE_VARIANT[o.state] ?? 'outline'}>{OFFER_STATE_LABEL[o.state] ?? o.state}</Badge>
                      {!closed && can.guestOffer && o.state === 'draft' && guestLinks && o.id in guestLinks && (
                        <GuestDraftActions offerId={o.id} link={guestLinks[o.id]} />
                      )}
                      {!closed && can.respondForCustomer && o.state === 'countered' && (
                        <RespondOnBehalfPanel offerId={o.id} party="tenant" currentAmount={o.currentAmount} />
                      )}
                    </span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        ))
      )}
    </div>
  );
}
