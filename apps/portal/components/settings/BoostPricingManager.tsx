'use client';

import React, { useState, useTransition } from 'react';
import {
  createBoostPackage, updateBoostPackage, setBoostPackageActive,
  createBoostBankAccount, updateBoostBankAccount, setBoostBankAccountActive,
  errorMessage, type BoostPackageRow, type BoostBankAccountRow,
} from '@Gezalink/api';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from '@/components/ui/dialog';
import { Plus, Pencil, Loader2, Tag, Landmark } from 'lucide-react';
import { formatETB } from '@/lib/utils';

// ---------------------------------------------------------------------------
// Pricing tiers
// ---------------------------------------------------------------------------

function PackageForm({
  initial, onSaved, onCancel,
}: {
  initial: BoostPackageRow | null;
  onSaved: (row: BoostPackageRow) => void;
  onCancel: () => void;
}) {
  const [label, setLabel] = useState(initial?.label ?? '');
  const [durationDays, setDurationDays] = useState(String(initial?.duration_days ?? 7));
  const [priceEtb, setPriceEtb] = useState(initial?.price_etb ?? '');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const submit = () => {
    setError(null);
    startTransition(async () => {
      const input = { label: label.trim(), duration_days: Number(durationDays), price_etb: priceEtb };
      const res = initial
        ? await updateBoostPackage(initial.id, input)
        : await createBoostPackage(input);
      if (res.error) { setError(errorMessage(res.error)); return; }
      onSaved({
        id: res.data!.id, label: input.label, duration_days: input.duration_days,
        price_etb: priceEtb, is_active: initial?.is_active ?? true, sort_order: initial?.sort_order ?? 0,
      });
    });
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className="bg-background border-border text-foreground">
        <DialogHeader>
          <DialogTitle>{initial ? 'Edit boost tier' : 'New boost tier'}</DialogTitle>
          <DialogDescription>Shown to owners on the boost purchase screen.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 py-2">
          {error && <div className="p-2.5 rounded-md text-sm bg-red-500/10 text-red-400 border border-red-500/20">{error}</div>}
          <div className="space-y-1.5">
            <label className="block text-sm font-medium text-muted-foreground">Label</label>
            <Input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. 30 days" className="bg-card border-border" />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="block text-sm font-medium text-muted-foreground">Duration (days)</label>
              <Input type="number" min="1" step="1" value={durationDays} onChange={(e) => setDurationDays(e.target.value)} className="bg-card border-border" />
            </div>
            <div className="space-y-1.5">
              <label className="block text-sm font-medium text-muted-foreground">Price (ETB)</label>
              <Input type="number" min="0" step="0.01" value={priceEtb} onChange={(e) => setPriceEtb(e.target.value)} className="bg-card border-border" />
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onCancel} className="text-muted-foreground">Cancel</Button>
          <Button onClick={submit} disabled={pending || !label.trim()} className="bg-indigo-600 hover:bg-indigo-500 text-white">
            {pending && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function PackagesCard({ initial }: { initial: BoostPackageRow[] }) {
  const [rows, setRows] = useState(initial);
  const [editing, setEditing] = useState<BoostPackageRow | 'new' | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const toggleActive = (row: BoostPackageRow) => {
    setTogglingId(row.id);
    setBoostPackageActive(row.id, !row.is_active).then((res) => {
      setTogglingId(null);
      if (res.error) return;
      setRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, is_active: !r.is_active } : r)));
    });
  };

  return (
    <Card className="bg-card border-border shadow-none">
      <CardHeader className="flex flex-row items-center justify-between gap-4 pb-3">
        <div>
          <CardTitle className="text-base flex items-center gap-2"><Tag className="h-4 w-4 text-amber-500" /> Boost pricing tiers</CardTitle>
          <CardDescription>Durations and prices owners choose from when requesting a boost.</CardDescription>
        </div>
        <Button size="sm" onClick={() => setEditing('new')} className="bg-indigo-600 hover:bg-indigo-500 text-white">
          <Plus className="h-3.5 w-3.5" /> Add tier
        </Button>
      </CardHeader>
      <CardContent className="p-0 overflow-x-auto">
        <Table>
          <TableHeader className="border-border">
            <TableRow className="border-border hover:bg-transparent">
              <TableHead className="text-muted-foreground pl-6">Label</TableHead>
              <TableHead className="text-muted-foreground">Duration</TableHead>
              <TableHead className="text-muted-foreground">Price</TableHead>
              <TableHead className="text-muted-foreground">Active</TableHead>
              <TableHead className="text-muted-foreground text-right pr-6">Edit</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow className="border-border"><TableCell colSpan={5} className="text-center py-8 text-muted-foreground">No pricing tiers yet.</TableCell></TableRow>
            ) : rows.map((r) => (
              <TableRow key={r.id} className="border-border hover:bg-muted/40">
                <TableCell className="pl-6 font-medium text-foreground">{r.label}</TableCell>
                <TableCell className="text-sm text-muted-foreground">{r.duration_days} days</TableCell>
                <TableCell className="text-sm">{formatETB(r.price_etb)}</TableCell>
                <TableCell>
                  <Switch checked={r.is_active} disabled={togglingId === r.id} onCheckedChange={() => toggleActive(r)} />
                </TableCell>
                <TableCell className="text-right pr-6">
                  <Button size="icon" variant="ghost" className="h-8 w-8 text-muted-foreground hover:text-foreground" onClick={() => setEditing(r)}>
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>

      {editing && (
        <PackageForm
          initial={editing === 'new' ? null : editing}
          onCancel={() => setEditing(null)}
          onSaved={(row) => {
            setRows((prev) => (prev.some((r) => r.id === row.id) ? prev.map((r) => (r.id === row.id ? row : r)) : [...prev, row]));
            setEditing(null);
          }}
        />
      )}
    </Card>
  );
}

// ---------------------------------------------------------------------------
// Bank accounts
// ---------------------------------------------------------------------------

function BankAccountForm({
  initial, onSaved, onCancel,
}: {
  initial: BoostBankAccountRow | null;
  onSaved: (row: BoostBankAccountRow) => void;
  onCancel: () => void;
}) {
  const [bankName, setBankName] = useState(initial?.bank_name ?? '');
  const [accountName, setAccountName] = useState(initial?.account_name ?? '');
  const [accountNumber, setAccountNumber] = useState(initial?.account_number ?? '');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const submit = () => {
    setError(null);
    startTransition(async () => {
      const input = { bank_name: bankName.trim(), account_name: accountName.trim(), account_number: accountNumber.trim() };
      const res = initial
        ? await updateBoostBankAccount(initial.id, input)
        : await createBoostBankAccount(input);
      if (res.error) { setError(errorMessage(res.error)); return; }
      onSaved({
        id: res.data!.id, ...input,
        is_active: initial?.is_active ?? true, sort_order: initial?.sort_order ?? 0,
      });
    });
  };

  return (
    <Dialog open onOpenChange={(open) => !open && onCancel()}>
      <DialogContent className="bg-background border-border text-foreground">
        <DialogHeader>
          <DialogTitle>{initial ? 'Edit bank account' : 'New bank account'}</DialogTitle>
          <DialogDescription>Shown to owners as a boost payment destination.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 py-2">
          {error && <div className="p-2.5 rounded-md text-sm bg-red-500/10 text-red-400 border border-red-500/20">{error}</div>}
          <div className="space-y-1.5">
            <label className="block text-sm font-medium text-muted-foreground">Bank name</label>
            <Input value={bankName} onChange={(e) => setBankName(e.target.value)} placeholder="e.g. Commercial Bank of Ethiopia" className="bg-card border-border" />
          </div>
          <div className="space-y-1.5">
            <label className="block text-sm font-medium text-muted-foreground">Account name</label>
            <Input value={accountName} onChange={(e) => setAccountName(e.target.value)} placeholder="e.g. Gezalink PLC" className="bg-card border-border" />
          </div>
          <div className="space-y-1.5">
            <label className="block text-sm font-medium text-muted-foreground">Account number</label>
            <Input value={accountNumber} onChange={(e) => setAccountNumber(e.target.value)} className="bg-card border-border font-mono" />
          </div>
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={onCancel} className="text-muted-foreground">Cancel</Button>
          <Button onClick={submit} disabled={pending || !bankName.trim() || !accountName.trim() || !accountNumber.trim()} className="bg-indigo-600 hover:bg-indigo-500 text-white">
            {pending && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function BankAccountsCard({ initial }: { initial: BoostBankAccountRow[] }) {
  const [rows, setRows] = useState(initial);
  const [editing, setEditing] = useState<BoostBankAccountRow | 'new' | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const toggleActive = (row: BoostBankAccountRow) => {
    setTogglingId(row.id);
    setBoostBankAccountActive(row.id, !row.is_active).then((res) => {
      setTogglingId(null);
      if (res.error) return;
      setRows((prev) => prev.map((r) => (r.id === row.id ? { ...r, is_active: !r.is_active } : r)));
    });
  };

  return (
    <Card className="bg-card border-border shadow-none">
      <CardHeader className="flex flex-row items-center justify-between gap-4 pb-3">
        <div>
          <CardTitle className="text-base flex items-center gap-2"><Landmark className="h-4 w-4 text-indigo-500" /> Boost payout bank accounts</CardTitle>
          <CardDescription>Accounts owners transfer boost payments into.</CardDescription>
        </div>
        <Button size="sm" onClick={() => setEditing('new')} className="bg-indigo-600 hover:bg-indigo-500 text-white">
          <Plus className="h-3.5 w-3.5" /> Add account
        </Button>
      </CardHeader>
      <CardContent className="p-0 overflow-x-auto">
        <Table>
          <TableHeader className="border-border">
            <TableRow className="border-border hover:bg-transparent">
              <TableHead className="text-muted-foreground pl-6">Bank</TableHead>
              <TableHead className="text-muted-foreground">Account name</TableHead>
              <TableHead className="text-muted-foreground">Account number</TableHead>
              <TableHead className="text-muted-foreground">Active</TableHead>
              <TableHead className="text-muted-foreground text-right pr-6">Edit</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow className="border-border"><TableCell colSpan={5} className="text-center py-8 text-muted-foreground">No bank accounts yet.</TableCell></TableRow>
            ) : rows.map((r) => (
              <TableRow key={r.id} className="border-border hover:bg-muted/40">
                <TableCell className="pl-6 font-medium text-foreground">{r.bank_name}</TableCell>
                <TableCell className="text-sm text-muted-foreground">{r.account_name}</TableCell>
                <TableCell className="text-sm font-mono">{r.account_number}</TableCell>
                <TableCell>
                  <Switch checked={r.is_active} disabled={togglingId === r.id} onCheckedChange={() => toggleActive(r)} />
                </TableCell>
                <TableCell className="text-right pr-6">
                  <Button size="icon" variant="ghost" className="h-8 w-8 text-muted-foreground hover:text-foreground" onClick={() => setEditing(r)}>
                    <Pencil className="h-3.5 w-3.5" />
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </CardContent>

      {editing && (
        <BankAccountForm
          initial={editing === 'new' ? null : editing}
          onCancel={() => setEditing(null)}
          onSaved={(row) => {
            setRows((prev) => (prev.some((r) => r.id === row.id) ? prev.map((r) => (r.id === row.id ? row : r)) : [...prev, row]));
            setEditing(null);
          }}
        />
      )}
    </Card>
  );
}

export function BoostPricingManager({
  initialPackages, initialBankAccounts,
}: {
  initialPackages: BoostPackageRow[];
  initialBankAccounts: BoostBankAccountRow[];
}) {
  return (
    <div className="space-y-6">
      <PackagesCard initial={initialPackages} />
      <BankAccountsCard initial={initialBankAccounts} />
    </div>
  );
}
