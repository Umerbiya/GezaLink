'use client';

import React, { useMemo, useState, useTransition } from 'react';
import { createCommissionRule, type CommissionRuleDTO } from '@Gezalink/api';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from '@/components/ui/dialog';
import { Loader2, History, Pencil, CheckCircle2, AlertCircle } from 'lucide-react';
import { CONTRACT_TYPES, LISTING_SOURCES, type ContractTypeValue, type ListingSourceValue } from '@/components/commission/commission-meta';

type ContractType = ContractTypeValue;
type ListingSource = ListingSourceValue;

const PLATFORM = 'platform';

// ── Decimal-safe percent<->fraction (string shift, no float) ──────────────────
function shiftDecimal(num: string, places: number): string {
  let s = num.trim();
  if (s === '') return '0';
  const neg = s.startsWith('-');
  if (neg) s = s.slice(1);
  s = s.replace('+', '');
  const [intPart = '0', fracPart = ''] = s.split('.');
  const digits = (intPart + fracPart).replace(/^0+/, '') || '0';
  if (digits === '0') return '0';
  const pointFromRight = fracPart.length - places;
  let result: string;
  if (pointFromRight <= 0) {
    result = digits + '0'.repeat(-pointFromRight);
  } else if (pointFromRight >= digits.length) {
    result = '0.' + digits.padStart(pointFromRight, '0');
  } else {
    const idx = digits.length - pointFromRight;
    result = digits.slice(0, idx) + '.' + digits.slice(idx);
  }
  if (result.includes('.')) result = result.replace(/0+$/, '').replace(/\.$/, '');
  return (neg ? '-' : '') + (result === '' ? '0' : result);
}
const pctToFraction = (p: string) => shiftDecimal(p, -2);
const fractionToPct = (f: string) => shiftDecimal(f, 2);

const key = (cityId: string | null, ct: string, ls: string) => `${cityId ?? PLATFORM}|${ct}|${ls}`;

function splitSummary(r: CommissionRuleDTO): string {
  return `${fractionToPct(r.company_pct)}/${fractionToPct(r.city_pct)}/${fractionToPct(r.subcity_pct)}/${fractionToPct(r.broker_pct)}`;
}

interface DialogState {
  open: boolean;
  contractType: ContractType;
  listingSource: ListingSource;
  existing: CommissionRuleDTO | null;
}

interface HistoryState {
  contractType: ContractType;
  listingSource: ListingSource;
}

export function CommissionRuleManager({
  initialRules,
  cities,
}: {
  initialRules: CommissionRuleDTO[];
  cities: { id: string; name: string }[];
}) {
  const [rules, setRules] = useState(initialRules);
  const [scope, setScope] = useState<string>(PLATFORM); // PLATFORM or a cityId
  const scopeCityId = scope === PLATFORM ? null : scope;

  const [dialog, setDialog] = useState<DialogState | null>(null);
  const [form, setForm] = useState({ total: '', company: '', city: '', subcity: '', broker: '' });
  const [error, setError] = useState<string | null>(null);
  const [history, setHistory] = useState<HistoryState | null>(null);
  const [busy, startTransition] = useTransition();

  // Currently-open rule per (scope, contract, source).
  const openRules = useMemo(() => {
    const m = new Map<string, CommissionRuleDTO>();
    for (const r of rules) {
      if (r.effective_to === null) m.set(key(r.city_id, r.contract_type, r.listing_source), r);
    }
    return m;
  }, [rules]);

  const currentOf = (ct: ContractType, ls: ListingSource) =>
    openRules.get(key(scopeCityId, ct, ls)) ?? null;

  const openDialog = (ct: ContractType, ls: ListingSource) => {
    const existing = currentOf(ct, ls);
    setForm(
      existing
        ? {
            total: fractionToPct(existing.total_commission_pct),
            company: fractionToPct(existing.company_pct),
            city: fractionToPct(existing.city_pct),
            subcity: fractionToPct(existing.subcity_pct),
            broker: fractionToPct(existing.broker_pct),
          }
        : { total: '', company: '', city: '', subcity: '', broker: '' },
    );
    setError(null);
    setDialog({ open: true, contractType: ct, listingSource: ls, existing });
  };

  // Live split sum (percent), rounded to 2 d.p. for display.
  const splitSum = useMemo(() => {
    const n =
      (Number(form.company) || 0) +
      (Number(form.city) || 0) +
      (Number(form.subcity) || 0) +
      (Number(form.broker) || 0);
    return Math.round(n * 100) / 100;
  }, [form]);
  const splitOk = splitSum === 100;

  const handleSubmit = () => {
    if (!dialog) return;
    setError(null);
    if (!form.total.trim() || Number(form.total) <= 0) {
      setError('Enter a total commission percentage greater than 0.');
      return;
    }
    if (!splitOk) {
      setError(`Split must total 100% (currently ${splitSum}%).`);
      return;
    }
    startTransition(async () => {
      const res = await createCommissionRule({
        cityId: scopeCityId,
        contractType: dialog.contractType,
        listingSource: dialog.listingSource,
        totalCommissionPct: pctToFraction(form.total),
        companyPct: pctToFraction(form.company),
        cityPct: pctToFraction(form.city),
        subcityPct: pctToFraction(form.subcity),
        brokerPct: pctToFraction(form.broker),
      });
      if (res.error) {
        setError(res.error.message);
        return;
      }
      const created = res.data!;
      // Close the prior open rule locally and prepend the new one.
      setRules((prev) => [
        created,
        ...prev.map((r) =>
          r.effective_to === null &&
          key(r.city_id, r.contract_type, r.listing_source) ===
            key(scopeCityId, dialog.contractType, dialog.listingSource)
            ? { ...r, effective_to: created.effective_from }
            : r,
        ),
      ]);
      setDialog(null);
    });
  };

  const historyRows = useMemo(() => {
    if (!history) return [];
    return rules
      .filter(
        (r) =>
          key(r.city_id, r.contract_type, r.listing_source) ===
          key(scopeCityId, history.contractType, history.listingSource),
      )
      .sort((a, b) => new Date(b.effective_from).getTime() - new Date(a.effective_from).getTime());
  }, [history, rules, scopeCityId]);

  const scopeLabel = scopeCityId ? cities.find((c) => c.id === scopeCityId)?.name ?? 'City' : 'Platform default';

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Commission Rules</h1>
          <p className="text-sm text-muted-foreground">
            Versioned commission rules. The total commission is a percentage of the closing price; the
            split (Company / City / SubCity / Broker) divides that commission and must total 100%.
          </p>
        </div>
        <div className="w-full sm:w-64">
          <label className="mb-1 block text-xs font-medium text-muted-foreground">Scope</label>
          <Select value={scope} onValueChange={(v) => setScope(v ?? PLATFORM)}>
            <SelectTrigger className="bg-card border-border">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value={PLATFORM}>Platform default</SelectItem>
              {cities.map((c) => (
                <SelectItem key={c.id} value={c.id}>
                  {c.name} (override)
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {CONTRACT_TYPES.map((ct) => (
        <Card key={ct} className="bg-card border-border shadow-none">
          <CardHeader className="pb-3">
            <CardTitle className="text-base capitalize">{ct} — {scopeLabel}</CardTitle>
            <CardDescription>
              {scopeCityId
                ? 'City override. Where no override exists, the platform default applies.'
                : 'Platform default, used by any city without an override.'}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-2">
            {LISTING_SOURCES.map((ls) => {
              const rule = currentOf(ct, ls.value);
              return (
                <div
                  key={ls.value}
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-border px-4 py-3"
                >
                  <div className="min-w-40">
                    <div className="text-sm font-medium text-foreground">{ls.label}</div>
                    {rule ? (
                      <div className="text-xs text-muted-foreground">
                        Total <span className="text-foreground">{fractionToPct(rule.total_commission_pct)}%</span>
                        {' · '}split {splitSummary(rule)}
                        <span className="text-muted-foreground/70"> (Co/Ci/Sc/Br)</span>
                      </div>
                    ) : (
                      <div className="text-xs text-muted-foreground italic">
                        {scopeCityId ? 'No override — uses platform default' : 'Not set'}
                      </div>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    {rule && (
                      <Badge variant="outline" className="bg-emerald-500/10 text-emerald-600 border-emerald-500/20 dark:text-emerald-400">
                        Active
                      </Badge>
                    )}
                    <Button
                      variant="ghost"
                      size="sm"
                      className="h-8 text-xs text-muted-foreground"
                      onClick={() => setHistory({ contractType: ct, listingSource: ls.value })}
                    >
                      <History className="mr-1 h-3.5 w-3.5" /> History
                    </Button>
                    <Button
                      variant="outline"
                      size="sm"
                      className="h-8 text-xs"
                      onClick={() => openDialog(ct, ls.value)}
                    >
                      <Pencil className="mr-1 h-3.5 w-3.5" /> {rule ? 'New version' : 'Set rule'}
                    </Button>
                  </div>
                </div>
              );
            })}
          </CardContent>
        </Card>
      ))}

      {/* Create / new-version dialog */}
      <Dialog open={!!dialog} onOpenChange={(o) => !o && setDialog(null)}>
        <DialogContent className="bg-background border-border text-foreground sm:max-w-md">
          <DialogHeader>
            <DialogTitle>{dialog?.existing ? 'New rule version' : 'Set commission rule'}</DialogTitle>
            <DialogDescription>
              {scopeLabel} · <span className="capitalize">{dialog?.contractType}</span> ·{' '}
              {LISTING_SOURCES.find((l) => l.value === dialog?.listingSource)?.label}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-muted-foreground">Total commission (% of closing price)</label>
              <Input
                inputMode="decimal"
                value={form.total}
                onChange={(e) => setForm((f) => ({ ...f, total: e.target.value }))}
                placeholder="e.g. 5"
                className="bg-card border-border"
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <label className="text-sm font-medium text-muted-foreground">Split (% of commission)</label>
                <span className={`flex items-center gap-1 text-xs font-medium ${splitOk ? 'text-emerald-600 dark:text-emerald-400' : 'text-destructive'}`}>
                  {splitOk ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertCircle className="h-3.5 w-3.5" />}
                  {splitSum}% / 100%
                </span>
              </div>
              <div className="grid grid-cols-2 gap-2">
                {([
                  ['company', 'Company'],
                  ['city', 'City'],
                  ['subcity', 'SubCity'],
                  ['broker', 'Broker'],
                ] as const).map(([field, label]) => (
                  <div key={field} className="space-y-1">
                    <label className="text-xs text-muted-foreground">{label}</label>
                    <Input
                      inputMode="decimal"
                      value={form[field]}
                      onChange={(e) => setForm((f) => ({ ...f, [field]: e.target.value }))}
                      placeholder="0"
                      className="bg-card border-border"
                    />
                  </div>
                ))}
              </div>
            </div>

            {error && (
              <div className="flex items-start gap-2 rounded-lg border border-destructive/20 bg-destructive/10 px-3 py-2 text-sm text-destructive">
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
                <p>{error}</p>
              </div>
            )}
          </div>

          <DialogFooter>
            <Button variant="ghost" onClick={() => setDialog(null)} className="text-muted-foreground">
              Cancel
            </Button>
            <Button onClick={handleSubmit} disabled={busy || !splitOk} className="bg-indigo-600 hover:bg-indigo-700 text-white">
              {busy && <Loader2 className="mr-2 h-4 w-4 animate-spin" />}
              Save version
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Version history dialog */}
      <Dialog open={!!history} onOpenChange={(o) => !o && setHistory(null)}>
        <DialogContent className="bg-background border-border text-foreground sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Version history</DialogTitle>
            <DialogDescription>
              {scopeLabel} · <span className="capitalize">{history?.contractType}</span> ·{' '}
              {LISTING_SOURCES.find((l) => l.value === history?.listingSource)?.label}
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-80 space-y-2 overflow-y-auto py-2">
            {historyRows.length === 0 ? (
              <p className="text-sm text-muted-foreground">No versions yet.</p>
            ) : (
              historyRows.map((r) => (
                <div key={r.id} className="rounded-lg border border-border px-3 py-2 text-sm">
                  <div className="flex items-center justify-between">
                    <span className="font-medium">Total {fractionToPct(r.total_commission_pct)}%</span>
                    {r.effective_to === null ? (
                      <Badge variant="outline" className="bg-emerald-500/10 text-emerald-600 border-emerald-500/20 dark:text-emerald-400">
                        Active
                      </Badge>
                    ) : (
                      <Badge variant="outline" className="bg-zinc-500/10 text-muted-foreground border-zinc-500/20">
                        Superseded
                      </Badge>
                    )}
                  </div>
                  <div className="text-xs text-muted-foreground">
                    Split {splitSummary(r)} (Co/Ci/Sc/Br)
                  </div>
                  <div className="text-xs text-muted-foreground/70">
                    {new Date(r.effective_from).toLocaleDateString()} →{' '}
                    {r.effective_to ? new Date(r.effective_to).toLocaleDateString() : 'present'}
                  </div>
                </div>
              ))
            )}
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
