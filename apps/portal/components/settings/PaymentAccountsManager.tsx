'use client';

import React, { useMemo, useState, useTransition } from 'react';
import {
  createCompanyPaymentAccount, updateCompanyPaymentAccount, setCompanyPaymentAccountActive,
  errorMessage, type CompanyPaymentAccountRow, type CompanyPaymentAccountInput,
} from '@Gezalink/api';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription } from '@/components/ui/dialog';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Plus, Pencil, Loader2, Landmark, Wallet } from 'lucide-react';

type Kind = 'bank' | 'wallet';

const KIND_META: Record<Kind, { title: string; description: string; icon: React.ComponentType<{ className?: string }>; providerLabel: string; providerPlaceholder: string }> = {
  bank: {
    title: 'Bank accounts',
    description: 'Bank branches reps confirm with buyers/tenants when they pay by transfer.',
    icon: Landmark,
    providerLabel: 'Bank name',
    providerPlaceholder: 'e.g. Commercial Bank of Ethiopia',
  },
  wallet: {
    title: 'Wallet accounts',
    description: 'Mobile wallets (Telebirr, Chapa, CBE Birr, ...) reps confirm when buyers pay by wallet.',
    icon: Wallet,
    providerLabel: 'Wallet provider',
    providerPlaceholder: 'e.g. Telebirr',
  },
};

function AccountForm({
  kind, cityId, initial, onSaved, onCancel,
}: {
  kind: Kind;
  cityId: string;
  initial: CompanyPaymentAccountRow | null;
  onSaved: (row: CompanyPaymentAccountRow) => void;
  onCancel: () => void;
}) {
  const meta = KIND_META[kind];
  const [providerName, setProviderName] = useState(initial?.provider_name ?? '');
  const [accountName, setAccountName] = useState(initial?.account_name ?? '');
  const [accountNumber, setAccountNumber] = useState(initial?.account_number ?? '');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const submit = () => {
    setError(null);
    startTransition(async () => {
      const input: CompanyPaymentAccountInput = {
        city_id: cityId, kind, provider_name: providerName.trim(),
        account_name: accountName.trim(), account_number: accountNumber.trim(),
      };
      const res = initial
        ? await updateCompanyPaymentAccount(initial.id, input)
        : await createCompanyPaymentAccount(input);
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
          <DialogTitle>{initial ? `Edit ${kind} account` : `New ${kind} account`}</DialogTitle>
          <DialogDescription>Shown to the rep during Deal Closure for this city.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 py-2">
          {error && <div className="p-2.5 rounded-md text-sm bg-red-500/10 text-red-400 border border-red-500/20">{error}</div>}
          <div className="space-y-1.5">
            <label className="block text-sm font-medium text-muted-foreground">{meta.providerLabel}</label>
            <Input value={providerName} onChange={(e) => setProviderName(e.target.value)} placeholder={meta.providerPlaceholder} className="bg-card border-border" />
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
          <Button
            onClick={submit}
            disabled={pending || !providerName.trim() || !accountName.trim() || !accountNumber.trim()}
            className="bg-indigo-600 hover:bg-indigo-500 text-white"
          >
            {pending && <Loader2 className="h-4 w-4 animate-spin mr-2" />} Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function AccountsCard({
  kind, cityId, rows, onRowsChange,
}: {
  kind: Kind;
  cityId: string;
  rows: CompanyPaymentAccountRow[];
  onRowsChange: (updater: (prev: CompanyPaymentAccountRow[]) => CompanyPaymentAccountRow[]) => void;
}) {
  const meta = KIND_META[kind];
  const Icon = meta.icon;
  const [editing, setEditing] = useState<CompanyPaymentAccountRow | 'new' | null>(null);
  const [togglingId, setTogglingId] = useState<string | null>(null);

  const toggleActive = (row: CompanyPaymentAccountRow) => {
    setTogglingId(row.id);
    setCompanyPaymentAccountActive(row.id, !row.is_active).then((res) => {
      setTogglingId(null);
      if (res.error) return;
      onRowsChange((prev) => prev.map((r) => (r.id === row.id ? { ...r, is_active: !r.is_active } : r)));
    });
  };

  return (
    <Card className="bg-card border-border shadow-none">
      <CardHeader className="flex flex-row items-center justify-between gap-4 pb-3">
        <div>
          <CardTitle className="text-base flex items-center gap-2"><Icon className="h-4 w-4 text-indigo-500" /> {meta.title}</CardTitle>
          <CardDescription>{meta.description}</CardDescription>
        </div>
        <Button size="sm" onClick={() => setEditing('new')} className="bg-indigo-600 hover:bg-indigo-500 text-white">
          <Plus className="h-3.5 w-3.5" /> Add
        </Button>
      </CardHeader>
      <CardContent className="p-0 overflow-x-auto">
        <Table>
          <TableHeader className="border-border">
            <TableRow className="border-border hover:bg-transparent">
              <TableHead className="text-muted-foreground pl-6">{meta.providerLabel}</TableHead>
              <TableHead className="text-muted-foreground">Account name</TableHead>
              <TableHead className="text-muted-foreground">Account number</TableHead>
              <TableHead className="text-muted-foreground">Active</TableHead>
              <TableHead className="text-muted-foreground text-right pr-6">Edit</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.length === 0 ? (
              <TableRow className="border-border"><TableCell colSpan={5} className="text-center py-8 text-muted-foreground">No {kind} accounts for this city yet.</TableCell></TableRow>
            ) : rows.map((r) => (
              <TableRow key={r.id} className="border-border hover:bg-muted/40">
                <TableCell className="pl-6 font-medium text-foreground">{r.provider_name}</TableCell>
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
        <AccountForm
          kind={kind}
          cityId={cityId}
          initial={editing === 'new' ? null : editing}
          onCancel={() => setEditing(null)}
          onSaved={(row) => {
            onRowsChange((prev) => (prev.some((r) => r.id === row.id) ? prev.map((r) => (r.id === row.id ? row : r)) : [...prev, row]));
            setEditing(null);
          }}
        />
      )}
    </Card>
  );
}

export function PaymentAccountsManager({
  initialAccounts, cities,
}: {
  initialAccounts: CompanyPaymentAccountRow[];
  cities: { id: string; name: string }[];
}) {
  const [rows, setRows] = useState(initialAccounts);
  const [cityId, setCityId] = useState(cities[0]?.id ?? '');

  const cityRows = useMemo(() => rows.filter((r) => r.city_id === cityId), [rows, cityId]);
  const bankRows = useMemo(() => cityRows.filter((r) => r.kind === 'bank'), [cityRows]);
  const walletRows = useMemo(() => cityRows.filter((r) => r.kind === 'wallet'), [cityRows]);

  if (!cities.length) {
    return (
      <div className="p-4 border border-amber-500/20 bg-amber-500/10 text-amber-300 rounded-lg text-sm">
        No cities configured yet — add a city under Geography before registering payment accounts.
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="max-w-xs space-y-1.5">
        <label className="block text-sm font-medium text-muted-foreground">City</label>
        <Select value={cityId} onValueChange={(v) => setCityId(v ?? '')}>
          <SelectTrigger className="bg-background border-border text-foreground">
            <SelectValue placeholder="Select a city" />
          </SelectTrigger>
          <SelectContent className="bg-card border-border text-foreground">
            {cities.map((c) => (
              <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <AccountsCard kind="bank" cityId={cityId} rows={bankRows} onRowsChange={setRows} />
      <AccountsCard kind="wallet" cityId={cityId} rows={walletRows} onRowsChange={setRows} />
    </div>
  );
}
