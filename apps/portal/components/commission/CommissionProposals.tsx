'use client';

import React, { useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  proposeCommissionOverride,
  approveCommissionProposal,
  rejectCommissionProposal,
  type CommissionProposalDTO,
} from '@Gezalink/api';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import {
  Select, SelectContent, SelectItem,
  SelectTrigger, SelectValue,
} from '@/components/ui/select';
import {
  Dialog, DialogContent, DialogHeader,
  DialogTitle, DialogFooter, DialogDescription,
} from '@/components/ui/dialog';
import { DataTable } from '@/components/ui/data-table';
import { StatTile } from '@/components/ui/stat-tile';
import { ColumnDef } from '@tanstack/react-table';
import {
  CheckCircle2, XCircle, Plus, Loader2, ListChecks, Clock, Scale, X, FileWarning,
} from 'lucide-react';

const CONTRACT_TYPES = ['rental', 'sale'] as const;
const LISTING_SOURCES = ['owner_self_listed', 'subcity_admin_sourced', 'standard_broker_sourced', 'premium_broker_sourced'] as const;

const STATUS_META: Record<string, string> = {
  pending: 'bg-amber-500/10 text-amber-600 border-amber-500/20 dark:text-amber-400',
  approved: 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20 dark:text-emerald-400',
  rejected: 'bg-red-500/10 text-red-600 border-red-500/20 dark:text-red-400',
};

const STAT_TONE = { pending: 'amber', approved: 'emerald', rejected: 'red' } as const;

const pct = (frac: string) => `${(Number(frac) * 100).toFixed(2)}%`;
const humanize = (s: string) => s.replace(/_/g, ' ');
const timeAgo = (d: string | Date) => new Date(d).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

// ── Propose dialog (City Admin) ────────────────────────────────────────────

function ProposeDialog({ open, onOpenChange, onSubmitted }: { open: boolean; onOpenChange: (v: boolean) => void; onSubmitted: () => void }) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [form, setForm] = useState({
    contractType: 'rental' as (typeof CONTRACT_TYPES)[number],
    listingSource: 'standard_broker_sourced' as (typeof LISTING_SOURCES)[number],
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
      const res = await proposeCommissionOverride({
        contractType: form.contractType,
        listingSource: form.listingSource,
        totalCommissionPct: form.totalCommissionPct,
        companyPct: form.companyPct,
        cityPct: form.cityPct,
        subcityPct: form.subcityPct,
        brokerPct: form.brokerPct,
        reason: form.reason || undefined,
      });
      if (res.error) {
        setError(res.error.message);
        return;
      }
      onSubmitted();
      onOpenChange(false);
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Scale className="h-4 w-4" /> Propose a commission override
          </DialogTitle>
          <DialogDescription>
            Applies to your city only. A Super Admin must approve before it takes effect.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4 py-1">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <label className="text-sm space-y-1.5 block">
              <span className="text-muted-foreground">Contract type</span>
              <Select value={form.contractType} onValueChange={(v) => v && set('contractType', v)}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {CONTRACT_TYPES.map((c) => <SelectItem key={c} value={c} className="capitalize">{c}</SelectItem>)}
                </SelectContent>
              </Select>
            </label>
            <label className="text-sm space-y-1.5 block">
              <span className="text-muted-foreground">Listing source</span>
              <Select value={form.listingSource} onValueChange={(v) => v && set('listingSource', v)}>
                <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                <SelectContent>
                  {LISTING_SOURCES.map((s) => <SelectItem key={s} value={s} className="capitalize">{humanize(s)}</SelectItem>)}
                </SelectContent>
              </Select>
            </label>
          </div>

          <label className="text-sm space-y-1.5 block">
            <span className="text-muted-foreground">Total commission (fraction of price, e.g. 0.05 = 5%)</span>
            <Input value={form.totalCommissionPct} onChange={(e) => set('totalCommissionPct', e.target.value)} />
          </label>

          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            {(['companyPct', 'cityPct', 'subcityPct', 'brokerPct'] as const).map((k) => (
              <label key={k} className="text-sm space-y-1.5 block">
                <span className="text-muted-foreground capitalize">{k.replace('Pct', '')}</span>
                <Input value={(form as any)[k]} onChange={(e) => set(k, e.target.value)} />
              </label>
            ))}
          </div>
          <p className={`text-xs ${splitOk ? 'text-emerald-600 dark:text-emerald-400' : 'text-destructive'}`}>
            Split sum: {splitSum.toFixed(4)} {splitOk ? '✓' : '(must equal 1.0000)'}
          </p>

          <Textarea placeholder="Reason (optional)" value={form.reason} onChange={(e) => set('reason', e.target.value)} rows={2} />

          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={isPending}>Cancel</Button>
          <Button onClick={submit} disabled={isPending || !splitOk}>
            {isPending && <Loader2 className="h-4 w-4 animate-spin" />}
            Submit proposal
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Reject dialog (Super Admin) ────────────────────────────────────────────

function RejectDialog({ proposal, onClose, onRejected }: { proposal: CommissionProposalDTO; onClose: () => void; onRejected: () => void }) {
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const submit = () => {
    if (!note.trim()) { setError('A rejection note is required.'); return; }
    setError(null);
    startTransition(async () => {
      const res = await rejectCommissionProposal(proposal.id, note.trim());
      if (res.error) { setError(res.error.message); return; }
      onRejected();
    });
  };

  return (
    <Dialog open onOpenChange={(v) => { if (!v && !isPending) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle className="text-destructive">Reject proposal</DialogTitle>
          <DialogDescription>
            {humanize(proposal.contract_type)} · {humanize(proposal.listing_source)} for {proposal.city_name}. The city admin
            who proposed this will see your note.
          </DialogDescription>
        </DialogHeader>
        <Textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Reason for rejecting this proposal…"
          rows={3}
          autoFocus
        />
        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={isPending}>Cancel</Button>
          <Button variant="destructive" onClick={submit} disabled={isPending}>
            {isPending && <Loader2 className="h-4 w-4 animate-spin" />}
            Reject proposal
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ── Main component ──────────────────────────────────────────────────────────

export function CommissionProposals({ role, proposals }: { role: string; proposals: CommissionProposalDTO[] }) {
  const router = useRouter();
  const [statusFilter, setStatusFilter] = useState<string | null>(null);
  const [proposeOpen, setProposeOpen] = useState(false);
  const [rejectTarget, setRejectTarget] = useState<CommissionProposalDTO | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const stats = useMemo(() => ({
    total: proposals.length,
    pending: proposals.filter((p) => p.status === 'pending').length,
    approved: proposals.filter((p) => p.status === 'approved').length,
    rejected: proposals.filter((p) => p.status === 'rejected').length,
  }), [proposals]);

  const filtered = useMemo(
    () => (statusFilter ? proposals.filter((p) => p.status === statusFilter) : proposals),
    [proposals, statusFilter],
  );

  const approve = (p: CommissionProposalDTO) => {
    setError(null);
    setBusyId(p.id);
    startTransition(async () => {
      const res = await approveCommissionProposal(p.id);
      setBusyId(null);
      if (res.error) { setError(res.error.message); return; }
      router.refresh();
    });
  };

  const columns: ColumnDef<CommissionProposalDTO>[] = React.useMemo(
    () => [
      {
        id: 'scope',
        header: 'Scope',
        cell: ({ row }) => (
          <div>
            <p className="text-sm font-medium text-foreground capitalize">
              {row.original.contract_type} · {humanize(row.original.listing_source)}
            </p>
            <p className="text-xs text-muted-foreground mt-0.5">{row.original.city_name}</p>
          </div>
        ),
      },
      {
        id: 'split',
        header: 'Proposed split',
        cell: ({ row }) => (
          <p className="text-xs text-muted-foreground">
            Total <span className="font-medium text-foreground">{pct(row.original.total_commission_pct)}</span> — company{' '}
            {pct(row.original.company_pct)}, city {pct(row.original.city_pct)}, subcity {pct(row.original.subcity_pct)}, broker{' '}
            {pct(row.original.broker_pct)}
          </p>
        ),
      },
      {
        id: 'proposed_by',
        header: 'Proposed by',
        cell: ({ row }) => (
          <div>
            <p className="text-sm text-foreground">{row.original.proposed_by_name}</p>
            <p className="text-xs text-muted-foreground mt-0.5">{timeAgo(row.original.created_at)}</p>
          </div>
        ),
      },
      {
        accessorKey: 'status',
        header: 'Status',
        cell: ({ row }) => (
          <div>
            <Badge variant="outline" className={`${STATUS_META[row.original.status] ?? ''} text-xs capitalize`}>
              {row.original.status}
            </Badge>
            {row.original.review_note && (
              <p className="text-xs text-destructive mt-1 max-w-[220px]" title={row.original.review_note}>
                {row.original.review_note}
              </p>
            )}
          </div>
        ),
      },
      ...(role === 'super_admin'
        ? [{
            id: 'actions',
            header: () => <div className="text-right">Actions</div>,
            cell: ({ row }: { row: { original: CommissionProposalDTO } }) => {
              const p = row.original;
              if (p.status !== 'pending') return null;
              return (
                <div className="flex items-center justify-end gap-2">
                  <Button
                    size="sm"
                    onClick={() => approve(p)}
                    disabled={busyId === p.id}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white h-7 px-2.5 text-xs"
                  >
                    {busyId === p.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                    Approve
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => setRejectTarget(p)}
                    disabled={busyId === p.id}
                    className="border-red-500/40 text-red-500 hover:bg-red-500/10 h-7 px-2.5 text-xs"
                  >
                    <XCircle className="h-3.5 w-3.5" /> Reject
                  </Button>
                </div>
              );
            },
          } as ColumnDef<CommissionProposalDTO>]
        : []),
    ],
    [role, busyId],
  );

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Commission Overrides</h1>
          <p className="text-sm text-muted-foreground mt-1">
            {role === 'city_admin'
              ? 'Propose a commission override for your city — Super Admin approval required.'
              : 'Review and approve city-level commission-override proposals.'}
          </p>
        </div>
        {role === 'city_admin' && (
          <Button className="shrink-0" onClick={() => setProposeOpen(true)}>
            <Plus className="h-4 w-4" /> New proposal
          </Button>
        )}
      </div>

      {/* Stat tiles */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatTile label="All proposals" value={stats.total} icon={ListChecks} tone="neutral" active={!statusFilter} onClick={() => setStatusFilter(null)} />
        <StatTile label="Pending" value={stats.pending} icon={Clock} tone={STAT_TONE.pending} active={statusFilter === 'pending'} onClick={() => setStatusFilter('pending')} />
        <StatTile label="Approved" value={stats.approved} icon={CheckCircle2} tone={STAT_TONE.approved} active={statusFilter === 'approved'} onClick={() => setStatusFilter('approved')} />
        <StatTile label="Rejected" value={stats.rejected} icon={XCircle} tone={STAT_TONE.rejected} active={statusFilter === 'rejected'} onClick={() => setStatusFilter('rejected')} />
      </div>

      {error && (
        <div className="flex items-start gap-2 rounded-lg border border-destructive/20 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
          <p>{error}</p>
        </div>
      )}

      {statusFilter && (
        <div className="flex items-center">
          <Button variant="ghost" size="sm" onClick={() => setStatusFilter(null)} className="text-muted-foreground">
            <X className="h-3.5 w-3.5" /> Clear filter
          </Button>
        </div>
      )}

      {/* Table — small, fully-loaded dataset; no server pagination needed */}
      <DataTable
        columns={columns}
        data={filtered}
        isLoading={isPending}
        pagination={{ page: 1, pageSize: Math.max(filtered.length, 1), total: filtered.length, onPageChange: () => {} }}
        emptyState={
          <div className="flex flex-col items-center gap-2 py-6">
            <FileWarning className="h-8 w-8 text-muted-foreground/60" />
            <p className="text-sm font-medium text-foreground">No proposals</p>
            <p className="text-xs text-muted-foreground">
              {role === 'city_admin' ? 'Submit a proposal to request a commission override.' : 'Nothing awaiting review.'}
            </p>
          </div>
        }
      />

      <ProposeDialog open={proposeOpen} onOpenChange={setProposeOpen} onSubmitted={() => router.refresh()} />

      {rejectTarget && (
        <RejectDialog
          proposal={rejectTarget}
          onClose={() => setRejectTarget(null)}
          onRejected={() => { setRejectTarget(null); router.refresh(); }}
        />
      )}
    </div>
  );
}
