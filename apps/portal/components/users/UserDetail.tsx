'use client';

import React, { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { updateUserRole, deactivateUser, reactivateUser, type PortalRole } from '@kiraylink/api';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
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
  local_broker: 'Local Broker',
  direct_owner: 'Direct Owner',
  tenant: 'Tenant',
};

const ROLE_COLORS: Record<string, string> = {
  super_admin: 'bg-purple-500/10 text-purple-400 border-purple-500/20',
  city_admin: 'bg-indigo-500/10 text-indigo-400 border-indigo-500/20',
  subcity_admin: 'bg-cyan-500/10 text-cyan-400 border-cyan-500/20',
  local_broker: 'bg-amber-500/10 text-amber-400 border-amber-500/20',
  direct_owner: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
  tenant: 'bg-zinc-500/10 text-zinc-400 border-zinc-500/20',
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
    role: string;
    identity_verification_status: string;
    identity_verified_at: Date | null;
    deleted_at: Date | null;
    created_at: Date;
    updated_at: Date;
    subcity_admin?: {
      is_active: boolean;
      subcity_phone_number: string | null;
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

  const creatableRoles: PortalRole[] =
    actorRole === 'super_admin'
      ? ['super_admin', 'city_admin', 'subcity_admin']
      : ['subcity_admin'];

  const handleRoleUpdate = () => {
    if (selectedRole === profile.role) return;
    setRoleError(null);
    startRoleTransition(async () => {
      const res = await updateUserRole(profile.id, selectedRole);
      if (res.error) {
        setRoleError(res.error as any);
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
        setStatusError(res.error as any);
      } else {
        setDeactivateConfirmOpen(false);
        router.refresh();
      }
    });
  };

  const isActive = !profile.deleted_at;

  return (
    <div className="space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      {/* Back nav */}
      <div className="flex items-center gap-4">
        <Link href="/dashboard/users">
          <Button variant="ghost" size="icon" className="text-zinc-400 hover:text-zinc-100">
            <ArrowLeft className="h-5 w-5" />
          </Button>
        </Link>
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-100">{profile.full_name}</h1>
          <p className="text-sm text-zinc-400">Profile detail &amp; administration</p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left column — identity card */}
        <div className="lg:col-span-1 space-y-4">
          {/* Avatar + status */}
          <Card className="bg-zinc-900 border-zinc-800 shadow-none">
            <CardContent className="pt-6">
              <div className="flex flex-col items-center gap-4">
                <div className="h-20 w-20 rounded-full bg-gradient-to-br from-indigo-500 to-cyan-500 flex items-center justify-center text-white text-3xl font-bold shadow-lg shadow-indigo-500/20">
                  {profile.full_name.charAt(0).toUpperCase()}
                </div>
                <div className="text-center">
                  <p className="text-lg font-semibold text-zinc-100">{profile.full_name}</p>
                  <Badge
                    variant="outline"
                    className={`mt-2 ${ROLE_COLORS[profile.role] ?? ROLE_COLORS.tenant}`}
                  >
                    {ROLE_LABELS[profile.role] ?? profile.role}
                  </Badge>
                </div>

                <Separator className="bg-zinc-800 w-full" />

                <div className="w-full space-y-3 text-sm">
                  <div className="flex items-center gap-3 text-zinc-400">
                    <Phone className="h-4 w-4 shrink-0" />
                    <span>{profile.phone_number}</span>
                  </div>
                  {profile.subcity_admin && (
                    <div className="flex items-center gap-3 text-zinc-400">
                      <MapPin className="h-4 w-4 shrink-0" />
                      <span>
                        {profile.subcity_admin.assigned_sub_city.city.name} &rarr;{' '}
                        {profile.subcity_admin.assigned_sub_city.name}
                      </span>
                    </div>
                  )}
                  <div className="flex items-center gap-3 text-zinc-400">
                    <CalendarDays className="h-4 w-4 shrink-0" />
                    <span>Joined {formatDate(profile.created_at)}</span>
                  </div>
                </div>

                <Separator className="bg-zinc-800 w-full" />

                {/* Status toggle */}
                <div className="w-full">
                  <Badge
                    variant="outline"
                    className={`w-full justify-center py-1.5 ${
                      isActive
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

          {/* Identity Verification Panel */}
          <Card className="bg-zinc-900 border-zinc-800 shadow-none">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium text-zinc-300 flex items-center gap-2">
                Identity Verification
                <span className="text-xs text-zinc-500 font-normal">(read-only)</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex items-center gap-3">
                {profile.identity_verification_status === 'verified' ? (
                  <ShieldCheck className="h-5 w-5 text-emerald-400 shrink-0" />
                ) : profile.identity_verification_status === 'pending' ? (
                  <ShieldAlert className="h-5 w-5 text-amber-400 shrink-0" />
                ) : (
                  <ShieldX className="h-5 w-5 text-zinc-500 shrink-0" />
                )}
                <div>
                  <p className="text-sm font-medium text-zinc-200 capitalize">
                    {profile.identity_verification_status}
                  </p>
                  {profile.identity_verified_at && (
                    <p className="text-xs text-zinc-500 mt-0.5">
                      Verified {formatDate(profile.identity_verified_at)}
                    </p>
                  )}
                </div>
              </div>
              <div className="flex justify-end pt-2">
                <Link href={`/dashboard/users/${profile.id}/verify`}>
                  <Button variant="outline" size="sm" className="border-zinc-800 text-zinc-300 hover:text-white hover:bg-zinc-800">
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
          <Card className="bg-zinc-900 border-zinc-800 shadow-none">
            <CardHeader>
              <CardTitle className="text-base font-medium text-zinc-100">Role Assignment</CardTitle>
              <CardDescription className="text-zinc-400">
                Changing a user's role is audited and takes effect immediately.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <div className="flex items-end gap-3">
                <div className="flex-1 space-y-1.5">
                  <label className="text-xs font-medium text-zinc-400">Current Role</label>
                  <Select
                    value={selectedRole}
                    onValueChange={(v: string | null) => v && setSelectedRole(v as PortalRole)}
                  >
                    <SelectTrigger className="bg-zinc-950 border-zinc-700 text-zinc-100">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="bg-zinc-900 border-zinc-800 text-zinc-100">
                      {creatableRoles.map((r) => (
                        <SelectItem
                          key={r}
                          value={r}
                          className="focus:bg-zinc-800 focus:text-zinc-100"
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
          <Card className="bg-zinc-900 border-zinc-800 shadow-none">
            <CardHeader>
              <CardTitle className="text-base font-medium text-zinc-100">Audit Trail</CardTitle>
              <CardDescription className="text-zinc-400">
                Last 20 actions performed by this user.
              </CardDescription>
            </CardHeader>
            <CardContent>
              {auditLogs.length === 0 ? (
                <div className="text-center py-8 text-zinc-500 text-sm">
                  No audit activity recorded yet.
                </div>
              ) : (
                <div className="relative">
                  {/* Timeline line */}
                  <div className="absolute left-3.5 top-0 bottom-0 w-px bg-zinc-800" />

                  <div className="space-y-5">
                    {auditLogs.map((log) => (
                      <div key={log.id} className="flex gap-4 relative">
                        <div className="h-7 w-7 rounded-full bg-zinc-800 border border-zinc-700 flex items-center justify-center shrink-0 z-10">
                          <Clock className="h-3 w-3 text-zinc-400" />
                        </div>
                        <div className="flex-1 pb-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="text-sm font-medium text-zinc-200">
                              {AUDIT_ACTION_LABELS[log.action] ?? log.action}
                            </span>
                            <Badge variant="outline" className="text-xs text-zinc-500 border-zinc-700">
                              {log.entity_type}
                            </Badge>
                          </div>
                          {log.note && (
                            <p className="text-xs text-zinc-500 mt-0.5">{log.note}</p>
                          )}
                          <p className="text-xs text-zinc-600 mt-1">{formatDate(log.created_at)}</p>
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
        <DialogContent className="bg-zinc-950 border-zinc-800 text-zinc-100">
          <DialogHeader>
            <DialogTitle className="text-red-400">Deactivate Account</DialogTitle>
            <DialogDescription className="text-zinc-400">
              This will soft-delete <strong className="text-zinc-200">{profile.full_name}</strong>'s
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
              className="text-zinc-400"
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
    </div>
  );
}
