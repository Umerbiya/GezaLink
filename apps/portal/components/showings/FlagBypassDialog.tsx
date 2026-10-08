'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { flagBypass } from '@Gezalink/api/actions/showings';
import { Loader2 } from 'lucide-react';

import { describeError } from '@/components/intake/intake-meta';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';

/**
 * Flag that the customer and owner dealt directly. Cancels the showing with the
 * `bypassed` reason when it can still be cancelled, and — above the anti-leakage
 * price threshold — opens the dispute and its ledger hold. A note is required.
 */
export function FlagBypassDialog({ showingId, open, onOpenChange }: { showingId: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const submit = () => {
    setError(null);
    start(async () => {
      const res = await flagBypass(showingId, note.trim());
      if (res.error) { setError(describeError(res.error)); return; }
      onOpenChange(false);
      setNote('');
      router.refresh();
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border-border bg-background text-foreground">
        <DialogHeader>
          <DialogTitle>Flag a suspected bypass</DialogTitle>
          <DialogDescription>
            Use this when you believe the customer and owner are dealing directly. A showing that has not ended is cancelled,
            and a high-value listing opens a dispute and freezes the commission.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3 py-1">
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} className="bg-card border-border" placeholder="What did you see or hear?" />
          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={pending}>Not now</Button>
          <Button variant="destructive" onClick={submit} disabled={pending || !note.trim()}>
            {pending && <Loader2 className="h-4 w-4 animate-spin" />} Flag bypass
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
