'use client';

import { useState } from 'react';
import { Lock } from 'lucide-react';

import { reauthenticate } from '@Gezalink/api';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';

/**
 * Password re-entry step-up (pr.web-portal §6.7). Gate financially sensitive
 * actions (Verify Payment, Confirm Paid, Reversal Approve) behind this dialog:
 * it re-verifies the user's password, opening a short server-side "sudo" window,
 * then invokes `onConfirmed` (which should call the guarded server action —
 * that action independently re-checks via requireRecentReauth()).
 *
 * Usage:
 *   const [open, setOpen] = useState(false);
 *   <Button onClick={() => setOpen(true)}>Verify Payment</Button>
 *   <PasswordReentryDialog
 *     open={open} onOpenChange={setOpen}
 *     title="Verify payment"
 *     description="Re-enter your password to confirm this financial action."
 *     onConfirmed={async () => { await verifyPaymentAction(dealId); }}
 *   />
 */
export function PasswordReentryDialog({
  open,
  onOpenChange,
  title = 'Confirm your identity',
  description = 'Re-enter your password to confirm this action.',
  confirmLabel = 'Confirm',
  onConfirmed,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title?: string;
  description?: string;
  confirmLabel?: string;
  /** Runs after a successful re-auth. Throw to surface an error in the dialog. */
  onConfirmed: () => Promise<void> | void;
}) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const close = () => {
    setPassword('');
    setError(null);
    setBusy(false);
    onOpenChange(false);
  };

  const handleSubmit = async () => {
    if (!password) {
      setError('Password is required.');
      return;
    }
    setBusy(true);
    setError(null);
    const { error: reauthErr } = await reauthenticate(password);
    if (reauthErr) {
      setBusy(false);
      setError(reauthErr.message);
      return;
    }
    try {
      await onConfirmed();
      close();
    } catch (e) {
      setBusy(false);
      setError(e instanceof Error ? e.message : 'Something went wrong. Please try again.');
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? onOpenChange(true) : close())}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Lock className="h-4 w-4" strokeWidth={2} />
            {title}
          </DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        <div className="space-y-2">
          <Input
            type="password"
            autoFocus
            autoComplete="current-password"
            placeholder="Your password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !busy) void handleSubmit();
            }}
            aria-invalid={!!error}
          />
          {error ? <p className="text-sm text-red-500">{error}</p> : null}
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => void handleSubmit()} disabled={busy || !password}>
            {busy ? 'Confirming…' : confirmLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
