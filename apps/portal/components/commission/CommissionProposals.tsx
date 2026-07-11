'use client';

import React, { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  proposeCommissionOverride,
  approveCommissionProposal,
  rejectCommissionProposal,
} from '@Gezalink/api';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { CheckCircle, XCircle, Send } from 'lucide-react';

interface Proposal {
  id: string;
  city_id: string;
  contract_type: string;
  listing_source: string;
  total_commission_pct: string;
  company_pct: string;
  city_pct: string;
  subcity_pct: string;
  broker_pct: string;
  reason: string | null;
  status: string;
  review_note: string | null;
  created_at: string | Date;
}

const CONTRACT_TYPES = ['rental', 'sale'];
const LISTING_SOURCES = ['owner_self_listed', 'subcity_admin_sourced', 'standard_broker_sourced', 'premium_broker_sourced'];

const STATUS_META: Record<string, string> = {
  pending: 'bg-amber-500/10 text-amber-400 border-amber-500/20',
  approved: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
  rejected: 'bg-red-500/10 text-red-400 border-red-500/20',
};

const pct = (frac: string) => `${(Number(frac) * 100).toFixed(2)}%`;

export function CommissionProposals({ role, proposals }: { role: string; proposals: Proposal[] }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  // Propose form (city_admin)
  const [form, setForm] = useState({
    contractType: 'rental',
    listingSource: 'standard_broker_sourced',
    totalCommissionPct: '0.05',
    companyPct: '0.15',
    cityPct: '0.20',
    subcityPct: '0.25',
    brokerPct: '0.40',
    reason: '',
  });

  const splitSum = useMemo(
    () => ['companyPct', 'cityPct', 'subcityPct', 'brokerPct'].reduce((a, k) => a + Number((form as any)[k] || 0), 0),
    [form],
  );
  const splitOk = Math.abs(splitSum - 1) < 1e-9;

  const set = (k: string, v: string) => setForm((f) => ({ ...f, [k]: v }));

  const submit = () => {
    setError(null);
    startTransition(async () => {
      const res: any = await proposeCommissionOverride({
        contractType: form.contractType as any,
        listingSource: form.listingSource as any,
        totalCommissionPct: form.totalCommissionPct,
        companyPct: form.companyPct,
        cityPct: form.cityPct,
        subcityPct: form.subcityPct,
        brokerPct: form.brokerPct,
        reason: form.reason || undefined,
      });
      if (res?.error) {
        setError(typeof res.error === 'string' ? res.error : res.error.message ?? 'Failed');
        return;
      }
      router.refresh();
    });
  };

  const decide = (fn: () => Promise<any>) => {
    setError(null);
    startTransition(async () => {
      const res: any = await fn();
      if (res?.error) {
        setError(typeof res.error === 'string' ? res.error : res.error.message ?? 'Failed');
        return;
      }
      router.refresh();
    });
  };

  const reject = (id: string) => {
    const note = window.prompt('Reason for rejecting this proposal?');
    if (note == null) return;
    if (!note.trim()) {
      setError('A rejection note is required.');
      return;
    }
    decide(() => rejectCommissionProposal(id, note.trim()));
  };

  return (
    <div className="space-y-6">
      {error && <p className="text-sm text-red-400 bg-red-500/10 border border-red-500/20 rounded p-2">{error}</p>}

      {role === 'city_admin' && (
        <Card className="bg-card border-border shadow-none">
          <CardHeader className="border-b border-border pb-4">
            <CardTitle className="text-lg font-medium text-foreground">Propose an Override</CardTitle>
          </CardHeader>
          <CardContent className="pt-6 space-y-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <label className="text-sm space-y-1">
                <span className="text-muted-foreground">Contract type</span>
                <select
                  className="w-full rounded border border-border bg-background p-2 text-foreground"
                  value={form.contractType}
                  onChange={(e) => set('contractType', e.target.value)}
                >
                  {CONTRACT_TYPES.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </label>
              <label className="text-sm space-y-1">
                <span className="text-muted-foreground">Listing source</span>
                <select
                  className="w-full rounded border border-border bg-background p-2 text-foreground"
                  value={form.listingSource}
                  onChange={(e) => set('listingSource', e.target.value)}
                >
                  {LISTING_SOURCES.map((s) => <option key={s} value={s}>{s.replace(/_/g, ' ')}</option>)}
                </select>
              </label>
            </div>

            <label className="text-sm space-y-1 block">
              <span className="text-muted-foreground">Total commission (fraction of price, e.g. 0.05 = 5%)</span>
              <Input value={form.totalCommissionPct} onChange={(e) => set('totalCommissionPct', e.target.value)} />
            </label>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              {(['companyPct', 'cityPct', 'subcityPct', 'brokerPct'] as const).map((k) => (
                <label key={k} className="text-sm space-y-1">
                  <span className="text-muted-foreground capitalize">{k.replace('Pct', '')}</span>
                  <Input value={(form as any)[k]} onChange={(e) => set(k, e.target.value)} />
                </label>
              ))}
            </div>
            <p className={`text-xs ${splitOk ? 'text-emerald-400' : 'text-red-400'}`}>
              Split sum: {splitSum.toFixed(4)} {splitOk ? '✓' : '(must equal 1.0000)'}
            </p>

            <Textarea placeholder="Reason (optional)" value={form.reason} onChange={(e) => set('reason', e.target.value)} />

            <Button onClick={submit} disabled={isPending || !splitOk} className="bg-indigo-600 hover:bg-indigo-700 text-white">
              <Send className="h-4 w-4 mr-1" /> Submit Proposal
            </Button>
          </CardContent>
        </Card>
      )}

      <Card className="bg-card border-border shadow-none">
        <CardHeader className="border-b border-border pb-4">
          <CardTitle className="text-lg font-medium text-foreground">
            {role === 'city_admin' ? 'My Proposals' : 'Proposal Queue'}
          </CardTitle>
        </CardHeader>
        <CardContent className="pt-6">
          {proposals.length === 0 ? (
            <p className="text-sm text-muted-foreground">No proposals.</p>
          ) : (
            <ul className="divide-y divide-border">
              {proposals.map((p) => (
                <li key={p.id} className="py-4 flex items-start justify-between gap-4">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      <Badge variant="outline" className={`${STATUS_META[p.status] ?? ''} text-xs capitalize`}>{p.status}</Badge>
                      <span className="text-sm text-foreground capitalize">
                        {p.contract_type} · {p.listing_source.replace(/_/g, ' ')}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground mt-1">
                      Total {pct(p.total_commission_pct)} — company {pct(p.company_pct)}, city {pct(p.city_pct)}, subcity {pct(p.subcity_pct)}, broker {pct(p.broker_pct)}
                    </p>
                    {p.reason && <p className="text-xs text-muted-foreground mt-1">Reason: {p.reason}</p>}
                    {p.review_note && <p className="text-xs text-red-400 mt-1">Review: {p.review_note}</p>}
                  </div>
                  {role === 'super_admin' && p.status === 'pending' && (
                    <div className="flex items-center gap-2 shrink-0">
                      <Button
                        onClick={() => decide(() => approveCommissionProposal(p.id))}
                        disabled={isPending}
                        size="sm"
                        className="bg-emerald-600 hover:bg-emerald-700 text-white"
                      >
                        <CheckCircle className="h-4 w-4 mr-1" /> Approve
                      </Button>
                      <Button
                        onClick={() => reject(p.id)}
                        disabled={isPending}
                        size="sm"
                        variant="outline"
                        className="border-red-500/50 text-red-500 hover:bg-red-500/10"
                      >
                        <XCircle className="h-4 w-4 mr-1" /> Reject
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
