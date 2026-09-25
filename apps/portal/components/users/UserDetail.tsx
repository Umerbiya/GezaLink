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
  reassignAdvisorWorkload,
  errorMessage,
  type PortalRole,
  type BlockImpact,
  type AdvisorWorkloadTransfer,
} from '@Gezalink/api';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { PasswordReentryDialog } from '@/components/security/PasswordReentryDialog';
import { RoleBadge, StatusBadge, VerificationBadge, UserAvatar, ROLE_LABELS, formatDate } from './user-meta';
import { cn } from '@/lib/utils';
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

// Tints the timeline dot per action severity so the trail is scannable at a glance.
const AUDIT_TONE: Record<string, string> = {
  verification_approved: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
  waas_approval: 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400',
  verification_rejected: 'bg-red-500/15 text-red-600 dark:text-red-400',
  admin_override: 'bg-red-500/15 text-red-600 dark:text-red-400',
  bypass_flagged: 'bg-red-500/15 text-red-600 dark:text-red-400',
  status_change: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
  showing_unlock: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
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
    advisor?: {
      is_active: boolean;
      assignment_status?: string;
      block_reason?: string | null;
      blocked_at?: Date | null;
      assigned_sub_city: {
        id: string;
        name: string;
        city: { id: string; name: string };
      };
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
  /** Sub-cities the actor may assign an advisor to — required to re-role someone into `advisor`. */
  subCities?: Array<{ id: string; name: string; city: { name: string } }>;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function UserDetail({ profile, auditLogs, actorRole, subCities = [] }: UserDetailProps) {
  const router = useRouter();
  const [selectedRole, setSelectedRole] = useState<PortalRole>(profile.role as PortalRole);
  const [advisorSubCityId, setAdvisorSubCityId] = useState<string>('');
  const [roleLoading, startRoleTransition] = useTransition();
  const [statusLoading, startStatusTransition] = useTransition();
  const [roleError, setRoleError] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [deactivateConfirmOpen, setDeactivateConfirmOpen] = useState(false);

  // Tenants/owners and staff live under different list pages — the back link
  // and breadcrumb should return to wherever this profile actually lives.
  const isEndUser = profile.role === 'tenant';
  const listHref = isEndUser ? '/admin/users/tenants' : '/admin/users/administrative';
  const listLabel = isEndUser ? 'Tenants' : 'Administrative Users';

  // Roles this actor may re-assign a user to via the Role Assignment card.
  // Mirrors CREATABLE_ROLES in packages/api/src/users.ts.
  const creatableRoles: PortalRole[] =
    actorRole === 'super_admin'
      ? ['super_admin', 'city_admin', 'subcity_admin']
      : actorRole === 'city_admin'
        ? ['subcity_admin', 'city_finance', 'call_center_agent', 'advisor']
        : actorRole === 'subcity_admin'
          ? ['advisor']
          : ['subcity_admin'];

  const handleRoleUpdate = () => {
    if (selectedRole === profile.role) return;
    if (selectedRole === 'advisor' && !advisorSubCityId) {
      setRoleError('Select a sub-city to assign this advisor to.');
      return;
    }
    setRoleError(null);
    startRoleTransition(async () => {
      const res = await updateUserRole(profile.id, selectedRole, advisorSubCityId || undefined);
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
  const BLOCKABLE_ROLES = ['city_admin', 'subcity_admin', 'city_finance', 'call_center_agent', 'local_broker', 'advisor'];
  const CITY_ADMIN_MANAGES = ['subcity_admin', 'local_broker', 'city_finance', 'call_center_agent', 'advisor'];
  const canManageAccess =
    BLOCKABLE_ROLES.includes(profile.role) &&
    (actorRole === 'super_admin' ||
      (actorRole === 'city_admin' && CITY_ADMIN_MANAGES.includes(profile.role)) ||
      // A SubCity Admin disciplines advisors only — the server re-checks that the
      // advisor actually sits in their sub-city.
      (actorRole === 'subcity_admin' && profile.role === 'advisor'));
  const assignmentStatus = profile.assignment_status ?? 'active';
  const roleBlock = profile.city_admin ?? profile.subcity_admin ?? profile.advisor ?? null;

  const [accessLoading, startAccessTransition] = useTransition();
  const [accessError, setAccessError] = useState<string | null>(null);
  const [blockOpen, setBlockOpen] = useState(false);
  const [revokeOpen, setRevokeOpen] = useState(false);
  const [reauthOpen, setReauthOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [blockImpact, setBlockImpact] = useState<BlockImpact | null>(null);

  // Workload hand-over (advisor-role plan §10, decision 2 — inverse case).
  // Offered for whoever can be holding advisor-shaped work, and only once they
  // are off `active`: while they are active the cases are rightly theirs.
  // Revoking runs this automatically; the button covers a blocked advisor whose
  // caseload should move anyway, and is the retry if the automatic pass failed.
  const holdsAdvisorWork = profile.role === 'advisor' || profile.role === 'call_center_agent';
  const [transfer, setTransfer] = useState<AdvisorWorkloadTransfer | null>(null);

  const handleReassign = () => {
    setAccessError(null);
    setTransfer(null);
    startAccessTransition(async () => {
      const res = await reassignAdvisorWorkload(profile.id);
      if (res.error) setAccessError(res.error.message);
      else {
        setTransfer(res.data);
        router.refresh();
      }
    });
  };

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
    <div className="space-y-6">
      {/* Breadcrumb */}
      <nav className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Link href={listHref} className="hover:text-foreground transition-colors">
          {listLabel}
        </Link>
        <ChevronRight className="h-3 w-3" />
        <span className="text-foreground">{profile.full_name}</span>
      </nav>

      {/* Profile hero */}
      <Card className="shadow-none">
        <CardContent className="pt-6">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-start gap-4 min-w-0">
              <Link href={listHref} className="mt-1 shrink-0">
                <Button variant="ghost" size="icon" className="text-muted-foreground hover:text-foreground -ml-2">
                  <ArrowLeft className="h-5 w-5" />
                </Button>
              </Link>
              <UserAvatar id={profile.id} name={profile.full_name} size="lg" className="shadow-lg shrink-0" />
              <div className="min-w-0 pt-0.5">
                <h1 className="text-2xl font-bold tracking-tight text-foreground truncate">{profile.full_name}</h1>
                <div className="mt-2 flex items-center gap-1.5 flex-wrap">
                  <RoleBadge role={profile.role} />
                  {profile.is_owner && <RoleBadge role="direct_owner" />}
                  <StatusBadge active={isActive} />
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-sm text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <Phone className="h-3.5 w-3.5 shrink-0" />
                    {profile.phone_number}
                    <CopyButton value={profile.phone_number} />
                  </span>
                  {profile.email && (
                    <span className="inline-flex items-center gap-1.5">
                      <Mail className="h-3.5 w-3.5 shrink-0" />
                      {profile.email}
                      <CopyButton value={profile.email} />
                    </span>
                  )}
                  {profile.subcity_admin && (
                    <span className="inline-flex items-center gap-1.5">
                      <MapPin className="h-3.5 w-3.5 shrink-0" />
                      {profile.subcity_admin.assigned_sub_city.city.name} &rarr;{' '}
                      {profile.subcity_admin.assigned_sub_city.name}
                    </span>
                  )}
                  {profile.advisor && (
                    <span className="inline-flex items-center gap-1.5">
                      <MapPin className="h-3.5 w-3.5 shrink-0" />
                      {profile.advisor.assigned_sub_city.city.name} &rarr;{' '}
                      {profile.advisor.assigned_sub_city.name}
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1.5">
                    <CalendarDays className="h-3.5 w-3.5 shrink-0" />
                    Joined {formatDate(profile.created_at)}
                  </span>
                </div>
              </div>
            </div>

            <div className="shrink-0 self-start">
              {!profile.deleted_at ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="text-red-600 hover:text-red-600 hover:bg-red-500/10 dark:text-red-400 border-red-500/20"
                  onClick={() => setDeactivateConfirmOpen(true)}
                >
                  <UserX className="h-3.5 w-3.5" />
                  Deactivate
                </Button>
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  className="text-emerald-600 hover:text-emerald-600 hover:bg-emerald-500/10 dark:text-emerald-400 border-emerald-500/20"
                  disabled={statusLoading}
                  onClick={handleStatusToggle}
                >
                  {statusLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <UserCheck className="h-3.5 w-3.5" />}
                  Reactivate
                </Button>
              )}
            </div>
          </div>
          {statusError && <p className="text-xs text-destructive mt-3">{statusError}</p>}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        {/* Left column — access & verification */}
        <div className="xl:col-span-1 space-y-6">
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
                  className={`w-full justify-center py-1.5 ${assignmentStatus === 'active'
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

                {holdsAdvisorWork && assignmentStatus !== 'active' && (
                  <div className="space-y-2 border-t border-border pt-3">
                    <Button
                      variant="ghost"
                      size="sm"
                      className="w-full text-xs"
                      disabled={accessLoading}
                      onClick={handleReassign}
                    >
                      {accessLoading && <Loader2 className="h-3 w-3 animate-spin mr-1.5" />}
                      Reassign Workload
                    </Button>
                    <p className="text-[11px] leading-relaxed text-muted-foreground">
                      Hands every live negotiation and open case to a new advisor, chosen the
                      same way the system assigns them normally. Revoking does this automatically.
                    </p>
                    {transfer && (
                      <p className="text-[11px] leading-relaxed text-foreground">
                        Moved {transfer.offersReassigned} negotiation
                        {transfer.offersReassigned === 1 ? '' : 's'} and {transfer.leadsReassigned} case
                        {transfer.leadsReassigned === 1 ? '' : 's'}.
                        {transfer.offersOrphaned + transfer.leadsOrphaned > 0 && (
                          <>
                            {' '}
                            <span className="text-amber-600 dark:text-amber-400">
                              {transfer.offersOrphaned + transfer.leadsOrphaned} left unassigned — no
                              eligible advisor was available.
                            </span>
                          </>
                        )}
                      </p>
                    )}
                  </div>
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
              <VerificationBadge status={profile.identity_verification_status} className="py-1.5" />
              {profile.identity_verified_at && (
                <p className="text-xs text-muted-foreground">
                  Verified {formatDate(profile.identity_verified_at)}
                </p>
              )}
              <div className="flex justify-end pt-1">
                <Link href={`/admin/users/${profile.id}/verify`}>
                  <Button variant="outline" size="sm">
                    Manage Verification
                  </Button>
                </Link>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Right column — role editor + audit trail */}
        <div className="xl:col-span-2 space-y-6">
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
                    onValueChange={(v: string | null) => {
                      if (!v) return;
                      setSelectedRole(v as PortalRole);
                      if (v !== 'advisor') setAdvisorSubCityId('');
                    }}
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
                {selectedRole === 'advisor' && selectedRole !== profile.role && (
                  <div className="flex-1 space-y-1.5">
                    <label className="text-xs font-medium text-muted-foreground">Assign sub-city</label>
                    <Select
                      value={advisorSubCityId}
                      onValueChange={(v: string | null) => v && setAdvisorSubCityId(v)}
                    >
                      <SelectTrigger className="w-full">
                        <SelectValue placeholder="Select sub-city..." />
                      </SelectTrigger>
                      <SelectContent>
                        {subCities.map((sc) => (
                          <SelectItem key={sc.id} value={sc.id}>
                            {sc.city.name} → {sc.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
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
                        <div
                          className={cn(
                            'h-7 w-7 rounded-full ring-1 ring-border flex items-center justify-center shrink-0 z-10',
                            AUDIT_TONE[log.action] ?? 'bg-muted text-muted-foreground'
                          )}
                        >
                          <Clock className="h-3 w-3" />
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
              This will soft-delete <strong className="text-foreground">{profile.full_name}</strong>&apos;s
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
            {(profile.role === 'subcity_admin' || profile.role === 'local_broker' || profile.role === 'advisor') && (
              <div className="rounded-lg border border-border bg-muted/40 p-3 text-xs">
                <div className="mb-2 font-medium text-muted-foreground">Block impact</div>
                {blockImpact ? (
                  <ul className="space-y-1 text-muted-foreground">
                    {profile.role === 'advisor' ? (
                      <li>
                        <span className="font-semibold text-foreground">{blockImpact.openOffers}</span> live negotiations —
                        {' '}they keep these; new offers route to another advisor
                      </li>
                    ) : (
                      <>
                        <li><span className="font-semibold text-foreground">{blockImpact.activeListings}</span> active listings in scope</li>
                        <li>
                          <span className="font-semibold text-foreground">{blockImpact.upcomingShowings}</span> upcoming showings —
                          {' '}they will still conduct these; new assignments fall back to you
                        </li>
                        <li><span className="font-semibold text-foreground">{blockImpact.pendingDeals}</span> deals pending verification (unaffected)</li>
                      </>
                    )}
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
            <DialogTitle className="text-destructive">Revoke {profile.full_name}&apos;s access</DialogTitle>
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
