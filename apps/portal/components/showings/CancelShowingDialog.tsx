'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { cancelShowing } from '@Gezalink/api/actions/showings';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { describeError } from '@/components/intake/intake-meta';
import { Loader2 } from 'lucide-react';

const CANCEL_REASONS = [
  { value: 'customer_cancelled', label: 'The customer cancelled' },
  { value: 'owner_cancelled', label: 'The owner / lister cancelled' },
  { value: 'executor_unavailable', label: 'The executor can no longer attend' },
] as const;

export function CancelShowingDialog({ showingId, open, onOpenChange }: { showingId: string; open: boolean; onOpenChange: (o: boolean) => void }) {
  const router = useRouter();
  const [reason, setReason] = useState<string>('customer_cancelled');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const submit = () => {
    setError(null);
    start(async () => {
      const res = await cancelShowing(showingId, reason as never, note.trim() || null);
      if (res.error) { setError(describeError(res.error)); return; }
      onOpenChange(false);
      router.refresh();
    });
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="border-border bg-background text-foreground">
        <DialogHeader>
          <DialogTitle>Cancel this showing</DialogTitle>
          <DialogDescription>The slot is freed and the customer and executor are told.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3 py-1">
          <select value={reason} onChange={(e) => setReason(e.target.value)} className="h-9 w-full rounded-md border border-border bg-card px-2 text-sm text-foreground">
            {CANCEL_REASONS.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
          </select>
          <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={2} className="bg-card border-border" placeholder="A note (optional)" />
          {error && <p className="text-sm text-destructive">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)} disabled={pending}>Keep it</Button>
          <Button variant="destructive" onClick={submit} disabled={pending}>{pending && <Loader2 className="h-4 w-4 animate-spin" />} Cancel showing</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
