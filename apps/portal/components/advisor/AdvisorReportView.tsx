import type { AdvisorReport } from '@Gezalink/api';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

/**
 * docs/advisor/sep_25_implementationplan.md Phase 6, §2.18. A scorecard, not a
 * ledger — no financial/commission figures, matching the plan's own posture.
 */

function pct(x: number): string {
  return `${Math.round(x * 1000) / 10}%`;
}

function StatGrid({ items }: { items: { label: string; value: string }[] }) {
  return (
    <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
      {items.map((c) => (
        <Card key={c.label} className="bg-card border-border shadow-none">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-medium text-muted-foreground">{c.label}</CardTitle>
          </CardHeader>
          <CardContent>
            <div className="text-2xl font-bold text-foreground">{c.value}</div>
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

export function AdvisorReportView({ data }: { data: AdvisorReport }) {
  const { leads, availability, showings, offers, deals, followUps, avgResponseTimeHours } = data;

  return (
    <div className="space-y-6">
      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-foreground">Leads</h2>
        <StatGrid
          items={[
            { label: 'Received', value: leads.received.toLocaleString() },
            { label: 'Contacted', value: `${leads.contacted.toLocaleString()}/${leads.received.toLocaleString()} (${pct(leads.contactRate)})` },
            {
              label: 'Avg. response time',
              value: avgResponseTimeHours === null
                ? '—'
                : avgResponseTimeHours < 1
                  ? `${Math.round(avgResponseTimeHours * 60)}m`
                  : `${Math.round(avgResponseTimeHours * 10) / 10}h`,
            },
            { label: 'Availability checks logged', value: availability.checksLogged.toLocaleString() },
          ]}
        />
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-foreground">Showings</h2>
        <StatGrid
          items={[
            { label: 'Total', value: showings.total.toLocaleString() },
            { label: 'Completed', value: showings.completed.toLocaleString() },
            { label: 'Interested', value: showings.interested.toLocaleString() },
            { label: 'Conversion rate', value: pct(showings.conversionRate) },
          ]}
        />
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-foreground">Offers &amp; negotiations</h2>
        <StatGrid
          items={[
            { label: 'Total offers', value: offers.total.toLocaleString() },
            { label: 'Negotiating', value: offers.negotiating.toLocaleString() },
            { label: 'Accepted', value: offers.accepted.toLocaleString() },
            { label: 'Ghosted', value: offers.ghost.toLocaleString() },
          ]}
        />
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-foreground">Deals &amp; follow-ups</h2>
        <StatGrid
          items={[
            { label: 'Deals closed', value: `${deals.completed.toLocaleString()}/${deals.total.toLocaleString()}` },
            { label: 'Follow-ups due', value: followUps.total.toLocaleString() },
            { label: 'Follow-up completion', value: `${followUps.completed.toLocaleString()}/${followUps.total.toLocaleString()} (${pct(followUps.completionRate)})` },
            { label: 'Follow-ups missed', value: followUps.missed.toLocaleString() },
          ]}
        />
      </section>
    </div>
  );
}
