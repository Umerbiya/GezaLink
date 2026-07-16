'use client';

import React, { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { updateUserRole, deactivateUser, reactivateUser, blockStaff, unblockStaff, revokeStaff, getBlockImpact, errorMessage, type PortalRole, type BlockImpact } from '@Gezalink/api';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import { Textarea } from '@/components/ui/textarea';
import { PasswordReentryDialog } from '@/components/security/PasswordReentryDialog';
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
} from 'lucide-react';

// ---------------------------------------------------------------------------
// Helpers (duplicated from UserManager for component isolation)
// ---------------------------------------------------------------------------

const ROLE_LABELS: Record<string, string> = {
  super_admin: 'Super Admin',
  city_admin: 'City Admin',
  subcity_admin: 'SubCity Admin',
  city_finance: 'City Finance',
  call_center_agent: 'Call Center',
  local_broker: 'Local Broker',
  direct_owner: 'Direct Owner',
  tenant: 'Tenant',
};

const ROLE_COLORS: Record<string, string> = {
  super_admin: 'bg-purple-500/10 text-purple-400 border-purple-500/20',
  city_admin: 'bg-indigo-500/10 text-indigo-400 border-indigo-500/20',
  subcity_admin: 'bg-cyan-500/10 text-cyan-400 border-cyan-500/20',
  city_finance: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
  call_center_agent: 'bg-blue-500/10 text-blue-400 border-blue-500/20',
  local_broker: 'bg-amber-500/10 text-amber-400 border-amber-500/20',
  direct_owner: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
  tenant: 'bg-zinc-500/10 text-muted-foreground border-muted-foreground/20',
};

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

function formatDate(d: Date | string | null) {
  if (!d) return '—';
  return new Date(d).toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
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
      {/* Back nav */}
      <div className="flex items-center gap-4">
        <Link href="/dashboard/users">
          <Button variant="ghost" size="icon" className="text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-5 w-5" />
          </Button>
        </Link>
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">{profile.full_name}</h1>
          <p className="text-sm text-muted-foreground">Profile detail &amp; administration</p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left column — identity card */}
        <div className="lg:col-span-1 space-y-4">
          {/* Avatar + status */}
          <Card className="bg-card border-border shadow-none">
            <CardContent className="pt-6">
              <div className="flex flex-col items-center gap-4">
                <div className="h-20 w-20 rounded-full bg-gradient-to-br from-indigo-500 to-cyan-500 flex items-center justify-center text-white text-3xl font-bold shadow-lg shadow-indigo-500/20">
                  {profile.full_name.charAt(0).toUpperCase()}
                </div>
                <div className="text-center">
                  <p className="text-lg font-semibold text-foreground">{profile.full_name}</p>
                  <div className="mt-2 flex items-center justify-center gap-1.5">
                    <Badge
                      variant="outline"
                      className={ROLE_COLORS[profile.role] ?? ROLE_COLORS.tenant}
                    >
                      {ROLE_LABELS[profile.role] ?? profile.role}
                    </Badge>
                    {/* Owning/listing is a capability layered on top of `tenant`, not a
                        distinct role — surface it as a badge so it isn't lost from view. */}
                    {profile.is_owner && (
                      <Badge variant="outline" className={ROLE_COLORS.direct_owner}>
                        {ROLE_LABELS.direct_owner}
                      </Badge>
                    )}
                  </div>
                </div>

                <Separator className="bg-muted w-full" />

                <div className="w-full space-y-3 text-sm">
                  <div className="flex items-center gap-3 text-muted-foreground">
                    <Phone className="h-4 w-4 shrink-0" />
                    <span>{profile.phone_number}</span>
                  </div>
                  {profile.email && (
                    <div className="flex items-center gap-3 text-muted-foreground">
                      <Mail className="h-4 w-4 shrink-0" />
                      <span className="break-all">{profile.email}</span>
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

                <Separator className="bg-muted w-full" />

                {/* Status toggle */}
                <div className="w-full">
                  <Badge
                    variant="outline"
                    className={`w-full justify-center py-1.5 ${isActive
                        ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                        : 'bg-red-500/10 text-red-400 border-red-500/20'
                      }`}
                  >
                    {isActive ? <UserCheck className="h-3.5 w-3.5 mr-2" /> : <UserX className="h-3.5 w-3.5 mr-2" />}
                    {isActive ? 'Active Account' : 'Deactivated'}
                  </Badge>
                  {!profile.deleted_at && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="w-full mt-2 text-red-400 hover:text-red-300 hover:bg-red-400/10 text-xs"
                      onClick={() => setDeactivateConfirmOpen(true)}
                    >
                      Deactivate Account
                    </Button>
                  )}
                  {profile.deleted_at && (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="w-full mt-2 text-emerald-400 hover:text-emerald-300 hover:bg-emerald-400/10 text-xs"
                      disabled={statusLoading}
                      onClick={handleStatusToggle}
                    >
                      {statusLoading && <Loader2 className="h-3 w-3 animate-spin mr-1.5" />}
                      Reactivate Account
                    </Button>
                  )}
                  {statusError && <p className="text-xs text-red-400 mt-2">{statusError}</p>}
                </div>
              </div>
            </CardContent>
          </Card>

          {/* Access Control (§1.5) */}
          {canManageAccess && (
            <Card className="bg-card border-border shadow-none">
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
                      ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20'
                      : assignmentStatus === 'blocked'
                        ? 'bg-amber-500/10 text-amber-400 border-amber-500/20'
                        : 'bg-red-500/10 text-red-400 border-red-500/20'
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
                      className="w-full text-amber-400 hover:text-amber-300 hover:bg-amber-400/10 text-xs"
                      onClick={openBlockDialog}
                    >
                      Block Access
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="w-full text-red-400 hover:text-red-300 hover:bg-red-400/10 text-xs"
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
                    className="w-full text-emerald-400 hover:text-emerald-300 hover:bg-emerald-400/10 text-xs"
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

                {accessError && <p className="text-xs text-red-400">{accessError}</p>}
              </CardContent>
            </Card>
          )}

          {/* Identity Verification Panel */}
          <Card className="bg-card border-border shadow-none">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                Identity Verification
                <span className="text-xs text-muted-foreground font-normal">(read-only)</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex items-center gap-3">
                {profile.identity_verification_status === 'verified' ? (
                  <ShieldCheck className="h-5 w-5 text-emerald-400 shrink-0" />
                ) : profile.identity_verification_status === 'pending' ? (
                  <ShieldAlert className="h-5 w-5 text-amber-400 shrink-0" />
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
                  <Button variant="outline" size="sm" className="border-border text-muted-foreground hover:text-foreground hover:bg-muted">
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
          <Card className="bg-card border-border shadow-none">
            <CardHeader>
              <CardTitle className="text-base font-medium text-foreground">Role Assignment</CardTitle>
              <CardDescription className="text-muted-foreground">
                Changing a user's role is audited and takes effect immediately.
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
                    <SelectTrigger className="bg-background border-border text-foreground">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="bg-card border-border text-foreground">
                      {creatableRoles.map((r) => (
                        <SelectItem
                          key={r}
                          value={r}
                          className="focus:bg-muted focus:text-foreground"
                        >
                          {ROLE_LABELS[r]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
                <Button
                  onClick={handleRoleUpdate}
                  disabled={roleLoading || selectedRole === profile.role}
                  className="bg-indigo-600 hover:bg-indigo-700 text-white shrink-0"
                >
                  {roleLoading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
                  Update Role
                </Button>
              </div>
              {roleError && <p className="text-sm text-red-400 mt-3">{roleError}</p>}
            </CardContent>
          </Card>

          {/* Audit Trail */}
          <Card className="bg-card border-border shadow-none">
            <CardHeader>
              <CardTitle className="text-base font-medium text-foreground">Audit Trail</CardTitle>
              <CardDescription className="text-muted-foreground">
                Last 20 actions performed by this user.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {auditLogs.length === 0 ? (
                <div className="text-center py-8 text-muted-foreground text-sm">
                  No audit activity recorded yet.
                </div>
              ) : (
                <div className="relative">
                  {/* Timeline line */}
                  <div className="absolute left-3.5 top-0 bottom-0 w-px bg-muted" />

                  <div className="space-y-5">
                    {auditLogs.map((log) => (
                      <div key={log.id} className="flex gap-4 relative">
                        <div className="h-7 w-7 rounded-full bg-muted border border-border flex items-center justify-center shrink-0 z-10">
                          <Clock className="h-3 w-3 text-muted-foreground" />
                        </div>
                        <div className="flex-1 pb-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-medium text-foreground">
                              {AUDIT_ACTION_LABELS[log.action] ?? log.action}
                            </span>
                            <Badge variant="outline" className="text-xs text-muted-foreground border-border">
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
        <DialogContent className="bg-background border-border text-foreground">
          <DialogHeader>
            <DialogTitle className="text-red-400">Deactivate Account</DialogTitle>
            <DialogDescription className="text-muted-foreground">
              This will soft-delete <strong className="text-foreground">{profile.full_name}</strong>'s
              account. They will no longer be able to log in. You can reactivate at any time.
            </DialogDescription>
          </DialogHeader>
          {statusError && (
            <p className="text-sm text-red-400">{statusError}</p>
          )}
          <DialogFooter>
            <Button
              variant="ghost"
              onClick={() => setDeactivateConfirmOpen(false)}
              className="text-muted-foreground"
            >
              Cancel
            </Button>
            <Button
              variant="destructive"
              onClick={handleStatusToggle}
              disabled={statusLoading}
              className="bg-red-600 hover:bg-red-700"
            >
              {statusLoading && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
              Deactivate
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Block reason dialog */}
      <Dialog open={blockOpen} onOpenChange={setBlockOpen}>
        <DialogContent className="bg-background border-border text-foreground">
          <DialogHeader>
            <DialogTitle className="text-amber-400">Block {profile.full_name}</DialogTitle>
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
              className="bg-card border-border"
            />
            {accessError && <p className="text-sm text-red-400">{accessError}</p>}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setBlockOpen(false)} className="text-muted-foreground">Cancel</Button>
            <Button onClick={handleBlock} disabled={accessLoading} className="bg-amber-600 hover:bg-amber-700 text-white">
              {accessLoading && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
              Block
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Revoke reason dialog → password re-entry */}
      <Dialog open={revokeOpen} onOpenChange={setRevokeOpen}>
        <DialogContent className="bg-background border-border text-foreground">
          <DialogHeader>
            <DialogTitle className="text-red-400">Revoke {profile.full_name}’s access</DialogTitle>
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
              className="bg-card border-border"
            />
            {accessError && <p className="text-sm text-red-400">{accessError}</p>}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRevokeOpen(false)} className="text-muted-foreground">Cancel</Button>
            <Button
              className="bg-red-600 hover:bg-red-700 text-white"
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
        description="Re-enter your password to permanently revoke this user’s access."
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
