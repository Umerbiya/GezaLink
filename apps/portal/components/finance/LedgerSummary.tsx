import React from 'react';
import { formatETB } from '@Gezalink/core-sdk';
import type { MyCommission } from '@Gezalink/api';
import { Wallet, CheckCircle2, Clock } from 'lucide-react';

// A non-interactive KPI band summarizing the acting user's commission position
// (Stage 10–11). Purely presentational — the clickable filter tiles (StatTile)
// are reserved for list pages; here the figures are a running financial summary.
const TONE: Record<'neutral' | 'emerald' | 'amber', string> = {
  neutral: 'text-foreground bg-muted',
  emerald: 'text-emerald-600 bg-emerald-500/10 dark:text-emerald-400',
  amber: 'text-amber-600 bg-amber-500/10 dark:text-amber-400',
};

function sum(rows: MyCommission[]) {
  // Money is Decimal-safe strings; sum in float only for the header figure.
  return rows.reduce((acc, r) => acc + (Number(r.my_amount) || 0), 0);
}

function Kpi({
  label, value, icon: Icon, tone,
}: {
  label: string;
  value: string;
  icon: React.ComponentType<{ className?: string }>;
  tone: 'neutral' | 'emerald' | 'amber';
}) {
  return (
    <div className="flex items-center gap-3 rounded-xl bg-card p-3.5 ring-1 ring-foreground/10">
      <div className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-lg ${TONE[tone]}`}>
        <Icon className="h-4 w-4" />
      </div>
      <div className="min-w-0">
        <p className="text-lg font-semibold tabular-nums leading-none text-foreground">{value}</p>
        <p className="mt-1 text-xs text-muted-foreground truncate">{label}</p>
      </div>
    </div>
  );
}

export function LedgerSummary({ commissions }: { commissions: MyCommission[] }) {
  const total = sum(commissions);
  const paid = sum(commissions.filter((c) => c.status === 'paid'));
  const outstanding = sum(commissions.filter((c) => c.status !== 'paid'));

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">My Ledger</h1>
        <p className="text-sm text-muted-foreground">
          Your commission across every verified deal, with live payment status and running balance.
        </p>
      </div>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        <Kpi label="Total commission earned" value={formatETB(total.toFixed(2))} icon={Wallet} tone="neutral" />
        <Kpi label="Paid out" value={formatETB(paid.toFixed(2))} icon={CheckCircle2} tone="emerald" />
        <Kpi label="Outstanding" value={formatETB(outstanding.toFixed(2))} icon={Clock} tone="amber" />
      </div>
    </div>
  );
}
