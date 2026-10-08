'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { CustomerStatus } from '@Gezalink/database';
import {
  addCustomerContact, getCustomer360, mergeCustomers, searchCustomers, setCustomerStatus, updateCustomer,
} from '@Gezalink/api/actions/customers';
import type { Customer360, CustomerSearchHit } from '@Gezalink/api/domain/customers';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { describeError } from '@/components/intake/intake-meta';
import { Loader2 } from 'lucide-react';
import { CUSTOMER_STATUS_LABEL, mergeCounts } from './customer-meta';

const selectClass = 'h-9 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground';

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label className="text-sm font-medium text-muted-foreground">{label}</label>
      {children}
    </div>
  );
}

/** Name and preferences. */
export function EditCustomerDialog({
  customer, open, onOpenChange,
}: { customer: Customer360; open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const [name, setName] = useState(customer.full_name ?? '');
  const [language, setLanguage] = useState<string>(customer.preferred_language ?? '');
  const [channel, setChannel] = useState<string>(customer.preferred_channel ?? '');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const save = () => {
    setError(null);
    start(async () => {
      const res = await updateCustomer(customer.id, {
        fullName: name.trim() || null,
        preferredLanguage: (language || null) as never,
        preferredChannel: (channel || null) as never,
      });
      if (res.error) { setError(describeError(res.error)); return; }
      onOpenChange(false);
      router.refresh();
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border-border bg-background text-foreground">
        <DialogHeader>
          <DialogTitle>Edit customer</DialogTitle>
          <DialogDescription>Name and how they prefer to be reached.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 py-1">
          <Field label="Full name"><Input value={name} onChange={(e) => setName(e.target.value)} className="bg-card border-border" /></Field>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Language">
              <select value={language} onChange={(e) => setLanguage(e.target.value)} className={selectClass}>
                <option value="">Not set</option><option value="en">English</option><option value="am">አማርኛ</option>
              </select>
            </Field>
            <Field label="Preferred channel">
              <select value={channel} onChange={(e) => setChannel(e.target.value)} className={selectClass}>
                <option value="">Not set</option><option value="phone">Phone call</option><option value="whatsapp">WhatsApp</option><option value="telegram">Telegram</option>
              </select>
            </Field>
          </div>
          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={pending}>Cancel</Button>
          <Button onClick={save} disabled={pending}>{pending && <Loader2 className="h-4 w-4 animate-spin" />} Save</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** Add a phone, email or Telegram handle. A number another customer holds offers the merge, not a dead end. */
export function AddContactDialog({
  customerId, open, onOpenChange, canMerge,
}: { customerId: string; open: boolean; onOpenChange: (o: boolean) => void; canMerge: boolean }) {
  const router = useRouter();
  const [kind, setKind] = useState<'phone' | 'email' | 'telegram'>('phone');
  const [value, setValue] = useState('');
  const [whatsapp, setWhatsapp] = useState(false);
  const [primary, setPrimary] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const save = () => {
    setError(null);
    setConflict(null);
    start(async () => {
      const res = await addCustomerContact(customerId, {
        kind, value: value.trim(), isWhatsapp: kind === 'phone' && whatsapp, isPrimary: primary,
      });
      if (res.error) {
        setError(describeError(res.error));
        if (canMerge && res.conflict) setConflict(res.conflict.customer_id);
        return;
      }
      setValue('');
      onOpenChange(false);
      router.refresh();
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border-border bg-background text-foreground">
        <DialogHeader><DialogTitle>Add a contact</DialogTitle></DialogHeader>
        <div className="space-y-3 py-1">
          <div className="grid grid-cols-3 gap-3">
            <Field label="Kind">
              <select value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} className={selectClass}>
                <option value="phone">Phone</option><option value="email">Email</option><option value="telegram">Telegram</option>
              </select>
            </Field>
            <div className="col-span-2"><Field label="Value"><Input value={value} onChange={(e) => setValue(e.target.value)} className="bg-card border-border" /></Field></div>
          </div>
          {kind === 'phone' && (
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={whatsapp} onChange={(e) => setWhatsapp(e.target.checked)} /> This number is on WhatsApp</label>
          )}
          <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={primary} onChange={(e) => setPrimary(e.target.checked)} /> Make it the primary {kind}</label>
          {error && <p className="text-sm text-destructive">{error}</p>}
          {conflict && (
            <p className="text-sm text-muted-foreground">
              Another customer holds this contact. <Link href={`/admin/customers/${conflict}`} className="text-primary hover:underline">Open them</Link> to merge the two records.
            </p>
          )}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={pending}>Cancel</Button>
          <Button onClick={save} disabled={pending || !value.trim()}>{pending && <Loader2 className="h-4 w-4 animate-spin" />} Add</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function SetStatusDialog({
  customer, open, onOpenChange,
}: { customer: Customer360; open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const [status, setStatus] = useState<CustomerStatus>(customer.status);
  const [reason, setReason] = useState(customer.blocked_reason ?? '');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const save = () => {
    setError(null);
    start(async () => {
      const res = await setCustomerStatus(customer.id, status, reason.trim() || null);
      if (res.error) { setError(describeError(res.error)); return; }
      onOpenChange(false);
      router.refresh();
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border-border bg-background text-foreground">
        <DialogHeader>
          <DialogTitle>Customer status</DialogTitle>
          <DialogDescription>A blocked customer cannot start new requirements or inquiries.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 py-1">
          <Field label="Status">
            <select value={status} onChange={(e) => setStatus(e.target.value as CustomerStatus)} className={selectClass}>
              {Object.entries(CUSTOMER_STATUS_LABEL).map(([v, l]) => <option key={v} value={v}>{l}</option>)}
            </select>
          </Field>
          <Field label={status === 'blocked' ? 'Reason (required)' : 'Reason (optional)'}>
            <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} className="bg-card border-border" />
          </Field>
          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={pending}>Cancel</Button>
          <Button onClick={save} disabled={pending || (status === 'blocked' && !reason.trim())}>
            {pending && <Loader2 className="h-4 w-4 animate-spin" />} Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Summary({ title, c }: { title: string; c: Customer360 }) {
  const n = mergeCounts(c);
  const rows: Array<[string, number]> = [
    ['Contacts', n.contacts], ['Requirements', n.requirements], ['Offers', n.offers], ['Showings', n.showings],
    ['Inquiries', n.inquiries], ['Activities', n.activities], ['Follow-ups', n.followUps],
  ];
  return (
    <div className="rounded-lg border border-border bg-card p-3">
      <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">{title}</p>
      <p className="mt-0.5 font-medium text-foreground">{c.full_name ?? 'Unnamed customer'}</p>
      <dl className="mt-2 space-y-0.5 text-sm">
        {rows.map(([k, v]) => (
          <div key={k} className="flex justify-between"><dt className="text-muted-foreground">{k}</dt><dd className="tabular-nums">{v}</dd></div>
        ))}
      </dl>
    </div>
  );
}

/**
 * Merge this customer **into** another (D7's escape hatch, `city_admin` /
 * `super_admin`). Irreversible, so it shows both records' summaries side by side
 * and lists what moves before the button is live. The record being viewed is the
 * one that disappears; the one picked is kept.
 */
export function MergeCustomerDialog({
  customer, open, onOpenChange,
}: { customer: Customer360; open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const [query, setQuery] = useState('');
  const [hits, setHits] = useState<CustomerSearchHit[] | null>(null);
  const [target, setTarget] = useState<Customer360 | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const pick = (id: string) => {
    setError(null);
    start(async () => {
      const res = await getCustomer360(id);
      if (res.error || !res.data) { setError(describeError(res.error)); return; }
      setTarget(res.data);
    });
  };

  const search = () => {
    setError(null);
    start(async () => {
      const res = await searchCustomers(query);
      if (res.error || !res.data) { setError(describeError(res.error)); return; }
      setHits(res.data.hits.filter((h) => h.id !== customer.id));
    });
  };

  const confirm = () => {
    if (!target) return;
    setError(null);
    start(async () => {
      const res = await mergeCustomers(customer.id, target.id, note.trim() || null);
      if (res.error) { setError(describeError(res.error)); return; }
      onOpenChange(false);
      router.push(`/admin/customers/${target.id}`);
      router.refresh();
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-2xl border-border bg-background text-foreground">
        <DialogHeader>
          <DialogTitle>Merge this customer into another</DialogTitle>
          <DialogDescription>
            Everything on {customer.full_name ?? 'this record'} moves to the customer you pick, and this record is retired. It cannot be undone.
          </DialogDescription>
        </DialogHeader>

        {!target ? (
          <div className="space-y-3">
            <div className="flex gap-2">
              <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Phone, email, Telegram or name"
                onKeyDown={(e) => { if (e.key === 'Enter') search(); }} className="bg-card border-border" />
              <Button onClick={search} disabled={pending || query.trim().length < 2}>{pending && <Loader2 className="h-4 w-4 animate-spin" />} Search</Button>
            </div>
            {hits && hits.length === 0 && <p className="text-sm text-muted-foreground">No other customer matches.</p>}
            <ul className="space-y-1.5">
              {hits?.map((h) => (
                <li key={h.id} className="flex items-center justify-between rounded-md border border-border px-3 py-2 text-sm">
                  <span>
                    <span className="font-medium">{h.full_name ?? 'Unnamed customer'}</span>
                    <span className="ml-2 text-muted-foreground">{h.contacts.map((c) => c.masked).join(' · ')}</span>
                  </span>
                  <Button size="sm" variant="outline" onClick={() => pick(h.id)} disabled={pending}>Select</Button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="grid grid-cols-2 gap-3">
              <Summary title="Retired (this record)" c={customer} />
              <Summary title="Kept" c={target} />
            </div>
            <p className="text-sm text-muted-foreground">
              Moves to <span className="font-medium text-foreground">{target.full_name ?? 'the kept customer'}</span>: all contacts (a duplicate number is kept once),
              requirements, inquiries, offers, showings, activities and follow-ups
              {customer.profile ? ', and the linked account if the kept record has none' : ''}.
            </p>
            <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} placeholder="Why are these the same person? (recorded in the audit log)" className="bg-card border-border" />
            <button type="button" className="text-xs text-primary hover:underline" onClick={() => setTarget(null)}>Choose someone else</button>
          </div>
        )}
        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={pending}>Cancel</Button>
          <Button variant="destructive" onClick={confirm} disabled={pending || !target}>
            {pending && <Loader2 className="h-4 w-4 animate-spin" />} Merge
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
