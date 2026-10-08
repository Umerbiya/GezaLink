import type { AdvisorReport } from '@Gezalink/api/domain/advisor-report';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';

/**
 * stage-3.md Phase 3.3 — the advisor's scorecard, against requirements. A
 * scorecard, not a ledger: no financial or commission figures (advisors earn no
 * per-deal commission, `workflow_diagnosis.md` D10), so a deal is only a count.
 */

function pct(x: number): string {
  return `${Math.round(x * 1000) / 10}%`;
}

export function formatHours(hours: number | null): string {
  if (hours === null) return '—';
  if (hours < 1) return `${Math.round(hours * 60)}m`;
  return `${Math.round(hours * 10) / 10}h`;
}

function StatGrid({ items }: { items: { label: string; value: string }[] }) {
  return (
    <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
      {items.map((c) => (
        <Card key={c.label} className="border-border bg-card shadow-none">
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
  const { requirements, responsiveness, showings, offers, deals, followUps } = data;
  const n = (v: number) => v.toLocaleString();

  return (
    <div className="space-y-6">
      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-foreground">Requirements</h2>
        <StatGrid
          items={[
            { label: 'Handled', value: n(requirements.handled) },
            { label: 'Live now', value: n(requirements.live) },
            { label: 'Fulfilled', value: `${n(requirements.fulfilled)} (${pct(requirements.fulfilmentRate)} of finished)` },
            { label: 'Cancelled / expired', value: `${n(requirements.cancelled)} / ${n(requirements.expired)}` },
          ]}
        />
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-foreground">Responsiveness</h2>
        <StatGrid
          items={[
            { label: 'Time to first contact', value: formatHours(responsiveness.avgHoursToFirstContact) },
            { label: 'Contacted', value: `${n(responsiveness.contacted)}/${n(requirements.handled)} (${pct(responsiveness.contactRate)})` },
          ]}
        />
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-foreground">Showings</h2>
        <StatGrid
          items={[
            { label: 'On my requirements', value: n(showings.total) },
            { label: 'Completed', value: n(showings.completed) },
            { label: 'Interested', value: `${n(showings.interested)} (${pct(showings.conversionRate)})` },
            { label: 'Showings I ran', value: n(showings.conducted) },
          ]}
        />
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-foreground">Offers</h2>
        <StatGrid
          items={[
            { label: 'Total offers', value: n(offers.total) },
            { label: 'With the property side', value: n(offers.awaitingProperty) },
            { label: 'Awaiting the customer', value: n(offers.awaitingCustomer) },
            { label: 'Accepted', value: n(offers.accepted) },
            { label: 'Gone quiet (ghost)', value: n(offers.ghost) },
          ]}
        />
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold text-foreground">Deals &amp; follow-ups</h2>
        <StatGrid
          items={[
            { label: 'Deals verified', value: `${n(deals.verified)}/${n(deals.total)}` },
            { label: 'Follow-ups', value: n(followUps.total) },
            { label: 'Follow-up completion', value: `${n(followUps.completed)}/${n(followUps.total)} (${pct(followUps.completionRate)})` },
            { label: 'Follow-ups missed', value: n(followUps.missed) },
          ]}
        />
      </section>
    </div>
  );
}
