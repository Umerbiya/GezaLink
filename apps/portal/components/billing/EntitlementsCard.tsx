'use client';

import React, { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import type { EntitlementRow, LedgerRow } from '@Gezalink/api/modules/billing';
import { grantEntitlementAction } from '@Gezalink/api/modules/billing/actions';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { billingErrorText } from '@/lib/billing';
import {
  CATEGORY_LABELS,
  DURATION_PRESETS,
  EMPTY_GRANT,
  EVENT_LABELS,
  KINDS,
  KIND_LABELS,
  NOTE_MAX,
  PURPOSE_LABELS,
  SOURCE_LABELS,
  STATUS_LABELS,
  forText,
  grantFromDraft,
  stockSummary,
  withKind,
  type GrantDraft,
} from '@/lib/entitlements';
import { cn } from '@/lib/utils';

const SELECT =
  'h-8 w-full rounded-lg border border-input bg-transparent px-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50';

const STATUS_TONE: Record<EntitlementRow['status'], string> = {
  available: 'border-transparent bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  consumed: 'border-transparent bg-sky-500/10 text-sky-700 dark:text-sky-300',
  expired: 'border-transparent bg-muted text-muted-foreground',
  revoked: 'border-transparent bg-muted text-muted-foreground',
};

const day = (iso: string | null) => (iso ? new Date(iso).toISOString().slice(0, 10) : '—');

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="grid gap-1 text-xs font-medium text-muted-foreground">
      {label}
      {children}
    </label>
  );
}

function GrantForm({ userId, userName }: { userId: string; userName: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [draft, setDraft] = useState<GrantDraft>(EMPTY_GRANT);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const set = <K extends keyof GrantDraft>(k: K, v: GrantDraft[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const isSlot = draft.kind === 'listing_slot';
  const isRefresh = draft.kind === 'refresh';

  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    setDone(null);
    const built = grantFromDraft(userId, draft, new Date());
    if ('error' in built) {
      setError(billingErrorText(built.error));
      return;
    }
    setError(null);
    startTransition(async () => {
      const res = await grantEntitlementAction(built.request);
      if (res.error) {
        setError(billingErrorText(res.error));
        return;
      }
      setDone(`Added ${res.data.ids.length} × ${KIND_LABELS[built.request.kind].toLowerCase()} to ${userName}.`);
      setDraft(EMPTY_GRANT);
      router.refresh();
    });
  };

  return (
    <form onSubmit={submit} className="space-y-3" aria-label="Grant stock">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="What">
          <select aria-label="Kind" className={SELECT} value={draft.kind} onChange={(e) => setDraft(withKind(draft, e.target.value as GrantDraft['kind']))} disabled={pending}>
            {KINDS.map((k) => (
              <option key={k} value={k}>{KIND_LABELS[k]}</option>
            ))}
          </select>
        </Field>
        {isSlot ? (
          <>
            <Field label="Category">
              <select aria-label="Category" className={SELECT} value={draft.category} onChange={(e) => set('category', e.target.value as GrantDraft['category'])} disabled={pending}>
                <option value="">Any category</option>
                {Object.entries(CATEGORY_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            </Field>
            <Field label="Purpose">
              <select aria-label="Purpose" className={SELECT} value={draft.purpose} onChange={(e) => set('purpose', e.target.value as GrantDraft['purpose'])} disabled={pending}>
                <option value="">Rent or sale</option>
                {Object.entries(PURPOSE_LABELS).map(([k, v]) => (
                  <option key={k} value={k}>{v}</option>
                ))}
              </select>
            </Field>
          </>
        ) : null}
        {!isRefresh ? (
          <Field label={isSlot ? 'Listing runs for (days)' : 'Boost runs for (days)'}>
            <Input
              aria-label="Days"
              inputMode="numeric"
              list={`grant-days-${draft.kind}`}
              value={draft.durationDays}
              onChange={(e) => set('durationDays', e.target.value)}
              disabled={pending}
              maxLength={3}
            />
            <datalist id={`grant-days-${draft.kind}`}>
              {DURATION_PRESETS[draft.kind].map((d) => (
                <option key={d} value={d} />
              ))}
            </datalist>
          </Field>
        ) : null}
        <Field label="How many">
          <Input aria-label="Quantity" inputMode="numeric" value={draft.quantity} onChange={(e) => set('quantity', e.target.value)} disabled={pending} maxLength={2} />
        </Field>
        <Field label="Use by (optional)">
          <Input aria-label="Use by" type="date" value={draft.validUntil} onChange={(e) => set('validUntil', e.target.value)} disabled={pending} />
        </Field>
      </div>
      <Field label={`Why (recorded in the history and the audit log, ${NOTE_MAX} characters at most)`}>
        <Textarea aria-label="Reason" rows={2} value={draft.note} onChange={(e) => set('note', e.target.value)} disabled={pending} maxLength={NOTE_MAX} placeholder="For example: goodwill after the payment outage on 2 December" />
      </Field>
      <div className="flex items-center gap-3">
        <Button type="submit" disabled={pending}>
          {pending ? <Loader2 className="size-4 animate-spin" /> : null} Grant
        </Button>
        {done ? <p role="status" className="text-sm text-emerald-700 dark:text-emerald-300">{done}</p> : null}
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
      </div>
    </form>
  );
}

/**
 * What a member has to spend, what they have spent, and, for Admin and Finance, a form to give them more (matrix key
 * `entitlement.grant`). The page decides who sees it; the service and the database refuse everyone else regardless.
 */
export function EntitlementsCard({
  userId,
  userName,
  stock,
  ledger,
  now = new Date(),
}: {
  userId: string;
  userName: string;
  stock: EntitlementRow[];
  ledger: LedgerRow[];
  now?: Date;
}) {
  const summary = stockSummary(stock, now);
  return (
    <Card>
      <CardHeader>
        <CardTitle>Listing slots and boosts</CardTitle>
        <CardDescription>
          What {userName} can spend on listings and boosts, from purchases, grants and credits for rejected listings. Spent first: credit, then
          migration, grant, plan, then purchased, always the stock that runs out soonest.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6">
        <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {summary.map((s) => (
            <div key={s.kind} className="rounded-lg border border-border bg-background/50 p-3">
              <dt className="text-xs font-medium text-muted-foreground">{KIND_LABELS[s.kind]}</dt>
              <dd className="text-2xl font-semibold tabular-nums">{s.available}</dd>
              <dd className="text-xs text-muted-foreground">{s.available === 0 ? 'none available' : s.nextExpiry ? `next runs out ${day(s.nextExpiry)}` : 'does not run out'}</dd>
            </div>
          ))}
        </dl>

        <section aria-label="Grant stock" className="space-y-2">
          <h3 className="text-sm font-semibold">Grant stock</h3>
          <GrantForm userId={userId} userName={userName} />
        </section>

        <section aria-label="Stock" className="space-y-2">
          <h3 className="text-sm font-semibold">Stock</h3>
          {stock.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>What</TableHead>
                    <TableHead>For</TableHead>
                    <TableHead>From</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead>Use by</TableHead>
                    <TableHead>Used on / order</TableHead>
                    <TableHead>Added</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {stock.map((r) => (
                    <TableRow key={r.id} className={cn(r.status !== 'available' && 'text-muted-foreground')}>
                      <TableCell className="font-medium">{KIND_LABELS[r.kind]}</TableCell>
                      <TableCell>{forText(r) || '—'}</TableCell>
                      <TableCell>{SOURCE_LABELS[r.source]}</TableCell>
                      <TableCell>
                        <Badge variant="outline" className={STATUS_TONE[r.status]}>{STATUS_LABELS[r.status]}</Badge>
                      </TableCell>
                      <TableCell className="tabular-nums">{r.valid_until ? day(r.valid_until) : 'No end'}</TableCell>
                      <TableCell>{r.listing_title ?? (r.order_reference ? `Order ${r.order_reference}` : '—')}</TableCell>
                      <TableCell className="tabular-nums">{day(r.created_at)}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
          )}
        </section>

        <section aria-label="History" className="space-y-2">
          <h3 className="text-sm font-semibold">History</h3>
          {ledger.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing yet.</p>
          ) : (
            <ul className="space-y-1 text-sm">
              {ledger.map((g) => (
                <li key={g.id} className="flex flex-wrap gap-x-2">
                  <span className="tabular-nums text-muted-foreground">{day(g.at)}</span>
                  <span className="font-medium">{EVENT_LABELS[g.event]}</span>
                  <span>{KIND_LABELS[g.kind]}</span>
                  {g.actor_name ? <span className="text-muted-foreground">by {g.actor_name}</span> : null}
                  {g.note ? <span className="text-muted-foreground">· {g.note}</span> : null}
                </li>
              ))}
            </ul>
          )}
        </section>
      </CardContent>
    </Card>
  );
}
