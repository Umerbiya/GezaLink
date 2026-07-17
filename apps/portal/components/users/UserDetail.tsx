'use client';

import React, { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import {
  updateUserRole,
  deactivateUser,
  reactivateUser,
  blockStaff,
  unblockStaff,
  revokeStaff,
  getBlockImpact,
  errorMessage,
  type PortalRole,
  type BlockImpact,
} from '@Gezalink/api';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { Textarea } from '@/components/ui/textarea';
import { PasswordReentryDialog } from '@/components/security/PasswordReentryDialog';
import { RoleBadge, UserAvatar, ROLE_LABELS, formatDate } from './user-meta';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from '@/components/ui/dialog';
import {
  ArrowLeft,
  ShieldCheck,
  ShieldAlert,
  ShieldX,
  UserCheck,
  UserX,
  Clock,
  MapPin,
  Phone,
  Mail,
  CalendarDays,
  Loader2,
  Copy,
  Check,
  ChevronRight,
} from 'lucide-react';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const AUDIT_ACTION_LABELS: Record<string, string> = {
  status_change: 'Status Change',
  payout_edit: 'Payout Edit',
  listing_edit: 'Listing Edit',
  showing_unlock: 'Showing Unlock',
  admin_override: 'Admin Override',
  waas_approval: 'WaaS Approval',
  bypass_flagged: 'Bypass Flagged',
  verification_approved: 'Verification Approved',
  verification_rejected: 'Verification Rejected',
  lead_generated: 'Lead Generated',
  lead_premium_unlocked: 'Lead Unlocked',
  listing_closeout_committed: 'Listing Closed',
  payout_requested: 'Payout Requested',
  payout_settled: 'Payout Settled',
};

function CopyButton({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        navigator.clipboard.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
      className="text-muted-foreground/60 hover:text-foreground transition-colors shrink-0"
      title="Copy to clipboard"
    >
      {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

interface UserDetailProps {
  profile: {
    id: string;
    full_name: string;
    phone_number: string;
    email?: string | null;
    role: string;
    is_owner: boolean;
    assignment_status?: string;
    identity_verification_status: string;
    identity_verified_at: Date | null;
    deleted_at: Date | null;
    created_at: Date;
    updated_at: Date;
    subcity_admin?: {
      is_active: boolean;
      assignment_status?: string;
      block_reason?: string | null;
      blocked_at?: Date | null;
      subcity_phone_number: string | null;
      assigned_sub_city: {
        id: string;
        name: string;
        city: { id: string; name: string };
      };
    } | null;
    city_admin?: {
      is_active: boolean;
      assignment_status?: string;
      block_reason?: string | null;
      blocked_at?: Date | null;
      assigned_city: { id: string; name: string };
    } | null;
  };
  auditLogs: Array<{
    id: string;
    action: string;
    entity_type: string;
    entity_id: string;
    actor_id: string | null;
    old_value: any;
    new_value: any;
    note: string | null;
    created_at: Date;
  }>;
  actorRole: PortalRole;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function UserDetail({ profile, auditLogs, actorRole }: UserDetailProps) {
  const router = useRouter();
  const [selectedRole, setSelectedRole] = useState<PortalRole>(profile.role as PortalRole);
  const [roleLoading, startRoleTransition] = useTransition();
  const [statusLoading, startStatusTransition] = useTransition();
  const [roleError, setRoleError] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [deactivateConfirmOpen, setDeactivateConfirmOpen] = useState(false);

  // Tenants/owners and staff live under different list pages — the back link
  // and breadcrumb should return to wherever this profile actually lives.
  const isEndUser = profile.role === 'tenant';
  const listHref = isEndUser ? '/dashboard/users/tenants' : '/dashboard/users/administrative';
  const listLabel = isEndUser ? 'Tenants & Owners' : 'Administrative Users';

  // Roles this actor may re-assign a user to via the Role Assignment card.
  // Mirrors CREATABLE_ROLES in packages/api/src/users.ts.
  const creatableRoles: PortalRole[] =
    actorRole === 'super_admin'
      ? ['super_admin', 'city_admin', 'subcity_admin']
      : actorRole === 'city_admin'
      ? ['subcity_admin', 'city_finance', 'call_center_agent']
      : ['subcity_admin'];

  const handleRoleUpdate = () => {
    if (selectedRole === profile.role) return;
    setRoleError(null);
    startRoleTransition(async () => {
      const res = await updateUserRole(profile.id, selectedRole);
      if (res.error) {
        setRoleError(errorMessage(res.error));
        setSelectedRole(profile.role as PortalRole);
      } else {
        router.refresh();
      }
    });
  };

  const handleStatusToggle = () => {
    setStatusError(null);
    startStatusTransition(async () => {
      const fn = profile.deleted_at ? reactivateUser : deactivateUser;
      const res = await fn(profile.id);
      if (res.error) {
        setStatusError(errorMessage(res.error));
      } else {
        setDeactivateConfirmOpen(false);
        router.refresh();
      }
    });
  };

  const isActive = !profile.deleted_at;

  // ── Access control: block / unblock / revoke (§1.5) ───────────────────────
  // Mirrors canManageAssignment() in packages/api/src/role-assignment.ts.
  const BLOCKABLE_ROLES = ['city_admin', 'subcity_admin', 'city_finance', 'call_center_agent', 'local_broker'];
  const CITY_ADMIN_MANAGES = ['subcity_admin', 'local_broker', 'city_finance', 'call_center_agent'];
  const canManageAccess =
    BLOCKABLE_ROLES.includes(profile.role) &&
    (actorRole === 'super_admin' ||
      (actorRole === 'city_admin' && CITY_ADMIN_MANAGES.includes(profile.role)));
  const assignmentStatus = profile.assignment_status ?? 'active';
  const roleBlock = profile.city_admin ?? profile.subcity_admin ?? null;

  const [accessLoading, startAccessTransition] = useTransition();
  const [accessError, setAccessError] = useState<string | null>(null);
  const [blockOpen, setBlockOpen] = useState(false);
  const [revokeOpen, setRevokeOpen] = useState(false);
  const [reauthOpen, setReauthOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [blockImpact, setBlockImpact] = useState<BlockImpact | null>(null);

  const openBlockDialog = () => {
    setReason('');
    setAccessError(null);
    setBlockImpact(null);
    setBlockOpen(true);
    // Fetch the operational impact preview (§2.11) in the background.
    void getBlockImpact(profile.id).then((res) => {
      if (res.data) setBlockImpact(res.data);
    });
  };

  const runAccess = (fn: () => Promise<{ error: { message: string } | null }>, onDone?: () => void) => {
    setAccessError(null);
    startAccessTransition(async () => {
      const res = await fn();
      if (res.error) {
        setAccessError(res.error.message);
      } else {
        onDone?.();
        router.refresh();
      }
    });
  };

  const handleBlock = () => {
    if (!reason.trim()) {
      setAccessError('A reason is required.');
      return;
    }
    runAccess(() => blockStaff(profile.id, reason.trim()), () => {
      setBlockOpen(false);
      setReason('');
    });
  };

  const handleUnblock = () => runAccess(() => unblockStaff(profile.id));

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      {/* Breadcrumb + back nav */}
      <div className="flex items-center gap-3">
        <Link href={listHref}>
          <Button variant="ghost" size="icon" className="text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-5 w-5" />
          </Button>
        </Link>
        <div>
          <nav className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Link href={listHref} className="hover:text-foreground transition-colors">
              {listLabel}
            </Link>
            <ChevronRight className="h-3 w-3" />
            <span className="text-foreground">{profile.full_name}</span>
          </nav>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">{profile.full_name}</h1>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left column — identity card */}
        <div className="lg:col-span-1 space-y-4">
          {/* Avatar + status */}
          <Card className="shadow-none">
            <CardContent className="pt-2">
              <div className="flex flex-col items-center gap-4">
                <UserAvatar id={profile.id} name={profile.full_name} size="lg" className="shadow-lg" />
                <div className="text-center">
                  <p className="text-lg font-semibold text-foreground">{profile.full_name}</p>
                  <div className="mt-2 flex items-center justify-center gap-1.5 flex-wrap">
                    <RoleBadge role={profile.role} />
                    {profile.is_owner && <RoleBadge role="direct_owner" />}
                  </div>
                </div>

                <Separator className="w-full" />

                <div className="w-full space-y-3 text-sm">
                  <div className="flex items-center gap-3 text-muted-foreground">
                    <Phone className="h-4 w-4 shrink-0" />
                    <span className="flex-1 truncate">{profile.phone_number}</span>
                    <CopyButton value={profile.phone_number} />
                  </div>
                  {profile.email && (
                    <div className="flex items-center gap-3 text-muted-foreground">
                      <Mail className="h-4 w-4 shrink-0" />
                      <span className="flex-1 truncate">{profile.email}</span>
                      <CopyButton value={profile.email} />
                    </div>
                  )}
                  {profile.subcity_admin && (
                    <div className="flex items-center gap-3 text-muted-foreground">
                      <MapPin className="h-4 w-4 shrink-0" />
                      <span>
                        {profile.subcity_admin.assigned_sub_city.city.name} &rarr;{' '}
                        {profile.subcity_admin.assigned_sub_city.name}
                      </span>
                    </div>
                  )}
                  <div className="flex items-center gap-3 text-muted-foreground">
                    <CalendarDays className="h-4 w-4 shrink-0" />
                    <span>Joined {formatDate(profile.created_at)}</span>
                  </div>
                </div>

                <Separator className="w-full" />

                {/* Status toggle */}
                <div className="w-full">
                  <Badge
                    variant="outline"
                    className={`w-full justify-center py-1.5 ${isActive
                        ? 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20 dark:text-emerald-400'
                        : 'bg-red-500/10 text-red-600 border-red-500/20 dark:text-red-400'
                      }`}
                  >
                    {isActive ? <UserCheck className="h-3.5 w-3.5 mr-2" /> : <UserX className="h-3.5 w-3.5 mr-2" />}
                    {isActive ? 'Active Account' : 'Deactivated'}
                  </Badge>
                  {!profile.deleted_at && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="w-full mt-2 text-red-600 hover:text-red-600 hover:bg-red-500/10 dark:text-red-400 text-xs"
                      onClick={() => setDeactivateConfirmOpen(true)}
                    >
                      Deactivate Account
                    </Button>
                  )}
                  {profile.deleted_at && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="w-full mt-2 text-emerald-600 hover:text-emerald-600 hover:bg-emerald-500/10 dark:text-emerald-400 text-xs"
                      disabled={statusLoading}
                      onClick={handleStatusToggle}
                    >
                      {statusLoading && <Loader2 className="h-3 w-3 animate-spin mr-1.5" />}
                      Reactivate Account
                    </Button>
                  )}
                  {statusError && <p className="text-xs text-destructive mt-2">{statusError}</p>}
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Access Control (§1.5) */}
          {canManageAccess && (
            <Card className="shadow-none">
              <CardHeader className="pb-3">
                <CardTitle className="text-sm font-medium text-muted-foreground">Access Control</CardTitle>
                <CardDescription className="text-xs">
                  Blocked users keep read access but cannot take new actions. Revoking is terminal.
                </CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <Badge
                  variant="outline"
                  className={`w-full justify-center py-1.5 ${
                    assignmentStatus === 'active'
                      ? 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20 dark:text-emerald-400'
                      : assignmentStatus === 'blocked'
                        ? 'bg-amber-500/10 text-amber-600 border-amber-500/20 dark:text-amber-400'
                        : 'bg-red-500/10 text-red-600 border-red-500/20 dark:text-red-400'
                  }`}
                >
                  {assignmentStatus === 'active' ? 'Active' : assignmentStatus === 'blocked' ? 'Blocked' : 'Revoked'}
                </Badge>

                {assignmentStatus === 'blocked' && roleBlock?.block_reason && (
                  <p className="text-xs text-muted-foreground">
                    Reason: <span className="text-foreground">{roleBlock.block_reason}</span>
                  </p>
                )}

                {assignmentStatus === 'active' && (
                  <div className="flex flex-col gap-2">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="w-full text-amber-600 hover:text-amber-600 hover:bg-amber-500/10 dark:text-amber-400 text-xs"
                      onClick={openBlockDialog}
                    >
                      Block Access
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="w-full text-red-600 hover:text-red-600 hover:bg-red-500/10 dark:text-red-400 text-xs"
                      onClick={() => { setReason(''); setAccessError(null); setRevokeOpen(true); }}
                    >
                      Revoke Access
                    </Button>
                  </div>
                )}

                {assignmentStatus === 'blocked' && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="w-full text-emerald-600 hover:text-emerald-600 hover:bg-emerald-500/10 dark:text-emerald-400 text-xs"
                    disabled={accessLoading}
                    onClick={handleUnblock}
                  >
                    {accessLoading && <Loader2 className="h-3 w-3 animate-spin mr-1.5" />}
                    Unblock Access
                  </Button>
                )}

                {assignmentStatus === 'revoked' && (
                  <p className="text-xs text-muted-foreground">Access has been permanently revoked.</p>
                )}

                {accessError && <p className="text-xs text-destructive">{accessError}</p>}
              </CardContent>
            </Card>
          )}

          {/* Identity Verification Panel */}
          <Card className="shadow-none">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                Identity Verification
                <span className="text-xs text-muted-foreground font-normal">(read-only)</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex items-center gap-3">
                {profile.identity_verification_status === 'verified' ? (
                  <ShieldCheck className="h-5 w-5 text-emerald-500 shrink-0" />
                ) : profile.identity_verification_status === 'pending' ? (
                  <ShieldAlert className="h-5 w-5 text-amber-500 shrink-0" />
                ) : (
                  <ShieldX className="h-5 w-5 text-muted-foreground shrink-0" />
                )}
                <div>
                  <p className="text-sm font-medium text-foreground capitalize">
                    {profile.identity_verification_status}
                  </p>
                  {profile.identity_verified_at && (
                    <p className="text-xs text-muted-foreground mt-0.5">
                      Verified {formatDate(profile.identity_verified_at)}
                    </p>
                  )}
                </div>
              </div>
              <div className="flex justify-end pt-2">
                <Link href={`/dashboard/users/${profile.id}/verify`}>
                  <Button variant="outline" size="sm">
                    Manage Verification
                  </Button>
                </Link>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Right column — role editor + audit trail */}
        <div className="lg:col-span-2 space-y-6">
          {/* Role editor */}
          <Card className="shadow-none">
            <CardHeader>
              <CardTitle className="text-base font-medium text-foreground">Role Assignment</CardTitle>
              <CardDescription>
                Changing a user&apos;s role is audited and takes effect immediately.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex items-end gap-3">
                <div className="flex-1 space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground">Current Role</label>
                  <Select
                    value={selectedRole}
                    onValueChange={(v: string | null) => v && setSelectedRole(v as PortalRole)}
                  >
                    <SelectTrigger className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {creatableRoles.map((r) => (
                        <SelectItem key={r} value={r}>
                          {ROLE_LABELS[r]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <Button
                  onClick={handleRoleUpdate}
                  disabled={roleLoading || selectedRole === profile.role}
                  className="shrink-0"
                >
                  {roleLoading && <Loader2 className="h-4 w-4 animate-spin" />}
                  Update Role
                </Button>
              </div>
              {roleError && <p className="text-sm text-destructive mt-3">{roleError}</p>}
            </CardContent>
          </Card>

          {/* Audit Trail */}
          <Card className="shadow-none">
            <CardHeader>
              <CardTitle className="text-base font-medium text-foreground">Audit Trail</CardTitle>
              <CardDescription>Last 20 actions performed by this user.</CardDescription>
            </CardHeader>
            <CardContent>
              {auditLogs.length === 0 ? (
                <div className="text-center py-8 text-muted-foreground text-sm">
                  No audit activity recorded yet.
                </div>
              ) : (
                <div className="relative">
                  {/* Timeline line */}
                  <div className="absolute left-3.5 top-0 bottom-0 w-px bg-border" />

                  <div className="space-y-5">
                    {auditLogs.map((log) => (
                      <div key={log.id} className="flex gap-4 relative">
                        <div className="h-7 w-7 rounded-full bg-muted ring-1 ring-border flex items-center justify-center shrink-0 z-10">
                          <Clock className="h-3 w-3 text-muted-foreground" />
                        </div>
                        <div className="flex-1 pb-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-medium text-foreground">
                              {AUDIT_ACTION_LABELS[log.action] ?? log.action}
                            </span>
                            <Badge variant="outline" className="text-xs text-muted-foreground">
                              {log.entity_type}
                            </Badge>
                          </div>
                          {log.note && (
                            <p className="text-xs text-muted-foreground mt-0.5">{log.note}</p>
                          )}
                          <p className="text-xs text-muted-foreground/70 mt-1">{formatDate(log.created_at)}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Deactivate confirm dialog */}
      <Dialog open={deactivateConfirmOpen} onOpenChange={setDeactivateConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-destructive">Deactivate Account</DialogTitle>
            <DialogDescription>
              This will soft-delete <strong className="text-foreground">{profile.full_name}</strong>'s
              account. They will no longer be able to log in. You can reactivate at any time.
            </DialogDescription>
          </DialogHeader>
          {statusError && (
            <p className="text-sm text-destructive">{statusError}</p>
          )}
          <DialogFooter>
            <Button
              variant="ghost"
              onClick={() => setDeactivateConfirmOpen(false)}
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleStatusToggle}
              disabled={statusLoading}
            >
              {statusLoading && <Loader2 className="h-4 w-4 animate-spin" />}
              Deactivate
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Block reason dialog */}
      <Dialog open={blockOpen} onOpenChange={setBlockOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-amber-600 dark:text-amber-400">Block {profile.full_name}</DialogTitle>
            <DialogDescription>
              They keep read access and can view their history, but are excluded from new work
              assignments. This is reversible. A reason is required and is recorded in the audit log.
            </DialogDescription>
          </DialogHeader>
          <div className="py-2 space-y-3">
            {/* Block-impact preview (§2.11) */}
            {(profile.role === 'subcity_admin' || profile.role === 'local_broker') && (
              <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs">
                <div className="mb-2 font-medium text-muted-foreground">Block impact</div>
                {blockImpact ? (
                  <ul className="space-y-1 text-muted-foreground">
                    <li><span className="font-semibold text-foreground">{blockImpact.activeListings}</span> active listings in scope</li>
                    <li>
                      <span className="font-semibold text-foreground">{blockImpact.upcomingShowings}</span> upcoming showings —
                      {' '}they will still conduct these; new assignments fall back to you
                    </li>
                    <li><span className="font-semibold text-foreground">{blockImpact.pendingDeals}</span> deals pending verification (unaffected)</li>
                  </ul>
                ) : (
                  <p className="text-muted-foreground">Calculating impact…</p>
                )}
              </div>
            )}
            <Textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Reason for blocking…"
              rows={3}
            />
            {accessError && <p className="text-sm text-destructive">{accessError}</p>}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setBlockOpen(false)}>Cancel</Button>
            <Button onClick={handleBlock} disabled={accessLoading} className="bg-amber-600 hover:bg-amber-700 text-white">
              {accessLoading && <Loader2 className="h-4 w-4 animate-spin" />}
              Block
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Revoke reason dialog → password re-entry */}
      <Dialog open={revokeOpen} onOpenChange={setRevokeOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-destructive">Revoke {profile.full_name}'s access</DialogTitle>
            <DialogDescription>
              This is <strong>terminal</strong> — the user can no longer sign in to the portal. You will
              be asked to re-enter your password to confirm. A reason is required.
            </DialogDescription>
          </DialogHeader>
          <div className="py-2 space-y-2">
            <Textarea
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              placeholder="Reason for revoking…"
              rows={3}
            />
            {accessError && <p className="text-sm text-destructive">{accessError}</p>}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRevokeOpen(false)}>Cancel</Button>
            <Button
              variant="destructive"
              onClick={() => {
                if (!reason.trim()) { setAccessError('A reason is required.'); return; }
                setRevokeOpen(false);
                setReauthOpen(true);
              }}
            >
              Continue
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <PasswordReentryDialog
        open={reauthOpen}
        onOpenChange={setReauthOpen}
        title="Confirm revoke"
        description="Re-enter your password to permanently revoke this user's access."
        confirmLabel="Revoke access"
        onConfirmed={async () => {
          const res = await revokeStaff(profile.id, reason.trim());
          if (res.error) throw new Error(res.error.message);
          setReason('');
          router.refresh();
        }}
      />
    </div>
  );
}
