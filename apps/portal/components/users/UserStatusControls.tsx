'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { setUserStatusAction } from '@Gezalink/api/modules/identity/actions';

import { PasswordReentryDialog } from '@/components/security/PasswordReentryDialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { REASON_MAX, usersErrorText } from '@/lib/users-console';

type Mode = 'suspend' | 'remove' | null;

/**
 * Suspend, reinstate and (Admin only) remove access. `can` is what the matrix allows this caller on this person; the door asks again.
 * A suspension and a removal need a reason, which the person is shown for a suspension. Removing access also asks for the password.
 */
export function UserStatusControls({
  id,
  name,
  activeListings,
  can,
  canRemove,
}: {
  id: string;
  name: string;
  activeListings: number;
  can: { suspend: boolean; reinstate: boolean };
  canRemove: boolean;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>(null);
  const [reason, setReason] = useState('');
  const [reauth, setReauth] = useState(false);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);
  const [pending, startTransition] = useTransition();

  const close = () => {
    setMode(null);
    setReason('');
  };

  const apply = (status: 'active' | 'suspended' | 'deleted', why: string | null) =>
    startTransition(async () => {
      const res = await setUserStatusAction({ id, status, reason: why });
      if (res.error) {
        setMessage({ tone: 'error', text: usersErrorText(res.error) });
        return;
      }
      close();
      setMessage({
        tone: res.data.propagated ? 'ok' : 'error',
        text: res.data.propagated
          ? status === 'active'
            ? `${name} is active again and has been told.`
            : status === 'suspended'
              ? `${name} is suspended and has been told.`
              : `${name} no longer has access.`
          : 'Saved, but the sign-in gates could not be updated. The change reaches the console within five minutes.',
      });
      router.refresh();
    });

  if (!can.suspend && !can.reinstate && !canRemove) return null;
  const trimmed = reason.trim();

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        {can.suspend ? (
          <Button variant="outline" onClick={() => setMode('suspend')} disabled={pending}>
            Suspend
          </Button>
        ) : null}
        {can.reinstate ? (
          <Button onClick={() => apply('active', null)} disabled={pending}>
            {pending ? 'Reinstating…' : 'Reinstate'}
          </Button>
        ) : null}
        {canRemove ? (
          <Button variant="destructive" onClick={() => setMode('remove')} disabled={pending}>
            Remove access
          </Button>
        ) : null}
      </div>
      <div role="status" aria-live="polite">
        {message ? <p className={message.tone === 'ok' ? 'text-sm text-emerald-600' : 'text-sm text-red-500'}>{message.text}</p> : null}
      </div>

      <Dialog open={mode !== null} onOpenChange={(open) => (open ? undefined : close())}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{mode === 'remove' ? `Remove access for ${name}` : `Suspend ${name}`}</DialogTitle>
            <DialogDescription>
              {mode === 'remove'
                ? 'This cannot be undone. The person is signed out everywhere and every action is refused. They are not sent a notice.'
                : 'They can still sign in and read their data, but every write is refused until you reinstate them. They are sent a notice with your reason.'}
            </DialogDescription>
          </DialogHeader>
          {mode === 'suspend' && activeListings > 0 ? (
            <p className="rounded-md bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
              {activeListings} live {activeListings === 1 ? 'listing stays' : 'listings stay'} up. Remove a listing from its own moderation page if it breaks the rules.
            </p>
          ) : null}
          <label className="space-y-1 text-sm font-medium" htmlFor="user-status-reason">
            Reason
            <Textarea
              id="user-status-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value.slice(0, REASON_MAX))}
              rows={4}
              placeholder={mode === 'remove' ? 'Why access is being removed (kept in the audit log).' : 'What the person did, in a sentence they can act on.'}
              aria-describedby="user-status-reason-count"
            />
            <span id="user-status-reason-count" className="block text-xs font-normal text-muted-foreground">
              {reason.length} / {REASON_MAX}
            </span>
          </label>
          <DialogFooter>
            <Button variant="outline" onClick={close} disabled={pending}>
              Cancel
            </Button>
            {mode === 'remove' ? (
              <Button variant="destructive" disabled={!trimmed || pending} onClick={() => setReauth(true)}>
                Continue
              </Button>
            ) : (
              <Button disabled={!trimmed || pending} onClick={() => apply('suspended', trimmed)}>
                {pending ? 'Suspending…' : 'Suspend'}
              </Button>
            )}
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <PasswordReentryDialog
        open={reauth}
        onOpenChange={setReauth}
        title="Confirm removing access"
        description="Re-enter your password to remove this person’s access."
        confirmLabel="Remove access"
        onConfirmed={async () => {
          const res = await setUserStatusAction({ id, status: 'deleted', reason: trimmed });
          if (res.error) throw new Error(usersErrorText(res.error));
          close();
          router.refresh();
        }}
      />
    </div>
  );
}
