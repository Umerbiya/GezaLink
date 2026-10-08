'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { getCandidateAdvisors, reassignRequirement } from '@Gezalink/api/actions/advisor';
import type { CandidateAdvisor } from '@Gezalink/api/domain/assignment';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { describeError } from '@/components/intake/intake-meta';
import { Loader2 } from 'lucide-react';

/**
 * Hand a requirement to a different advisor (stage-3.md Phase 3.4 header).
 *
 * The picker reads `getCandidateAdvisors`, which asks the **same** SQL function
 * the automatic resolver picks from — so "override with a reason" really is an
 * override of the same universe, never a list the resolver would not have
 * offered. The reason is mandatory and lands in `requirement_advisor_events`.
 *
 * `expectedCurrentAdvisorId` is sent so two people reassigning at once do not
 * silently overwrite each other: the second gets `assignment_conflict`.
 */
export function AdvisorReassignPanel({
  requirementId, currentAdvisorId, currentAdvisorName,
}: { requirementId: string; currentAdvisorId: string | null; currentAdvisorName: string | null }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [advisors, setAdvisors] = useState<CandidateAdvisor[] | null>(null);
  const [loading, setLoading] = useState(false);
  const [advisorId, setAdvisorId] = useState('');
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const openDialog = () => {
    setOpen(true);
    setError(null);
    if (advisors == null) {
      setLoading(true);
      getCandidateAdvisors(requirementId).then((res) => {
        setLoading(false);
        if (res.error) { setError(describeError(res.error)); return; }
        setAdvisors(res.data ?? []);
      });
    }
  };

  const submit = () => {
    if (!advisorId) { setError('Choose an advisor.'); return; }
    if (!reason.trim()) { setError('Say why this requirement is moving.'); return; }
    setError(null);
    startTransition(async () => {
      const res = await reassignRequirement(requirementId, advisorId, reason.trim(), currentAdvisorId);
      if (res.error) { setError(describeError(res.error)); return; }
      setOpen(false);
      setReason('');
      setAdvisorId('');
      setAdvisors(null);
      router.refresh();
    });
  };

  return (
    <>
      <button type="button" onClick={openDialog} className="text-xs font-medium text-primary hover:underline">Reassign</button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="bg-background border-border text-foreground">
          <DialogHeader>
            <DialogTitle>Reassign the advisor</DialogTitle>
            <DialogDescription>
              {currentAdvisorName ? `Currently with ${currentAdvisorName}. ` : ''}
              A reason is required and is recorded in the requirement&rsquo;s history.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-muted-foreground">Advisor</label>
              {loading ? (
                <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading advisors…</p>
              ) : (
                <select value={advisorId} onChange={(e) => setAdvisorId(e.target.value)}
                  className="h-9 w-full rounded-md border border-border bg-card px-2 text-sm text-foreground">
                  <option value="">Choose…</option>
                  {advisors?.filter((a) => !a.isCurrent).map((a) => (
                    <option key={a.id} value={a.id}>{a.fullName ?? 'Advisor'} · {a.tierLabel} · {a.load} live</option>
                  ))}
                </select>
              )}
              {advisors && advisors.filter((a) => !a.isCurrent).length === 0 && !loading && (
                <p className="text-xs text-muted-foreground">No other advisor can take this requirement right now.</p>
              )}
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-muted-foreground">Reason <span className="text-destructive">*</span></label>
              <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3}
                placeholder="Why is this moving to a different advisor?" className="bg-card border-border" />
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={pending}>Cancel</Button>
            <Button onClick={submit} disabled={pending || loading}>{pending ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Reassign</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
