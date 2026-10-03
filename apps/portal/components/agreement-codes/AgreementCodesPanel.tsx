'use client';

import React, { useState, useTransition } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { SearchableSelect } from '@/components/ui/searchable-select';
import { issueCodeBatch, allocateCode, voidCode, searchAllocatees } from '@Gezalink/api';
import type { AgreementCodeBatchSummary, AgreementCodeRow } from '@Gezalink/api';

const STATUS_COLORS: Record<string, string> = {
  issued: 'bg-slate-500/10 text-slate-400 border-slate-500/20',
  allocated_to_actor: 'bg-blue-500/10 text-blue-400 border-blue-500/20',
  bound_to_agreement: 'bg-amber-500/10 text-amber-400 border-amber-500/20',
  consumed_on_deal: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
  voided: 'bg-destructive/10 text-destructive border-destructive/20',
};

function IssueBatchForm({ cities, onIssued }: { cities: { id: string; name: string }[]; onIssued: () => void }) {
  const [cityId, setCityId] = useState('');
  const [prefix, setPrefix] = useState('');
  const [quantity, setQuantity] = useState('50');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [pending, startTransition] = useTransition();

  const submit = () => {
    setError(undefined);
    startTransition(async () => {
      const res = await issueCodeBatch({ cityId, prefix, quantity: Number(quantity), note: note || undefined });
      if (res.error) {
        setError(res.error as any);
        return;
      }
      setPrefix('');
      setNote('');
      onIssued();
    });
  };

  return (
    <Card className="bg-card border-border shadow-none">
      <CardContent className="p-4 flex flex-wrap items-end gap-3">
        <div className="space-y-1">
          <label className="text-xs text-muted-foreground">City</label>
          <Select value={cityId} onValueChange={(v: any) => setCityId(v)}>
            <SelectTrigger className="w-44"><SelectValue placeholder="Select city" /></SelectTrigger>
            <SelectContent>
              {cities.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-1">
          <label className="text-xs text-muted-foreground">Prefix</label>
          <Input value={prefix} onChange={(e) => setPrefix(e.target.value.toUpperCase())} placeholder="GZ" className="w-24" maxLength={6} />
        </div>
        <div className="space-y-1">
          <label className="text-xs text-muted-foreground">Quantity</label>
          <Input value={quantity} onChange={(e) => setQuantity(e.target.value)} type="number" min={1} max={500} className="w-24" />
        </div>
        <div className="space-y-1 flex-1 min-w-[160px]">
          <label className="text-xs text-muted-foreground">Note (optional)</label>
          <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. Bole subcity, Q3 batch" />
        </div>
        <Button onClick={submit} disabled={pending || !cityId || !prefix || !quantity}>
          {pending ? 'Issuing…' : 'Issue Batch'}
        </Button>
        {error ? <p className="text-xs text-destructive w-full">{error}</p> : null}
      </CardContent>
    </Card>
  );
}

function BatchesTable({ batches }: { batches: AgreementCodeBatchSummary[] }) {
  return (
    <Card className="bg-card border-border shadow-none">
      <CardContent className="p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-6">Batch</TableHead>
              <TableHead>City</TableHead>
              <TableHead>Issued On</TableHead>
              <TableHead>Issued (unallocated)</TableHead>
              <TableHead>Allocated</TableHead>
              <TableHead>Bound</TableHead>
              <TableHead>Consumed</TableHead>
              <TableHead>Voided</TableHead>
              <TableHead className="pr-6">Unaccounted</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {batches.length === 0 ? (
              <TableRow><TableCell colSpan={9} className="text-center py-8 text-muted-foreground">No batches issued yet.</TableCell></TableRow>
            ) : (
              batches.map((b) => {
                const unaccounted = b.quantity - b.counts.consumed - b.counts.voided;
                return (
                  <TableRow key={b.id}>
                    <TableCell className="pl-6 font-mono text-xs">{b.prefix} · {b.quantity}</TableCell>
                    <TableCell>{b.city_name}</TableCell>
                    <TableCell className="text-xs text-muted-foreground">{new Date(b.issued_at).toLocaleDateString()}</TableCell>
                    <TableCell>{b.counts.issued}</TableCell>
                    <TableCell>{b.counts.allocated}</TableCell>
                    <TableCell>{b.counts.bound}</TableCell>
                    <TableCell>{b.counts.consumed}</TableCell>
                    <TableCell>{b.counts.voided}</TableCell>
                    <TableCell className="pr-6 font-medium">{unaccounted}</TableCell>
                  </TableRow>
                );
              })
            )}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

function AllocateRow({ codeId, onDone }: { codeId: string; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  if (!open) {
    return <Button size="sm" variant="outline" onClick={() => setOpen(true)}>Allocate</Button>;
  }

  return (
    <div className="flex items-center gap-2">
      <SearchableSelect
        value={target}
        onChange={(v) => setTarget(v)}
        onSearch={async (q) => {
          const res = await searchAllocatees(q);
          return (res.data ?? []).map((r) => ({ value: r.id, label: r.full_name, sublabel: `${r.role} · ${r.sublabel}` }));
        }}
        placeholder="Search subcity admin / premium broker"
        className="w-64"
      />
      <Button
        size="sm"
        disabled={!target || pending}
        onClick={() =>
          startTransition(async () => {
            if (!target) return;
            await allocateCode(codeId, target);
            setOpen(false);
            onDone();
          })
        }
      >
        {pending ? '…' : 'Confirm'}
      </Button>
    </div>
  );
}

function VoidRow({ codeId, onDone }: { codeId: string; onDone: () => void }) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [pending, startTransition] = useTransition();

  if (!open) {
    return <Button size="sm" variant="destructive" onClick={() => setOpen(true)}>Void</Button>;
  }

  return (
    <div className="flex items-center gap-2">
      <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Void reason" className="w-40" />
      <Button
        size="sm"
        variant="destructive"
        disabled={!reason.trim() || pending}
        onClick={() =>
          startTransition(async () => {
            await voidCode(codeId, reason);
            setOpen(false);
            onDone();
          })
        }
      >
        {pending ? '…' : 'Confirm'}
      </Button>
    </div>
  );
}

function CodesTable({ codes, onChange }: { codes: AgreementCodeRow[]; onChange: () => void }) {
  return (
    <Card className="bg-card border-border shadow-none">
      <CardContent className="p-0">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="pl-6">Serial</TableHead>
              <TableHead>Status</TableHead>
              <TableHead>Allocated To</TableHead>
              <TableHead>Transaction</TableHead>
              <TableHead className="text-right pr-6">Action</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {codes.length === 0 ? (
              <TableRow><TableCell colSpan={5} className="text-center py-8 text-muted-foreground">No codes yet.</TableCell></TableRow>
            ) : (
              codes.map((c) => (
                <TableRow key={c.id}>
                  <TableCell className="pl-6 font-mono text-xs">{c.serial_number}</TableCell>
                  <TableCell>
                    <Badge variant="outline" className={STATUS_COLORS[c.status]}>{c.status.replace(/_/g, ' ')}</Badge>
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">
                    {c.allocated_to ? `${c.allocated_to.full_name} (${c.allocated_to.role})` : '—'}
                  </TableCell>
                  <TableCell className="font-mono text-xs text-muted-foreground">
                    {c.transaction_id ? c.transaction_id.split('-')[0] : '—'}
                  </TableCell>
                  <TableCell className="text-right pr-6">
                    {c.status === 'issued' ? <AllocateRow codeId={c.id} onDone={onChange} /> : null}
                    {(c.status === 'issued' || c.status === 'allocated_to_actor') ? (
                      <span className="ml-2"><VoidRow codeId={c.id} onDone={onChange} /></span>
                    ) : null}
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      </CardContent>
    </Card>
  );
}

export function AgreementCodesPanel({
  batches, codes, cities,
}: {
  batches: AgreementCodeBatchSummary[];
  codes: AgreementCodeRow[];
  cities: { id: string; name: string }[];
}) {
  const [, startTransition] = useTransition();
  const refresh = () => startTransition(() => { window.location.reload(); });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Agreement Codes</h1>
        <p className="text-sm text-muted-foreground mt-1">
          Pre-issued serial inventory backing the §9 Agreement Code control system —
          issue batches, allocate to a named subcity admin / premium broker, and
          track voids. Consumption happens only through the deal-closure flow.
        </p>
      </div>
      <IssueBatchForm cities={cities} onIssued={refresh} />
      <BatchesTable batches={batches} />
      <CodesTable codes={codes} onChange={refresh} />
    </div>
  );
}
