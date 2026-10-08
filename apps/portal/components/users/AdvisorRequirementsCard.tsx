'use client';

import { useEffect, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  bulkReassignRequirements,
  getAdvisorLiveRequirements,
  getScopeAdvisors,
} from '@Gezalink/api/actions/oversight';
import type { AdvisorLiveRequirement, BulkReassignResult, ScopeAdvisor } from '@Gezalink/api/domain/oversight';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { REQUIREMENT_STATUS_LABEL, describeError } from '@/components/intake/intake-meta';
import { describeOutcome } from '@/components/requirements/oversight-meta';
import { Loader2, UserCog } from 'lucide-react';

/**
 *
 * Reassign all hands every listed brief to one chosen advisor, through the same
 * per-row `reassignRequirement` a single reassignment uses (so the mandatory note,
 * the optimistic guard and the history row all apply); partial failures are listed
 * and stay on the page for a retry. Offered only to the roles that hold
 * `requirement.reassign` — the server decides again, and a revocation already
 * re-homes work automatically, so this is for a *blocked* or simply overloaded
 * advisor.
 */
export function AdvisorRequirementsCard({ advisorId }: { advisorId: string }) {
  const router = useRouter();
  const [rows, setRows] = useState<AdvisorLiveRequirement[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [advisors, setAdvisors] = useState<ScopeAdvisor[] | null>(null);
  const [target, setTarget] = useState('');
  const [note, setNote] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const [result, setResult] = useState<BulkReassignResult | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    let live = true;
    void getAdvisorLiveRequirements(advisorId).then((res) => {
      if (!live) return;
      if (res.error) setError(describeError(res.error));
      else setRows(res.data);
    });
    return () => { live = false; };
  }, [advisorId]);

  const openDialog = () => {
    setOpen(true);
    setFormError(null);
    setResult(null);
    if (advisors === null) {
      void getScopeAdvisors().then((res) => {
        if (res.error) setFormError(describeError(res.error));
        else setAdvisors(res.data);
      });
    }
  };

  const submit = () => {
    if (!target) { setFormError('Choose the advisor to hand them to.'); return; }
    if (!note.trim()) { setFormError('Say why these requirements are moving.'); return; }
    setFormError(null);
    startTransition(async () => {
      // The list is what this advisor owns now; no per-row `expectedAdvisorId` is needed
      // because every row was read as belonging to `advisorId`.
      const res = await bulkReassignRequirements(
        (rows ?? []).map((r) => ({ requirementId: r.id, expectedAdvisorId: advisorId })),
        target,
        note.trim(),
      );
      if (res.error) { setFormError(describeError(res.error)); return; }
      setResult(res.data);
      const failed = new Set(res.data.outcomes.filter((o) => !o.ok).map((o) => o.requirementId));
      setRows((cur) => (cur ?? []).filter((r) => failed.has(r.id)));
      if (res.data.failed === 0) { setOpen(false); setNote(''); setTarget(''); }
      router.refresh();
    });
  };

  const eligible = (advisors ?? []).filter((a) => a.eligible && a.id !== advisorId);
  const nameOf = (id: string) => rows?.find((r) => r.id === id)?.customerName ?? id;

  return (
    <Card className="shadow-none">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center justify-between text-sm font-medium text-muted-foreground">
          Live requirements
          {rows && <Badge variant="secondary">{rows.length}</Badge>}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {error ? (
          <p className="text-xs text-destructive">{error}</p>
        ) : rows === null ? (
          <p className="flex items-center gap-2 text-xs text-muted-foreground"><Loader2 className="h-3 w-3 animate-spin" /> Loading…</p>
        ) : rows.length === 0 ? (
          <p className="text-xs text-muted-foreground">No live requirements.</p>
        ) : (
          <>
            <ul className="space-y-1.5">
              {rows.slice(0, 8).map((r) => (
                <li key={r.id}>
                  <Link href={`/admin/requirements/${r.id}`} className="flex items-center justify-between rounded-md border border-border px-2.5 py-1.5 text-xs hover:bg-muted/40">
                    <span className="truncate text-foreground">{r.customerName ?? 'Unnamed customer'}</span>
                    <span className="ml-2 shrink-0 text-muted-foreground">{REQUIREMENT_STATUS_LABEL[r.status] ?? r.status}</span>
                  </Link>
                </li>
              ))}
            </ul>
            {rows.length > 8 && <p className="text-[11px] text-muted-foreground">and {rows.length - 8} more</p>}
            <Button variant="outline" size="sm" className="w-full text-xs" onClick={openDialog}>
              <UserCog className="mr-1.5 h-3.5 w-3.5" /> Reassign all
            </Button>
            <p className="text-[11px] leading-relaxed text-muted-foreground">
              Hands every live requirement to one advisor, each with its own history entry. Revoking an advisor
              already re-homes them automatically.
            </p>
          </>
        )}
        {result && result.failed > 0 && !open && (
          <p className="text-[11px] text-amber-600 dark:text-amber-400">Moved {result.moved}; {result.failed} did not move.</p>
        )}
      </CardContent>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="bg-background border-border text-foreground">
          <DialogHeader>
            <DialogTitle>Reassign {rows?.length ?? 0} requirement{rows?.length === 1 ? '' : 's'}</DialogTitle>
            <DialogDescription>The reason is recorded in every requirement&rsquo;s history.</DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-muted-foreground">New advisor</label>
              <select value={target} onChange={(e) => setTarget(e.target.value)}
                className="h-9 w-full rounded-md border border-border bg-card px-2 text-sm text-foreground">
                <option value="">Choose…</option>
                {eligible.map((a) => (
                  <option key={a.id} value={a.id}>{a.fullName ?? 'Advisor'} · {a.subCityName} · {a.liveRequirements} live</option>
                ))}
              </select>
              {advisors !== null && eligible.length === 0 && <p className="text-xs text-muted-foreground">No other active advisor is in your scope.</p>}
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-muted-foreground">Reason <span className="text-destructive">*</span></label>
              <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} className="bg-card border-border"
                placeholder="Why is this advisor's work moving?" />
            </div>
            {formError && <p className="text-sm text-destructive">{formError}</p>}
            {result && result.failed > 0 && (
              <div className="space-y-1 rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-400">
                <p className="font-medium">Moved {result.moved}, {result.failed} did not move:</p>
                <ul className="list-disc pl-4">
                  {result.outcomes.filter((o) => !o.ok).map((o) => (
                    <li key={o.requirementId}>{nameOf(o.requirementId)} — {describeOutcome(o.code)}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={pending}>Close</Button>
            <Button onClick={submit} disabled={pending || !advisors}>
              {pending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
              {result && result.failed > 0 ? 'Retry the rest' : 'Reassign all'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </Card>
  );
}
