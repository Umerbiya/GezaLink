'use client';

import React, { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { raiseDispute } from '@Gezalink/api';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ShieldAlert } from 'lucide-react';

const COPY: Record<'deal' | 'payout', { title: string; body: string }> = {
  deal: {
    title: 'Raise a dispute on this deal',
    body: 'Opens a dispute for a City Admin to review. Nothing is frozen.',
  },
  payout: {
    title: 'Raise a dispute on this payout',
    body: 'Puts the payout on hold: it cannot be approved, submitted or settled until the dispute is resolved.',
  },
};

/** City Admin / City Finance / Super Admin action on the deal and payout pages (P4.7). */
export function RaiseDisputeDialog({
  subjectType,
  subjectId,
  label = 'Raise dispute',
  open: controlledOpen,
  onOpenChange,
}: {
  subjectType: 'deal' | 'payout';
  subjectId: string;
  label?: string;
  /** Controlled mode (opened from a menu): no trigger button is rendered. */
  open?: boolean;
  onOpenChange?: (open: boolean) => void;
}) {
  const router = useRouter();
  const [innerOpen, setInnerOpen] = useState(false);
  const controlled = controlledOpen !== undefined;
  const open = controlled ? controlledOpen : innerOpen;
  const setOpen = (v: boolean) => (controlled ? onOpenChange?.(v) : setInnerOpen(v));
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const submit = () =>
    startTransition(async () => {
      setError(null);
      const res = await raiseDispute({ subjectType, subjectId, reason });
      if (res.error) {
        setError(res.error.message);
        return;
      }
      setOpen(false);
      setReason('');
      router.push(`/admin/disputes/${res.data!.id}`);
    });

  return (
    <>
      {!controlled && (
        <Button type="button" variant="outline" size="sm" className="border-amber-500/40 text-amber-400 hover:bg-amber-500/10" onClick={() => setOpen(true)}>
          <ShieldAlert className="h-3.5 w-3.5 mr-1.5" /> {label}
        </Button>
      )}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="bg-card border-border text-foreground">
          <DialogHeader>
            <DialogTitle>{COPY[subjectType].title}</DialogTitle>
            <DialogDescription className="text-muted-foreground">{COPY[subjectType].body}</DialogDescription>
          </DialogHeader>
          <textarea
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            placeholder="What is wrong? This is recorded on the dispute and in the audit trail."
            className="flex w-full rounded-md border px-3 py-2 text-sm bg-background border-border min-h-[100px] resize-none text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
          />
          {error && <p className="text-sm text-red-400">{error}</p>}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)}>Cancel</Button>
            <Button onClick={submit} disabled={pending || reason.trim().length < 5} className="bg-amber-600 hover:bg-amber-700 text-white">
              {pending ? 'Raising…' : 'Raise dispute'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
