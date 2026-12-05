'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import type { StaffRow } from '@Gezalink/api/modules/identity';
import { assignStaffRoleAction, inviteStaffAction } from '@Gezalink/api/modules/identity/actions';

import { Pill, inputClass } from '@/components/finance/finance-bits';
import { PasswordReentryDialog } from '@/components/security/PasswordReentryDialog';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { RoleBadge } from '@/components/users/user-meta';
import { when } from '@/lib/finance';
import { STAFF_ROLE_OPTIONS, inviteState, usersErrorText } from '@/lib/users-console';

type StaffRoleValue = (typeof STAFF_ROLE_OPTIONS)[number]['value'];
type Pending =
  | { kind: 'invite'; full_name: string; email: string; phone: string; role: StaffRoleValue }
  | { kind: 'role'; row: StaffRow; role: StaffRoleValue | 'user' };

const EMPTY_INVITE = { full_name: '', email: '', phone: '', role: 'moderator' as StaffRoleValue };

export function StaffConsole({ staff, selfId }: { staff: StaffRow[]; selfId: string }) {
  const router = useRouter();
  const [inviting, setInviting] = useState(false);
  const [draft, setDraft] = useState(EMPTY_INVITE);
  const [pending, setPending] = useState<Pending | null>(null);
  const [message, setMessage] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null);

  const closeInvite = () => {
    setInviting(false);
    setDraft(EMPTY_INVITE);
  };

  const run = async () => {
    if (!pending) return;
    if (pending.kind === 'invite') {
      const res = await inviteStaffAction({ full_name: pending.full_name, email: pending.email, phone: pending.phone || null, role: pending.role });
      if (res.error) throw new Error(usersErrorText(res.error));
      closeInvite();
      setMessage({
        tone: res.data.email_sent ? 'ok' : 'error',
        text: res.data.email_sent
          ? `Invitation sent to ${pending.email}. They set a password, then sign in with the emailed code.`
          : `The account for ${pending.email} exists, but the email did not go. Ask them to use “Forgot password” on the sign-in page.`,
      });
    } else {
      const res = await assignStaffRoleAction({ id: pending.row.id, role: pending.role });
      if (res.error) throw new Error(usersErrorText(res.error));
      const who = pending.row.full_name || pending.row.email || 'This person';
      setMessage({
        tone: res.data.propagated ? 'ok' : 'error',
        text: !res.data.propagated
          ? `${who}: saved, but the sign-in gates could not be updated. The console closes for them within five minutes.`
          : pending.role === 'user'
            ? `${who} no longer has staff access. The console is closed for them now.`
            : `${who} is now ${pending.role}.`,
      });
    }
    router.refresh();
  };

  const canSubmit = draft.full_name.trim().length >= 2 && /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(draft.email.trim());
  const activeAdmins = staff.filter((s) => s.role === 'admin' && s.status === 'active').length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">
          {staff.length} {staff.length === 1 ? 'person' : 'people'} with console access. Every staff sign-in needs the emailed code.
        </p>
        <Button onClick={() => setInviting(true)}>Invite staff</Button>
      </div>

      <div role="status" aria-live="polite">
        {message ? <p className={message.tone === 'ok' ? 'text-sm text-emerald-600' : 'text-sm text-red-500'}>{message.text}</p> : null}
      </div>

      <div className="overflow-x-auto rounded-xl border border-border">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Person</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>State</TableHead>
              <TableHead>Last sign-in</TableHead>
              <TableHead className="text-right">Access</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {staff.map((s) => {
              const self = s.id === selfId;
              const state = inviteState(s);
              const lastAdmin = s.role === 'admin' && s.status === 'active' && activeAdmins <= 1;
              return (
                <TableRow key={s.id}>
                  <TableCell>
                    <span className="block font-medium text-foreground">
                      {s.full_name || 'No name'} {self ? <span className="text-xs font-normal text-muted-foreground">(you)</span> : null}
                    </span>
                    <span className="block text-xs text-muted-foreground">{s.email ?? s.phone_number ?? 'No contact'}</span>
                  </TableCell>
                  <TableCell>
                    <RoleBadge role={s.role} />
                  </TableCell>
                  <TableCell>
                    <Pill tone={state === 'active' ? 'success' : state === 'pending' ? 'info' : 'warning'}>
                      {state === 'active' ? 'Active' : state === 'pending' ? 'Invited' : s.status === 'suspended' ? 'Suspended' : 'Removed'}
                    </Pill>
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-sm text-muted-foreground">{s.last_sign_in_at ? when(s.last_sign_in_at) : 'Never'}</TableCell>
                  <TableCell className="text-right">
                    {self ? (
                      <span className="text-xs text-muted-foreground">You cannot change your own access</span>
                    ) : (
                      <div className="flex items-center justify-end gap-2">
                        <label className="sr-only" htmlFor={`role-${s.id}`}>
                          Role of {s.full_name}
                        </label>
                        <select
                          id={`role-${s.id}`}
                          className={`${inputClass} !w-32`}
                          value={s.role}
                          disabled={s.status !== 'active' || lastAdmin}
                          onChange={(e) => setPending({ kind: 'role', row: s, role: e.target.value as StaffRoleValue })}
                        >
                          {STAFF_ROLE_OPTIONS.map((o) => (
                            <option key={o.value} value={o.value}>
                              {o.label}
                            </option>
                          ))}
                        </select>
                        <Button variant="outline" size="sm" disabled={lastAdmin} onClick={() => setPending({ kind: 'role', row: s, role: 'user' })}>
                          Revoke
                        </Button>
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>

      <Dialog open={inviting} onOpenChange={(open) => (open ? setInviting(true) : closeInvite())}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Invite staff</DialogTitle>
            <DialogDescription>They get an email to set a password. Staff cannot list, chat or buy, so use a work address that is not a member account.</DialogDescription>
          </DialogHeader>
          <form
            className="space-y-3"
            onSubmit={(e) => {
              e.preventDefault();
              if (canSubmit) setPending({ kind: 'invite', ...draft });
            }}
          >
            <label className="block space-y-1 text-sm font-medium">
              Full name
              <input className={inputClass} value={draft.full_name} onChange={(e) => setDraft({ ...draft, full_name: e.target.value })} maxLength={120} autoComplete="off" />
            </label>
            <label className="block space-y-1 text-sm font-medium">
              Email
              <input className={inputClass} type="email" value={draft.email} onChange={(e) => setDraft({ ...draft, email: e.target.value })} maxLength={254} autoComplete="off" />
            </label>
            <label className="block space-y-1 text-sm font-medium">
              Phone <span className="font-normal text-muted-foreground">(optional)</span>
              <input className={inputClass} value={draft.phone} onChange={(e) => setDraft({ ...draft, phone: e.target.value })} placeholder="09…" autoComplete="off" />
            </label>
            <fieldset className="space-y-2">
              <legend className="text-sm font-medium">Role</legend>
              {STAFF_ROLE_OPTIONS.map((o) => (
                <label key={o.value} className="flex cursor-pointer items-start gap-2 rounded-md border border-border p-2 text-sm has-[:checked]:border-primary">
                  <input type="radio" name="invite-role" className="mt-1" checked={draft.role === o.value} onChange={() => setDraft({ ...draft, role: o.value })} />
                  <span>
                    <span className="block font-medium">{o.label}</span>
                    <span className="block text-xs text-muted-foreground">{o.help}</span>
                  </span>
                </label>
              ))}
            </fieldset>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={closeInvite}>
                Cancel
              </Button>
              <Button type="submit" disabled={!canSubmit}>
                Continue
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <PasswordReentryDialog
        open={pending !== null}
        onOpenChange={(open) => (open ? undefined : setPending(null))}
        title={pending?.kind === 'invite' ? 'Confirm the invitation' : pending?.role === 'user' ? 'Confirm revoking staff access' : 'Confirm the role change'}
        description={
          pending?.kind === 'invite'
            ? `Re-enter your password to invite ${pending.email} as ${pending.role}.`
            : pending?.role === 'user'
              ? `Re-enter your password to remove ${pending.row.full_name || 'this person'}'s staff access. The console closes for them at once.`
              : pending
                ? `Re-enter your password to make ${pending.row.full_name || 'this person'} ${pending.role}.`
                : ''
        }
        confirmLabel={pending?.kind === 'role' && pending.role === 'user' ? 'Revoke access' : 'Confirm'}
        onConfirmed={run}
      />
    </div>
  );
}
