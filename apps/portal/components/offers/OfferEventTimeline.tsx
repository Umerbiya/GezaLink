import type { OfferEventRow } from '@Gezalink/api/domain/offers';
import { Badge } from '@/components/ui/badge';
import { UserCog } from 'lucide-react';
import { OFFER_EVENT_LABEL } from './offer-meta';

/**
 * The terms track on the offer detail page: the customer↔property negotiation
 * thread (`OfferEvent`), rendered as its own list — never merged with the staff
 * track (`OfferOutreachPanel`). An on-behalf row (`actorType = 'on_behalf'`, the
 * stored value for "staff acted for them") is still the represented party's
 * decision by construction; it is tagged, not re-attributed.
 */

const ETB = (v: string) => `${Number(v).toLocaleString('en-US')} ETB`;

function fmt(d: Date | string) {
  return new Date(d).toLocaleString();
}

export function OfferEventTimeline({ events }: { events: OfferEventRow[] }) {
  if (events.length === 0) {
    return <p className="text-sm text-muted-foreground">No negotiation activity yet.</p>;
  }

  return (
    <ul className="space-y-3">
      {events.map((e) => (
        <li key={e.id} className="text-sm">
          <div className="flex flex-wrap items-baseline gap-2">
            <span className="font-medium">{OFFER_EVENT_LABEL[e.type] ?? e.type}</span>
            <span className="text-xs capitalize text-muted-foreground">{e.actorRole === 'customer' ? 'customer' : 'property side'}</span>
            {e.actorType === 'on_behalf' && (
              <Badge variant="outline" className="gap-1 text-xs">
                <UserCog className="h-3 w-3" /> on behalf{e.onBehalfAgentName ? ` · ${e.onBehalfAgentName}` : ''}
              </Badge>
            )}
            <span className="text-xs text-muted-foreground">{fmt(e.createdAt)}</span>
          </div>
          {e.amount ? <p className="text-muted-foreground">{ETB(e.amount)}</p> : null}
        </li>
      ))}
    </ul>
  );
}
