'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { getCandidateAdvisorsForLead, reassignLeadAdvisor, type CandidateAdvisor } from '@Gezalink/api';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter } from '@/components/ui/dialog';
import { Loader2 } from 'lucide-react';

/**
 * Advisor assignment override (Phase 3 — docs/callcenter/
 * sep_25_implementationplan.md §2.8, §5 Phase 3 scope item 4).
 *
 * The resolver (resolve_offer_advisor) stays the default at qualification —
 * this is the explicit exception, gated by a mandatory reason so it can't
 * silently defeat the resolver's load-balancing the way a free "assign
 * advisor" picker would.
 */
export function AdvisorReassignPanel({ leadId, currentAdvisorName }: { leadId: string; currentAdvisorName: string | null }) {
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
      getCandidateAdvisorsForLead(leadId).then((res) => {
        setLoading(false);
        if (res.error) { setError(res.error.message); return; }
        setAdvisors(res.data ?? []);
      });
    }
  };

  const submit = () => {
    if (!advisorId) { setError('Choose an advisor.'); return; }
    if (!reason.trim()) { setError('Say why this case is moving.'); return; }
    setError(null);
    startTransition(async () => {
      const res = await reassignLeadAdvisor({ leadId, advisorId, reason: reason.trim() });
      if (res.error) { setError(res.error.message); return; }
      setOpen(false);
      setReason('');
      setAdvisorId('');
      router.refresh();
    });
  };

  return (
    <>
      <button type="button" onClick={openDialog} className="text-xs font-medium text-primary hover:underline">
        Reassign
      </button>

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="bg-background border-border text-foreground">
          <DialogHeader>
            <DialogTitle>Reassign the case owner</DialogTitle>
            <DialogDescription>
              {currentAdvisorName ? `Currently owned by ${currentAdvisorName}. ` : ''}
              Overrides the automatic assignment — a reason is required and is recorded on the case.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-muted-foreground">Advisor</label>
              {loading ? (
                <p className="flex items-center gap-2 text-sm text-muted-foreground">
                  <Loader2 className="h-4 w-4 animate-spin" /> Loading advisors…
                </p>
              ) : (
                <select
                  value={advisorId}
                  onChange={(e) => setAdvisorId(e.target.value)}
                  className="h-9 w-full rounded-md border border-border bg-card px-2 text-sm text-foreground"
                >
                  <option value="">Choose…</option>
                  {advisors?.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.full_name} · {a.sub_city_name}{a.is_same_sub_city ? ' (same sub-city)' : ''}
                    </option>
                  ))}
                </select>
              )}
              {advisors?.length === 0 && !loading && (
                <p className="text-xs text-muted-foreground">No active advisors serve this listing&rsquo;s city.</p>
              )}
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-muted-foreground">Reason <span className="text-destructive">*</span></label>
              <Textarea
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                rows={3}
                placeholder="Why is this case moving to a different advisor?"
                className="bg-card border-border"
              />
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={pending}>Cancel</Button>
            <Button onClick={submit} disabled={pending || loading}>
              {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : null} Reassign
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
