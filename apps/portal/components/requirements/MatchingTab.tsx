'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  confirmListingAvailable, logListerCall, reportListingUnavailable, setShortlistStatus, suggestListing,
} from '@Gezalink/api/actions/advisor';
import { moveListingToRequirement } from '@Gezalink/api/actions/requirements';
import type { ShortlistRow } from '@Gezalink/api/domain/shortlist';
import type { ShortlistListing, MatchingListing } from '@Gezalink/api/domain/shortlist';
import type { CallDisposition } from '@Gezalink/api/call-disposition';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { CallOutcomeBar } from '@/components/activity/CallOutcomeBar';
import { describeError, formatEtb, REQUIREMENT_STATUS_LABEL } from '@/components/intake/intake-meta';
import { Loader2, Plus } from 'lucide-react';
import { SHORTLIST_CHIP } from './requirement-meta';
import type { SiblingRequirement } from './WorkspaceHeader';

export type ShortlistItem = ShortlistRow & ShortlistListing;

const UNAVAILABLE_REASONS: Array<{ value: string; label: string }> = [
  { value: 'already_rented', label: 'Already rented' },
  { value: 'already_sold', label: 'Already sold' },
  { value: 'owner_changed_mind', label: 'Owner changed their mind' },
  { value: 'price_changed', label: 'Price changed' },
  { value: 'temporarily_unavailable', label: 'Temporarily unavailable' },
];

export interface MatchingCan {
  shortlist: boolean;
  resolveListerTask: boolean;
  moveListing: boolean;
}

function ReportUnavailableDialog({
  listingId, requirementId, open, onOpenChange,
}: { listingId: string; requirementId: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const [reason, setReason] = useState('already_rented');
  const [newPrice, setNewPrice] = useState('');
  const [returnDate, setReturnDate] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const submit = () => {
    setError(null);
    start(async () => {
      const res = await reportListingUnavailable(listingId, reason as never, {
        requirementId,
        newPrice: reason === 'price_changed' ? newPrice.trim() || null : null,
        returnDate: reason === 'temporarily_unavailable' ? returnDate || null : null,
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
          <DialogTitle>Report the listing unavailable</DialogTitle>
          <DialogDescription>Only after speaking to the lister. This moves the listing, not just this shortlist.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 py-1">
          <select value={reason} onChange={(e) => setReason(e.target.value)} className="h-9 w-full rounded-md border border-border bg-card px-2 text-sm text-foreground">
            {UNAVAILABLE_REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
          </select>
          {reason === 'price_changed' && <Input inputMode="decimal" value={newPrice} onChange={(e) => setNewPrice(e.target.value)} placeholder="New price (ETB)" className="bg-card border-border" />}
          {reason === 'temporarily_unavailable' && <Input type="date" value={returnDate} onChange={(e) => setReturnDate(e.target.value)} className="bg-card border-border" />}
          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={pending}>Cancel</Button>
          <Button onClick={submit} disabled={pending || (reason === 'price_changed' && !newPrice.trim())}>{pending && <Loader2 className="h-4 w-4 animate-spin" />} Report</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function MoveListingDialog({
  rowId, siblings, open, onOpenChange,
}: { rowId: string; siblings: SiblingRequirement[]; open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const [target, setTarget] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const submit = () => {
    setError(null);
    start(async () => {
      const res = await moveListingToRequirement(rowId, target);
      if (res.error) { setError(describeError(res.error)); return; }
      onOpenChange(false);
      router.refresh();
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border-border bg-background text-foreground">
        <DialogHeader>
          <DialogTitle>Move to another requirement</DialogTitle>
          <DialogDescription>For a listing attached to the wrong need. Its showings and offers for this customer move with it.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 py-1">
          {siblings.length === 0 ? <p className="text-sm text-muted-foreground">This customer has no other live requirement.</p> : (
            <select value={target} onChange={(e) => setTarget(e.target.value)} className="h-9 w-full rounded-md border border-border bg-card px-2 text-sm text-foreground">
              <option value="">Move to…</option>
              {siblings.map((s) => <option key={s.id} value={s.id}>{s.label} ({REQUIREMENT_STATUS_LABEL[s.status] ?? s.status})</option>)}
            </select>
          )}
          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={pending}>Cancel</Button>
          <Button onClick={submit} disabled={pending || !target}>{pending && <Loader2 className="h-4 w-4 animate-spin" />} Move</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ShortlistCard({
  item, requirementId, can, siblings, closed,
}: { item: ShortlistItem; requirementId: string; can: MatchingCan; siblings: SiblingRequirement[]; closed: boolean }) {
  const router = useRouter();
  const [dialing, setDialing] = useState(false);
  const [unavailableOpen, setUnavailableOpen] = useState(false);
  const [moveOpen, setMoveOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const chip = SHORTLIST_CHIP[item.status];

  const act = (fn: () => Promise<{ error: Parameters<typeof describeError>[0] }>) =>
    start(async () => {
      setError(null);
      const res = await fn();
      if (res.error) { setError(describeError(res.error)); return; }
      router.refresh();
    });

  const onLog = async (disposition: CallDisposition, note: string) => {
    const res = await logListerCall(item.listingId, requirementId, disposition, note || null);
    if (res.error) return { error: describeError(res.error) };
    router.refresh();
    return {};
  };

  const writable = !closed;

  return (
    <Card className="shadow-none">
      <CardContent className="space-y-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div className="min-w-0">
            <Link href={`/admin/listings/${item.listingId}`} className="block truncate font-medium text-primary hover:underline">{item.title}</Link>
            <p className="text-xs text-muted-foreground">{item.subCity ?? '—'} · {formatEtb(item.price)}{item.listingStatus !== 'active' ? ` · listing ${item.listingStatus.replace(/_/g, ' ')}` : ''}</p>
          </div>
          <Badge variant="outline" className={chip?.className}>{chip?.label ?? item.status}</Badge>
        </div>
        {item.note && <p className="border-l-2 border-border pl-2 text-xs text-muted-foreground">{item.note}</p>}

        {writable && (
          <div className="flex flex-wrap gap-2">
            {can.shortlist && item.status !== 'interested' && (
              <Button size="sm" variant="outline" disabled={pending} onClick={() => act(() => setShortlistStatus(item.id, 'interested'))}>Mark interested</Button>
            )}
            {can.shortlist && item.status !== 'rejected' && (
              <Button size="sm" variant="outline" disabled={pending} onClick={() => act(() => setShortlistStatus(item.id, 'rejected'))}>Mark rejected</Button>
            )}
            {can.resolveListerTask && (
              <>
                <Button size="sm" variant="outline" disabled={pending} onClick={() => act(() => confirmListingAvailable(item.listingId, requirementId))}>Confirm available</Button>
                <Button size="sm" variant="outline" disabled={pending} onClick={() => setUnavailableOpen(true)}>Report unavailable</Button>
                <Button size="sm" variant="outline" onClick={() => setDialing((v) => !v)}>Log lister call</Button>
              </>
            )}
            {can.moveListing && siblings.length > 0 && (
              <Button size="sm" variant="ghost" onClick={() => setMoveOpen(true)}>Move to requirement…</Button>
            )}
          </div>
        )}

        {dialing && (
          <div className="max-w-md">
            <CallOutcomeBar phone={item.lister.phone} name={item.lister.name ?? 'Lister'} label="Lister" onLog={onLog}
              notePlaceholder="What the lister said about availability" />
          </div>
        )}
        {error && <p className="text-xs text-destructive">{error}</p>}

        <ReportUnavailableDialog listingId={item.listingId} requirementId={requirementId} open={unavailableOpen} onOpenChange={setUnavailableOpen} />
        <MoveListingDialog rowId={item.id} siblings={siblings} open={moveOpen} onOpenChange={setMoveOpen} />
      </CardContent>
    </Card>
  );
}

/**
 * Matching tab (stage-3.md Phase 3.4): the shortlist with a status chip per row,
 * and the listings that fit the criteria and are not yet on it.
 *
 * What a row offers comes from `can`: marking interest / suggesting is
 * `shortlist.write` (owner, intake before active), confirming availability or
 * ringing the lister is `lister_task.resolve`, moving a listing is
 * `requirement.move_listing`. A closed requirement is read-only throughout.
 */
export function MatchingTab({
  requirementId, shortlist, matches, can, siblings, closed,
}: {
  requirementId: string;
  shortlist: ShortlistItem[];
  matches: MatchingListing[];
  can: MatchingCan;
  siblings: SiblingRequirement[];
  closed: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [, start] = useTransition();

  const suggest = (listingId: string) => {
    setError(null);
    setBusy(listingId);
    start(async () => {
      const res = await suggestListing(requirementId, listingId);
      setBusy(null);
      if (res.error) { setError(describeError(res.error)); return; }
      router.refresh();
    });
  };

  return (
    <div className="space-y-6">
      <div className="space-y-2">
        <h2 className="text-sm font-semibold text-foreground">Shortlist <span className="text-xs font-normal text-muted-foreground">({shortlist.length})</span></h2>
        {shortlist.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing on the shortlist yet. Suggest a listing from the matches below.</p>
        ) : (
          <div className="grid gap-3 lg:grid-cols-2">
            {shortlist.map((s) => <ShortlistCard key={s.id} item={s} requirementId={requirementId} can={can} siblings={siblings} closed={closed} />)}
          </div>
        )}
      </div>

      {!closed && (
        <Card className="shadow-none">
          <CardHeader className="pb-2"><CardTitle className="text-base">Matching listings <span className="text-sm font-normal text-muted-foreground">{matches.length}</span></CardTitle></CardHeader>
          <CardContent>
            {error && <p className="mb-2 text-sm text-destructive">{error}</p>}
            {matches.length === 0 ? (
              <p className="text-sm text-muted-foreground">No other active listing fits the criteria. Widen the budget or area on the Overview tab.</p>
            ) : (
              <ul className="divide-y divide-border">
                {matches.map((m) => (
                  <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                    <span className="min-w-0">
                      <Link href={`/admin/listings/${m.id}`} className="block truncate font-medium text-primary hover:underline">{m.title}</Link>
                      <span className="text-xs text-muted-foreground">{m.subCity} · {m.bedrooms ? `${m.bedrooms}BR · ` : ''}{formatEtb(m.price)}</span>
                    </span>
                    {can.shortlist && (
                      <Button size="sm" variant="outline" disabled={busy === m.id} onClick={() => suggest(m.id)}>
                        {busy === m.id ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Plus className="h-3.5 w-3.5" />} Suggest
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      )}
    </div>
  );
}
