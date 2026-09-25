import type { AdvisorOfferEventView } from '@Gezalink/api';
import { Badge } from '@/components/ui/badge';
import { UserCog } from 'lucide-react';

/**
 * The terms track on the advisor offer detail page (Phase 4 —
 * docs/advisor/sep_25_implementationplan.md §2.10, §4 Phase 4): the
 * tenant↔owner negotiation thread (OfferEvent), rendered as its own visually
 * distinct list — never merged with the staff track (OfferOutreachPanel).
 * An on-behalf row (actor_type = 'call_center') is still the represented
 * party's decision by construction; it's tagged, not re-attributed.
 */

const TYPE_LABEL: Record<string, string> = {
  offer: 'Offer submitted',
  counter: 'Counteroffer',
  accept: 'Accepted',
  decline: 'Declined',
  withdraw: 'Withdrawn',
  auto_decline: 'Auto-declined',
  fell_through: 'Fell through',
};

const ETB = (v: string) => `${Number(v).toLocaleString('en-US')} ETB`;

function fmt(iso: string) {
  return new Date(iso).toLocaleString();
}

export function OfferEventTimeline({ events }: { events: AdvisorOfferEventView[] }) {
  if (events.length === 0) {
    return <p className="text-sm text-muted-foreground">No negotiation activity yet.</p>;
  }

  return (
    <ul className="space-y-3">
      {events.map((e) => (
        <li key={e.id} className="text-sm">
          <div className="flex items-baseline gap-2 flex-wrap">
            <span className="font-medium">{TYPE_LABEL[e.type] ?? e.type}</span>
            <span className="text-xs text-muted-foreground capitalize">{e.actor_role}</span>
            {e.actor_type === 'call_center' && (
              <Badge variant="outline" className="gap-1 text-xs">
                <UserCog className="h-3 w-3" /> on behalf{e.on_behalf_agent_name ? ` · ${e.on_behalf_agent_name}` : ''}
              </Badge>
            )}
            <span className="text-xs text-muted-foreground">{fmt(e.created_at)}</span>
          </div>
          {e.amount ? <p className="text-muted-foreground">{ETB(e.amount)}</p> : null}
        </li>
      ))}
    </ul>
  );
}
