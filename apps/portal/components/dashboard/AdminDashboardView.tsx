import Link from 'next/link';
import type { AdminDashboard } from '@Gezalink/api/modules/admin';

import { Pill } from '@/components/finance/finance-bits';
import { funnelSteps, oldestWord, queueTone, queueWord } from '@/lib/admin-dashboard';
import { money, type Tone } from '@/lib/finance';
import { cn } from '@/lib/utils';

/**
 * The dashboard (S6.1): one page, sections by role. A section the role does not hold arrives as `null` and is simply absent, so
 * nobody sees a tile that is not theirs; every queue tile is a link to the queue it counts. Queue state is a word first and a colour
 * second (`queueWord`). Counts are as of `generated_at`; a reload refreshes them.
 */

function Tile({ label, value, line, extra, tone, href }: {
  label: string;
  value: React.ReactNode;
  line?: React.ReactNode;
  extra?: string | null;
  tone?: Tone;
  href?: string;
}) {
  const body = (
    <div className={cn('h-full rounded-xl border bg-card p-4 transition-colors', href && 'hover:bg-muted/40', tone === 'danger' ? 'border-red-500/40' : 'border-border')}>
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className={cn('mt-1 text-2xl font-semibold tabular-nums', tone === 'danger' ? 'text-red-600 dark:text-red-400' : 'text-foreground')}>{value}</p>
      {line ? <div className="mt-1.5 text-xs text-muted-foreground">{line}</div> : null}
      {extra ? <p className="mt-0.5 text-xs text-muted-foreground">{extra}</p> : null}
    </div>
  );
  return href ? (
    <Link href={href} className="block rounded-xl focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50">
      {body}
    </Link>
  ) : (
    body
  );
}

function QueueLine({ pending, breached, hours }: { pending: number; breached: number; hours: number }) {
  return <Pill tone={queueTone(pending, breached)}>{queueWord(pending, breached, hours)}</Pill>;
}

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="space-y-3" aria-label={title}>
      <div>
        <h2 className="text-base font-semibold text-foreground">{title}</h2>
        {hint ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      </div>
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">{children}</div>
    </section>
  );
}

const n = (v: number) => v.toLocaleString('en-US');

export function AdminDashboardView({ data }: { data: AdminDashboard }) {
  const { moderation: m, payments: p, monetization: mon, platform, sla } = data;
  return (
    <div className="space-y-8">
      {m ? (
        <Section title="Moderation" hint={`Listings wait up to ${sla.moderation_hours} h for a decision, documents ${sla.verification_hours} h.`}>
          <Tile
            label="Listings awaiting review"
            value={n(m.listings_pending)}
            tone={queueTone(m.listings_pending, m.listings_breached)}
            line={<QueueLine pending={m.listings_pending} breached={m.listings_breached} hours={sla.moderation_hours} />}
            extra={oldestWord(m.listings_oldest_minutes, m.listings_pending)}
            href="/admin/moderation/listings"
          />
          <Tile label="Spot checks to review" value={n(m.spot_checks_open)} href="/admin/moderation/listings?tab=spot_check" />
          <Tile label="Open reports" value={n(m.reports_open)} href="/admin/moderation/reports" />
          <Tile
            label="Verifications waiting"
            value={n(m.verifications_pending)}
            tone={queueTone(m.verifications_pending, m.verifications_breached)}
            line={<QueueLine pending={m.verifications_pending} breached={m.verifications_breached} hours={sla.verification_hours} />}
            extra={oldestWord(m.verifications_oldest_minutes, m.verifications_pending)}
            href="/admin/verifications"
          />
        </Section>
      ) : null}

      {p ? (
        <Section title="Payments" hint={`A receipt should be answered within ${sla.payment_hours} h. Revenue counts confirmed orders, by Addis Ababa day.`}>
          <Tile
            label="Receipts waiting"
            value={n(p.receipts_waiting)}
            tone={queueTone(p.receipts_waiting, p.receipts_breached)}
            line={<QueueLine pending={p.receipts_waiting} breached={p.receipts_breached} hours={sla.payment_hours} />}
            extra={oldestWord(p.receipts_oldest_minutes, p.receipts_waiting)}
            href="/admin/payments"
          />
          <Tile label="Orders awaiting the buyer" value={n(p.awaiting_payment_orders)} href="/admin/orders?status=awaiting_payment" />
          <Tile label="Revenue today (ETB)" value={money(p.revenue_today.total)} extra={`${n(p.revenue_today.orders)} ${p.revenue_today.orders === 1 ? 'order' : 'orders'}`} href="/admin/revenue" />
          <Tile label="Revenue this month (ETB)" value={money(p.revenue_month.total)} extra={`${n(p.revenue_month.orders)} ${p.revenue_month.orders === 1 ? 'order' : 'orders'}`} href="/admin/revenue" />
        </Section>
      ) : null}

      <Section title="Marketplace">
        <Tile label="Live listings" value={n(platform.listings_active)} />
        <Tile label="New listings" value={n(platform.listings_new_today)} extra={`today, ${n(platform.listings_new_7d)} in the last 7 days`} />
        <Tile label="New members" value={n(platform.users_new_today)} extra={`today, ${n(platform.users_new_7d)} in the last 7 days`} />
      </Section>

      {mon ? (
        <>
          <Section title="Boosts and plans">
            <Tile
              label="Live boosts"
              value={n(mon.boosts_live.premium + mon.boosts_live.featured)}
              extra={`${n(mon.boosts_live.premium)} Premium, ${n(mon.boosts_live.featured)} Featured, ${n(mon.boosts_scheduled)} scheduled`}
            />
            <Tile
              label="Active subscriptions"
              value={n(mon.subscriptions.active)}
              tone={mon.subscriptions.past_due > 0 ? 'info' : 'neutral'}
              extra={mon.subscriptions.past_due > 0 ? `${n(mon.subscriptions.past_due)} past due, in their grace period` : 'None past due'}
            />
            {mon.subscriptions.by_plan.map((plan) => (
              <Tile key={plan.code} label={`${plan.name} plan`} value={n(plan.active)} extra={plan.past_due > 0 ? `${n(plan.past_due)} past due` : null} />
            ))}
          </Section>
          <Funnel funnel={mon.funnel} />
        </>
      ) : null}

      <p className="text-xs text-muted-foreground">As of {new Date(data.generated_at).toLocaleTimeString('en-GB', { timeZone: 'Africa/Addis_Ababa', hour: '2-digit', minute: '2-digit' })} Addis Ababa time. Reload to refresh.</p>
    </div>
  );
}

function Funnel({ funnel }: { funnel: NonNullable<AdminDashboard['monetization']>['funnel'] }) {
  const steps = funnelSteps(funnel);
  return (
    <section className="space-y-3" aria-label="Listing funnel">
      <div>
        <h2 className="text-base font-semibold text-foreground">From draft to live</h2>
        <p className="text-xs text-muted-foreground">Listings created in the last {funnel.days} days, and how far they got.</p>
      </div>
      <ol className="space-y-3 rounded-xl border border-border bg-card p-4">
        {steps.map((step) => (
          <li key={step.key}>
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="font-medium text-foreground">{step.label}</span>
              <span className="tabular-nums text-foreground">
                {n(step.count)} <span className="text-xs text-muted-foreground">({step.percent}%)</span>
              </span>
            </div>
            <div className="mt-1 h-2 rounded-full bg-muted" role="presentation">
              <div className="h-2 rounded-full bg-primary" style={{ width: `${step.percent}%` }} />
            </div>
            <p className="mt-1 text-xs text-muted-foreground">{step.detail}</p>
          </li>
        ))}
      </ol>
    </section>
  );
}
