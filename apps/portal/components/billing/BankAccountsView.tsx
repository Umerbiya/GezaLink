'use client';

import React, { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2, Plus } from 'lucide-react';
import type { BankAccount } from '@Gezalink/api/modules/billing';
import { createBankAccountAction, updateBankAccountAction } from '@Gezalink/api/modules/billing/actions';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { billingErrorText } from '@/lib/billing';
import { EMPTY_ACCOUNT, KIND_WORDING, accountDraft, accountFromDraft, nextSortOrder, type AccountDraft } from '@/lib/bank-accounts';
import { cn } from '@/lib/utils';

const SELECT =
  'h-8 w-full rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50';

function Fields({ draft, onChange, disabled }: { draft: AccountDraft; onChange: (d: AccountDraft) => void; disabled: boolean }) {
  const set = <K extends keyof AccountDraft>(k: K, v: AccountDraft[K]) => onChange({ ...draft, [k]: v });
  return (
    <>
      <Input aria-label="Bank or wallet name" placeholder="Bank or wallet" value={draft.bank_name} onChange={(e) => set('bank_name', e.target.value)} disabled={disabled} maxLength={80} />
      <Input aria-label="Account holder" placeholder="Account holder" value={draft.account_name} onChange={(e) => set('account_name', e.target.value)} disabled={disabled} maxLength={120} />
      <Input aria-label="Account number" placeholder="Account number or phone" value={draft.account_number} onChange={(e) => set('account_number', e.target.value)} disabled={disabled} maxLength={40} />
      <select aria-label="Kind" className={SELECT} value={draft.kind} onChange={(e) => set('kind', e.target.value as AccountDraft['kind'])} disabled={disabled}>
        <option value="bank">{KIND_WORDING.bank}</option>
        <option value="wallet">{KIND_WORDING.wallet}</option>
      </select>
      <Input aria-label="Order" inputMode="numeric" placeholder="Order" value={draft.sort_order} onChange={(e) => set('sort_order', e.target.value)} disabled={disabled} className="w-20" />
    </>
  );
}

function AccountRow({ account, canEdit, accounts }: { account: BankAccount; canEdit: boolean; accounts: BankAccount[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<AccountDraft>(() => accountDraft(account));
  const [error, setError] = useState<string | null>(null);

  // `source` is what is sent: the form while editing, the stored row for Retire and Restore (never a draft that may have gone stale).
  const send = (source: AccountDraft, isActive: boolean, afterwards: () => void) => {
    const built = accountFromDraft(source, isActive, nextSortOrder(accounts));
    if ('error' in built) {
      setError(billingErrorText(built.error));
      return;
    }
    setError(null);
    startTransition(async () => {
      const res = await updateBankAccountAction({ id: account.id, values: built.values });
      if (res.error) {
        setError(billingErrorText(res.error));
        return;
      }
      afterwards();
      router.refresh();
    });
  };

  if (editing) {
    return (
      <TableRow>
        <TableCell colSpan={canEdit ? 6 : 5}>
          <div className="grid items-center gap-2 sm:grid-cols-[1fr_1fr_1fr_9rem_5rem_auto]">
            <Fields draft={draft} onChange={setDraft} disabled={pending} />
            <div className="flex gap-2">
              <Button type="button" size="sm" onClick={() => send(draft, account.is_active, () => setEditing(false))} disabled={pending}>
                {pending ? <Loader2 className="size-3.5 animate-spin" /> : null} Save
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => { setEditing(false); setDraft(accountDraft(account)); setError(null); }} disabled={pending}>
                Cancel
              </Button>
            </div>
          </div>
          {error ? <p role="alert" className="mt-1 text-xs text-destructive">{error}</p> : null}
        </TableCell>
      </TableRow>
    );
  }

  return (
    <TableRow className={cn(!account.is_active && 'text-muted-foreground')}>
      <TableCell className="font-medium">{account.bank_name}</TableCell>
      <TableCell>{account.account_name}</TableCell>
      <TableCell className="tabular-nums">{account.account_number}</TableCell>
      <TableCell>{KIND_WORDING[account.kind]}</TableCell>
      <TableCell>
        <Badge variant="outline" className={account.is_active ? 'border-transparent bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' : 'border-transparent bg-muted text-muted-foreground'}>
          {account.is_active ? 'Shown at checkout' : 'Retired'}
        </Badge>
      </TableCell>
      {canEdit ? (
        <TableCell className="space-x-2 text-right">
          <Button type="button" size="sm" variant="ghost" onClick={() => { setDraft(accountDraft(account)); setError(null); setEditing(true); }} disabled={pending}>
            Edit
          </Button>
          <Button type="button" size="sm" variant="outline" onClick={() => send(accountDraft(account), !account.is_active, () => undefined)} disabled={pending}>
            {account.is_active ? 'Retire' : 'Restore'}
          </Button>
          {error ? <p role="alert" className="mt-1 text-xs text-destructive">{error}</p> : null}
        </TableCell>
      ) : null}
    </TableRow>
  );
}

function AddAccount({ accounts }: { accounts: BankAccount[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [draft, setDraft] = useState<AccountDraft>(EMPTY_ACCOUNT);
  const [error, setError] = useState<string | null>(null);

  const add = (e: React.FormEvent) => {
    e.preventDefault();
    const built = accountFromDraft(draft, true, nextSortOrder(accounts));
    if ('error' in built) {
      setError(billingErrorText(built.error));
      return;
    }
    setError(null);
    startTransition(async () => {
      const res = await createBankAccountAction(built.values);
      if (res.error) {
        setError(billingErrorText(res.error));
        return;
      }
      setDraft(EMPTY_ACCOUNT);
      router.refresh();
    });
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>Add an account</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={add} className="grid items-center gap-2 sm:grid-cols-[1fr_1fr_1fr_9rem_5rem_auto]">
          <Fields draft={draft} onChange={setDraft} disabled={pending} />
          <Button type="submit" disabled={pending}>
            {pending ? <Loader2 className="size-4 animate-spin" /> : <Plus className="size-4" />} Add
          </Button>
        </form>
        {error ? <p role="alert" className="mt-2 text-sm text-destructive">{error}</p> : null}
      </CardContent>
    </Card>
  );
}

export function BankAccountsView({ accounts, canEdit }: { accounts: BankAccount[]; canEdit: boolean }) {
  return (
    <div className="space-y-6">
      <p className="text-sm text-muted-foreground">
        These are the accounts a buyer is shown at checkout, in this order, with the reference to put in the transfer. An account is retired, never
        deleted, because an earlier order can name it.
        {canEdit ? '' : ' You can read the accounts but only an administrator can change them.'}
      </p>

      {canEdit ? <AddAccount accounts={accounts} /> : null}

      <Card>
        <CardContent className="overflow-x-auto pt-4">
          {accounts.length === 0 ? (
            <p className="text-sm text-muted-foreground">No account yet. A buyer cannot pay until one is added and shown.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Bank or wallet</TableHead>
                  <TableHead>Account holder</TableHead>
                  <TableHead>Number</TableHead>
                  <TableHead>Kind</TableHead>
                  <TableHead>Status</TableHead>
                  {canEdit ? <TableHead className="text-right">&nbsp;</TableHead> : null}
                </TableRow>
              </TableHeader>
              <TableBody>
                {accounts.map((a) => (
                  <AccountRow key={a.id} account={a} canEdit={canEdit} accounts={accounts} />
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
