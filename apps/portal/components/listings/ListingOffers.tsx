'use client';

import React, { useState, useTransition } from 'react';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ChevronDown, ChevronRight, Users, CalendarDays, PawPrint, Tag, Loader2 } from 'lucide-react';
import { formatETB, cn } from '@/lib/utils';
import { formatDate } from '@/components/users/user-meta';
import { getListingOffers, type ListingOfferView } from '@Gezalink/api';

const STATUS_META: Record<string, { label: string; tone: string }> = {
  draft: { label: 'Draft (advisor)', tone: 'bg-muted text-muted-foreground' },
  submitted: { label: 'Awaiting owner', tone: 'bg-amber-500/15 text-amber-600 dark:text-amber-400' },
  countered: { label: 'Awaiting customer', tone: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-400' },
  accepted: { label: 'Accepted', tone: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400' },
  rejected: { label: 'Declined', tone: 'bg-rose-500/15 text-rose-600 dark:text-rose-400' },
  withdrawn: { label: 'Withdrawn', tone: 'bg-muted text-muted-foreground' },
  expired: { label: 'Expired', tone: 'bg-muted text-muted-foreground' },
  fell_through: { label: 'Fell through', tone: 'bg-orange-500/15 text-orange-600 dark:text-orange-400' },
};

const OCCUPANT_LABELS: Record<string, string> = {
  family: 'Family',
  individual: 'Individual',
  students: 'Students',
  company: 'Company',
  other: 'Other',
};

const EVENT_VERB: Record<string, string> = {
  offer: 'offered',
  counter: 'countered at',
  accept: 'accepted',
  decline: 'declined',
  withdraw: 'withdrew',
  auto_decline: 'auto-declined',
  fell_through: 'reported fell through',
};

function eventText(ev: ListingOfferView['events'][number], tenantName: string): string {
  const who = ev.actor_role === 'customer' ? tenantName : 'Owner/broker';
  const verb = EVENT_VERB[ev.type] ?? ev.type;
  const amount = ev.amount != null ? ` ${formatETB(ev.amount)}` : '';
  if (ev.type === 'auto_decline') return 'Closed — another offer was accepted';
  if (ev.type === 'fell_through') return `${who} reported the accepted offer fell through`;
  return `${who} ${verb}${amount}`;
}

function OfferCard({ offer }: { offer: ListingOfferView }) {
  const [open, setOpen] = useState(false);
  const meta = STATUS_META[offer.status] ?? { label: offer.status, tone: 'bg-muted text-muted-foreground' };

  return (
    <div className="rounded-lg border border-border bg-card">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        className="flex w-full items-start justify-between gap-3 p-4 text-left"
      >
        <div className="min-w-0 space-y-1.5">
          <div className="flex items-center gap-2">
            <span className="font-medium text-foreground">{offer.tenant_name}</span>
            <Badge className={cn('border-0', meta.tone)}>{meta.label}</Badge>
          </div>
          <div className="text-lg font-semibold text-foreground">{formatETB(offer.current_amount)}</div>
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <Users className="h-3.5 w-3.5" />
              {offer.occupant_count} occupant{offer.occupant_count === 1 ? '' : 's'}
              {offer.occupant_type ? ` · ${OCCUPANT_LABELS[offer.occupant_type] ?? offer.occupant_type}` : ''}
            </span>
            <span className="inline-flex items-center gap-1">
              <CalendarDays className="h-3.5 w-3.5" />
              Move-in {formatDate(offer.move_in_date)}
              {offer.move_in_end_date ? ` – ${formatDate(offer.move_in_end_date)}` : ''}
              {offer.lease_duration_months ? ` · ${offer.lease_duration_months}-mo lease` : ''}
            </span>
            {offer.has_pets ? (
              <span className="inline-flex items-center gap-1">
                <PawPrint className="h-3.5 w-3.5" />
                Has pets
              </span>
            ) : null}
          </div>
        </div>
        <span className="mt-1 shrink-0 text-muted-foreground">
          {open ? <ChevronDown className="h-4 w-4" /> : <ChevronRight className="h-4 w-4" />}
        </span>
      </button>

      {open ? (
        <div className="space-y-3 border-t border-border p-4">
          <div className="text-xs font-medium uppercase tracking-wide text-muted-foreground">History</div>
          <ol className="space-y-2.5">
            {offer.events.map((ev) => (
              <li key={ev.id} className="flex items-start gap-2.5 text-sm">
                <span className="mt-1.5 h-1.5 w-1.5 shrink-0 rounded-full bg-primary" />
                <div>
                  <div className="text-foreground">{eventText(ev, offer.tenant_name)}</div>
                  <div className="text-xs text-muted-foreground">{formatDate(ev.created_at)}</div>
                </div>
              </li>
            ))}
          </ol>
        </div>
      ) : null}
    </div>
  );
}

export function ListingOffers({
  listingId,
  initialOffers,
  initialCursor,
}: {
  listingId: string;
  initialOffers: ListingOfferView[];
  initialCursor: string | null;
}) {
  const [offers, setOffers] = useState(initialOffers);
  const [cursor, setCursor] = useState(initialCursor);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const loadMore = () => {
    if (!cursor) return;
    setError(null);
    startTransition(async () => {
      const res = await getListingOffers(listingId, cursor);
      if (res.error) {
        setError('Could not load more offers. Try again.');
        return;
      }
      setOffers((prev) => [...prev, ...res.data]);
      setCursor(res.nextCursor);
    });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Tag className="h-5 w-5" />
          Offers
          <span className="text-sm font-normal text-muted-foreground">
            ({offers.length}
            {cursor ? '+' : ''})
          </span>
        </CardTitle>
        <CardDescription>Tenant offers and negotiation history for this listing.</CardDescription>
      </CardHeader>
      <CardContent>
        {offers.length === 0 ? (
          <p className="text-sm text-muted-foreground">No offers on this listing yet.</p>
        ) : (
          <div className="space-y-3">
            {offers.map((o) => (
              <OfferCard key={o.id} offer={o} />
            ))}
          </div>
        )}
        {cursor ? (
          <div className="mt-4 flex flex-col items-center gap-2">
            <Button variant="outline" size="sm" onClick={loadMore} disabled={pending}>
              {pending ? <Loader2 className="mr-2 h-4 w-4 animate-spin" /> : null}
              Load more
            </Button>
            {error ? <p className="text-xs text-destructive">{error}</p> : null}
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
