'use client';

import { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { RequirementCloseReason } from '@Gezalink/database';
import type { RequirementDetail } from '@Gezalink/api/domain/requirements';
import type { AdvisorHistoryEntry } from '@Gezalink/api/domain/assignment';
import { cancelRequirement, mergeRequirements, pauseRequirement, resumeRequirement } from '@Gezalink/api/actions/requirements';
import { getRequirementAdvisorHistory } from '@Gezalink/api/actions/advisor';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { describeError, REQUIREMENT_STATUS_LABEL, summarizeRequirement } from '@/components/intake/intake-meta';
import { CLOSE_REASON_LABEL } from '@/components/customers/customer-meta';
import { Loader2, MessageCircle, Pause, Phone, Play, XCircle } from 'lucide-react';
import { AdvisorReassignPanel } from './AdvisorReassignPanel';
import { ADVISOR_CHANGE_LABEL, STAFF_CLOSE_REASONS } from './requirement-meta';

export interface SiblingRequirement {
  id: string;
  label: string;
  status: string;
}

const STATUS_VARIANT: Record<string, 'default' | 'secondary' | 'outline' | 'destructive'> = {
  new: 'outline', qualifying: 'outline', active: 'default', paused: 'secondary',
  fulfilled: 'secondary', cancelled: 'destructive', expired: 'secondary',
};

function CancelDialog({ requirementId, open, onOpenChange }: { requirementId: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const [reason, setReason] = useState<string>('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const submit = () => {
    setError(null);
    start(async () => {
      const res = await cancelRequirement(requirementId, reason as RequirementCloseReason, note.trim() || null);
      if (res.error) { setError(describeError(res.error)); return; }
      onOpenChange(false);
      router.refresh();
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border-border bg-background text-foreground">
        <DialogHeader>
          <DialogTitle>Cancel this requirement</DialogTitle>
          <DialogDescription>Open follow-ups, drafts and showings on it are closed too. The record stays, read-only.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 py-1">
          <select value={reason} onChange={(e) => setReason(e.target.value)} className="h-9 w-full rounded-md border border-border bg-card px-2 text-sm text-foreground">
            <option value="">Why is it closing?</option>
            {STAFF_CLOSE_REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
          </select>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} className="bg-card border-border"
            placeholder={reason === 'other' ? 'Say why (required)' : 'A note for the record (optional)'} />
          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={pending}>Keep it open</Button>
          <Button variant="destructive" onClick={submit} disabled={pending || !reason || (reason === 'other' && !note.trim())}>
            {pending && <Loader2 className="h-4 w-4 animate-spin" />} Cancel requirement
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function MergeDialog({
  requirementId, siblings, open, onOpenChange,
}: { requirementId: string; siblings: SiblingRequirement[]; open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const [targetId, setTargetId] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const submit = () => {
    setError(null);
    start(async () => {
      const res = await mergeRequirements(requirementId, targetId, note.trim() || null);
      if (res.error) { setError(describeError(res.error)); return; }
      onOpenChange(false);
      router.push(`/admin/requirements/${targetId}`);
      router.refresh();
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border-border bg-background text-foreground">
        <DialogHeader>
          <DialogTitle>Merge into another requirement</DialogTitle>
          <DialogDescription>
            Same customer, same need. The shortlist, showings, offers and history move to the one you pick, and this one closes as merged.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3 py-1">
          {siblings.length === 0 ? (
            <p className="text-sm text-muted-foreground">This customer has no other live requirement to merge into.</p>
          ) : (
            <select value={targetId} onChange={(e) => setTargetId(e.target.value)} className="h-9 w-full rounded-md border border-border bg-card px-2 text-sm text-foreground">
              <option value="">Merge into…</option>
              {siblings.map((s) => <option key={s.id} value={s.id}>{s.label} ({REQUIREMENT_STATUS_LABEL[s.status] ?? s.status})</option>)}
            </select>
          )}
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} className="bg-card border-border" placeholder="Why are these the same need? (optional)" />
          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={pending}>Cancel</Button>
          <Button onClick={submit} disabled={pending || !targetId}>{pending && <Loader2 className="h-4 w-4 animate-spin" />} Merge</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function HistoryDialog({ requirementId, open, onOpenChange }: { requirementId: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  const [rows, setRows] = useState<AdvisorHistoryEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [, start] = useTransition();

  const onChange = (o: boolean) => {
    onOpenChange(o);
    if (o && rows === null) {
      start(async () => {
        const res = await getRequirementAdvisorHistory(requirementId);
        if (res.error || !res.data) { setError(describeError(res.error)); return; }
        setRows(res.data);
      });
    }
  };

  return (
    <Dialog open={open} onOpenChange={onChange}>
      <DialogContent className="border-border bg-background text-foreground">
        <DialogHeader><DialogTitle>Advisor history</DialogTitle></DialogHeader>
        {error && <p className="text-sm text-destructive">{error}</p>}
        {rows === null && !error && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>}
        {rows && rows.length === 0 && <p className="text-sm text-muted-foreground">Nobody has been assigned yet.</p>}
        <ul className="max-h-80 space-y-3 overflow-y-auto">
          {rows?.map((r) => (
            <li key={r.id} className="text-sm">
              <p className="font-medium text-foreground">
                {r.from?.fullName ?? '—'} → {r.to?.fullName ?? '—'}
                <span className="ml-2 text-xs font-normal text-muted-foreground">{ADVISOR_CHANGE_LABEL[r.reason] ?? r.reason}</span>
              </p>
              <p className="text-xs text-muted-foreground">
                {new Date(r.at).toLocaleString()} · {r.actor?.fullName ?? 'automatic'}
              </p>
              {r.note && <p className="mt-0.5 text-muted-foreground">{r.note}</p>}
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}

/**
 * The workspace header (stage-3.md Phase 3.4): who the customer is, what they
 * want, where the requirement stands and who owns it, with the transition
 * buttons the matrix allows *this* viewer on *this* row (`detail.can`).
 *
 * Buttons come from `can`, never from the role: an advisor sees Pause on their
 * own active brief and nothing on someone else's; intake sees Cancel while the
 * brief is still theirs and nothing once it is active.
 */
export function WorkspaceHeader({
  detail, siblings,
}: { detail: RequirementDetail; siblings: SiblingRequirement[] }) {
  const router = useRouter();
  const [cancelOpen, setCancelOpen] = useState(false);
  const [mergeOpen, setMergeOpen] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const run = (fn: () => ReturnType<typeof pauseRequirement>) =>
    start(async () => {
      setError(null);
      const res = await fn();
      if (res.error) { setError(describeError(res.error)); return; }
      router.refresh();
    });

  const closed = detail.closed;
  const { can } = detail;

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-2xl font-bold tracking-tight text-foreground">{detail.customer.fullName ?? 'Unnamed customer'}</h1>
            <Badge variant={STATUS_VARIANT[detail.status] ?? 'outline'}>{REQUIREMENT_STATUS_LABEL[detail.status] ?? detail.status}</Badge>
            {detail.awaitingAdvisor && <Badge variant="destructive">No advisor yet</Badge>}
          </div>
          <p className="mt-1 text-sm text-foreground">{summarizeRequirement(detail.criteria)}</p>
          <p className="mt-1 text-xs text-muted-foreground">
            <Link href={`/admin/customers/${detail.customer.id}`} className="text-primary hover:underline">Customer 360</Link>
            {' · '}{detail.city.name}
            {' · '}
            {detail.currentAdvisor ? `Advisor: ${detail.currentAdvisor.fullName ?? 'Advisor'}` : 'No advisor'}
            {can.reassign && (
              <>{' · '}<AdvisorReassignPanel requirementId={detail.id} currentAdvisorId={detail.currentAdvisor?.id ?? null} currentAdvisorName={detail.currentAdvisor?.fullName ?? null} /></>
            )}
            {' · '}
            <button type="button" className="text-primary hover:underline" onClick={() => setHistoryOpen(true)}>History</button>
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {can.pause && <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => pauseRequirement(detail.id))}><Pause className="h-3.5 w-3.5" /> Pause</Button>}
          {can.resume && <Button size="sm" variant="outline" disabled={pending} onClick={() => run(() => resumeRequirement(detail.id))}><Play className="h-3.5 w-3.5" /> Resume</Button>}
          {can.merge && !closed && <Button size="sm" variant="outline" onClick={() => setMergeOpen(true)}>Merge into…</Button>}
          {can.cancel && !closed && <Button size="sm" variant="outline" className="text-destructive" onClick={() => setCancelOpen(true)}><XCircle className="h-3.5 w-3.5" /> Cancel</Button>}
        </div>
      </div>

      {detail.customer.contacts.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {detail.customer.contacts.map((c, i) => (
            <li key={`${c.kind}:${i}`} className="flex items-center gap-1.5 rounded-full border border-border bg-muted/30 px-3 py-1 text-sm">
              {c.kind === 'phone' && !c.masked ? (
                <a href={`tel:${c.value}`} className="flex items-center gap-1.5 font-medium text-primary hover:underline"><Phone className="h-3.5 w-3.5" /> {c.value}</a>
              ) : (
                <span className="font-medium">{c.value}</span>
              )}
              {c.isWhatsapp && <MessageCircle className="h-3.5 w-3.5 text-emerald-600" aria-label="WhatsApp" />}
              {c.isPrimary && <span className="text-[10px] uppercase text-muted-foreground">primary</span>}
            </li>
          ))}
        </ul>
      )}

      {closed && (
        <div className="rounded-lg border border-border bg-muted/40 p-3 text-sm text-muted-foreground">
          Closed {new Date(closed.at).toLocaleDateString()}
          {closed.reason ? ` — ${CLOSE_REASON_LABEL[closed.reason] ?? closed.reason}` : ''}.
          {closed.note ? ` ${closed.note}` : ''} This requirement is read-only.
        </div>
      )}
      {error && <p className="text-sm text-destructive">{error}</p>}

      <CancelDialog requirementId={detail.id} open={cancelOpen} onOpenChange={setCancelOpen} />
      <MergeDialog requirementId={detail.id} siblings={siblings} open={mergeOpen} onOpenChange={setMergeOpen} />
      <HistoryDialog requirementId={detail.id} open={historyOpen} onOpenChange={setHistoryOpen} />
    </div>
  );
}
