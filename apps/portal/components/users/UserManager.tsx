'use client';

import React, { useState, useTransition, useMemo } from 'react';
import { useRouter, useSearchParams, usePathname } from 'next/navigation';
import Link from 'next/link';
import {
  createUser,
  updateUserRole,
  deactivateUser,
  reactivateUser,
  updateUserProfile,
  deleteUserProfile,
  type UserListItem,
  type CreateUserInput,
  type PortalRole,
} from '@Gezalink/api';

import { UserTabs } from './UserTabs';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { DataTable } from '@/components/ui/data-table';
import { ColumnDef } from '@tanstack/react-table';
import {
  Plus,
  Search,
  ExternalLink,
  UserCheck,
  UserX,
  ShieldCheck,
  ShieldAlert,
  Loader2,
  MoreHorizontal,
  Pencil,
  Trash2,
  Snowflake,
  CheckCircle2,
} from 'lucide-react';

// ---------------------------------------------------------------------------
// Helpers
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

const VERIFICATION_COLORS: Record<string, string> = {
  verified: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
  pending: 'bg-amber-500/10 text-amber-400 border-amber-500/20',
  unverified: 'bg-zinc-500/10 text-muted-foreground border-muted-foreground/20',
  rejected: 'bg-red-500/10 text-red-400 border-red-500/20',
};

// ---------------------------------------------------------------------------
// Create User Modal
// ---------------------------------------------------------------------------

function CreateUserModal({
  open,
  onClose,
  actorRole,
  subCities,
  cities,
  group,
}: {
  open: boolean;
  onClose: (refreshed?: boolean) => void;
  actorRole: PortalRole;
  subCities: { id: string; name: string; city: { name: string } }[];
  cities: { id: string; name: string }[];
  group: 'administrative' | 'tenants';
}) {
  const staffRoles: PortalRole[] =
    actorRole === 'super_admin'
      ? ['super_admin', 'city_admin', 'subcity_admin']
      : actorRole === 'city_admin'
      ? ['subcity_admin', 'city_finance', 'call_center_agent']
      : ['subcity_admin'];
  const creatableRoles = staffRoles;

  // Every account in the "tenants" group is a tenant — owning/listing is a
  // capability (is_owner), not a separate role, so there's no role picker here.
  const [form, setForm] = useState<Partial<CreateUserInput>>(
    group === 'tenants' ? { role: 'tenant' } : { role: creatableRoles[0] }
  );
  const [isOwner, setIsOwner] = useState(false);
  const [useInvite, setUseInvite] = useState(true);
  const [loading, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  const set = (k: keyof CreateUserInput, v: string) =>
    setForm((f) => ({ ...f, [k]: v }));

  const handleSubmit = () => {
    if (!form.full_name || !form.phone_number || !form.email || !form.role) {
      setError('All fields are required.');
      return;
    }
    if (form.role === 'subcity_admin' && !form.sub_city_id) {
      setError('Sub-city assignment is required for SubCity Admin.');
      return;
    }
    const requiresCity = ['city_admin', 'city_finance', 'call_center_agent'].includes(form.role ?? '');
    if (requiresCity && !form.city_id) {
      setError(`City assignment is required for ${ROLE_LABELS[form.role!]}.`);
      return;
    }
    if (!useInvite && !form.temp_password) {
      setError('Temporary password is required when not using email invite.');
      return;
    }
    setError(null);
    startTransition(async () => {
      const res = await createUser({
        full_name: form.full_name!,
        phone_number: form.phone_number!,
        email: form.email!,
        // The "Direct Owner" role value is a picker-only signal — createUser()
        // translates it into role=tenant + is_owner=true under the hood.
        role: (group === 'tenants' ? (isOwner ? 'direct_owner' : 'tenant') : form.role) as PortalRole,
        sub_city_id: form.sub_city_id,
        city_id: form.city_id,
        temp_password: useInvite ? undefined : form.temp_password,
      });
      if (res.error) {
        const e = res.error as any;
        setError(typeof e === 'string' ? e : e?.message ?? 'Failed to create user.');
      } else {
        setSuccess(true);
        setTimeout(() => {
          setSuccess(false);
          setForm(group === 'tenants' ? { role: 'tenant' } : { role: creatableRoles[0] });
          setIsOwner(false);
          onClose(true);
        }, 1200);
      }
    });
  };

  return (
    <Dialog open={open} onOpenChange={() => onClose()}>
      <DialogContent className="bg-background border-border text-foreground max-w-lg">
        <DialogHeader>
          <DialogTitle>Create New User</DialogTitle>
          <DialogDescription className="text-muted-foreground">
            The user will receive an email invite or can log in with a temporary password.
          </DialogDescription>
        </DialogHeader>

        {success ? (
          <div className="py-8 flex flex-col items-center gap-3 text-emerald-400">
            <UserCheck className="h-10 w-10" />
            <p className="font-medium">User created successfully!</p>
          </div>
        ) : (
          <div className="space-y-4 py-2">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5 md:col-span-2">
                <label className="text-xs font-medium text-muted-foreground">Full Name</label>
                <Input
                  value={form.full_name ?? ''}
                  onChange={(e) => set('full_name', e.target.value)}
                  placeholder="Abebe Girma"
                  className="h-9 bg-background border-border focus-visible:ring-primary"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-muted-foreground">Phone Number</label>
                <Input
                  value={form.phone_number ?? ''}
                  onChange={(e) => set('phone_number', e.target.value)}
                  placeholder="+251912345678"
                  className="h-9 bg-background border-border focus-visible:ring-primary"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-muted-foreground">Email Address</label>
                <Input
                  value={form.email ?? ''}
                  onChange={(e) => set('email', e.target.value)}
                  type="email"
                  placeholder="user@example.com"
                  className="h-9 bg-background border-border focus-visible:ring-primary"
                />
              </div>
              {group === 'tenants' ? (
                <div className="flex items-center justify-between rounded-md border border-border h-9 px-3">
                  <label htmlFor="create-user-is-owner" className="text-sm text-foreground">
                    Property owner
                  </label>
                  <Switch id="create-user-is-owner" checked={isOwner} onCheckedChange={setIsOwner} />
                </div>
              ) : (
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground">Role</label>
                  <Select
                    value={form.role ?? ''}
                    onValueChange={(v: string | null) => v && set('role', v)}
                  >
                    <SelectTrigger className="h-9 bg-background border-border text-foreground">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent className="bg-background border-border text-foreground">
                      {creatableRoles.map((r) => (
                        <SelectItem key={r} value={r} className="focus:bg-muted focus:text-foreground">
                          {ROLE_LABELS[r]}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}

              {form.role === 'subcity_admin' && (
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground">Assign Sub-City</label>
                  <Select
                    value={form.sub_city_id ?? ''}
                    onValueChange={(v: string | null) => v && set('sub_city_id', v)}
                  >
                    <SelectTrigger className="h-9 bg-background border-border text-foreground">
                      <SelectValue placeholder="Select sub-city..." />
                    </SelectTrigger>
                    <SelectContent className="bg-background border-border text-foreground">
                      {subCities.map((sc) => (
                        <SelectItem key={sc.id} value={sc.id} className="focus:bg-muted focus:text-foreground">
                          {sc.city.name} → {sc.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
              {['city_admin', 'city_finance', 'call_center_agent'].includes(form.role ?? '') && (
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground">Assign City</label>
                  <Select
                    value={form.city_id ?? ''}
                    onValueChange={(v: string | null) => v && set('city_id', v)}
                  >
                    <SelectTrigger className="h-9 bg-background border-border text-foreground">
                      <SelectValue placeholder="Select city..." />
                    </SelectTrigger>
                    <SelectContent className="bg-background border-border text-foreground">
                      {cities.map((c) => (
                        <SelectItem key={c.id} value={c.id} className="focus:bg-muted focus:text-foreground">
                          {c.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>

            <div className="border border-border rounded-lg p-4 space-y-3">
              <div className="flex items-center gap-3">
                <button
                  onClick={() => setUseInvite(true)}
                  className={`flex-1 text-sm py-2 rounded-md border transition-colors ${useInvite
                      ? 'bg-primary/10 border-primary/30 text-primary'
                      : 'bg-background border-border text-muted-foreground hover:border-muted-foreground'
                    }`}
                >
                  Email Invite
                </button>
                <button
                  onClick={() => setUseInvite(false)}
                  className={`flex-1 text-sm py-2 rounded-md border transition-colors ${!useInvite
                      ? 'bg-primary/10 border-primary/30 text-primary'
                      : 'bg-background border-border text-muted-foreground hover:border-muted-foreground'
                    }`}
                >
                  Set Temp Password
                </button>
              </div>
              {!useInvite && (
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground">Temporary Password</label>
                  <Input
                    value={form.temp_password ?? ''}
                    onChange={(e) => set('temp_password', e.target.value)}
                    type="password"
                    placeholder="Min. 8 characters"
                    className="h-9 bg-background border-border focus-visible:ring-primary"
                  />
                </div>
              )}
            </div>

            {error && <p className="text-sm text-red-400">{error as any}</p>}
          </div>
        )}

        {!success && (
          <DialogFooter>
            <Button variant="ghost" onClick={() => onClose()} className="text-muted-foreground h-9">
              Cancel
            </Button>
            <Button
              onClick={handleSubmit}
              disabled={loading}
              className="bg-indigo-600 hover:bg-indigo-700 text-white"
            >
              {loading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
              {loading ? 'Creating...' : 'Create User'}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Edit User Modal
// ---------------------------------------------------------------------------

function EditUserModal({
  user,
  open,
  onClose,
}: {
  user: UserListItem | null;
  open: boolean;
  onClose: (refreshed?: boolean) => void;
}) {
  const [form, setForm] = useState({ full_name: user?.full_name ?? '', phone_number: user?.phone_number ?? '' });
  const [loading, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  // update form when user changes
  React.useEffect(() => {
    if (user) setForm({ full_name: user.full_name, phone_number: user.phone_number });
  }, [user]);

  const handleSubmit = () => {
    if (!form.full_name || !form.phone_number) {
      setError('Name and phone are required.');
      return;
    }
    if (!user) return;
    
    setError(null);
    startTransition(async () => {
      const res = await updateUserProfile(user.id, form);
      if (res.error) {
        const e = res.error as any;
        setError(typeof e === 'string' ? e : e?.message ?? 'Failed to update user.');
      } else {
        onClose(true);
      }
    });
  };

  return (
    <Dialog open={open} onOpenChange={() => onClose()}>
      <DialogContent className="bg-background border-border text-foreground">
        <DialogHeader>
          <DialogTitle>Edit User Profile</DialogTitle>
          <DialogDescription>Update the basic information for this user.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-2">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Full Name</label>
            <Input
              value={form.full_name}
              onChange={(e) => setForm(f => ({ ...f, full_name: e.target.value }))}
              placeholder="Abebe Girma"
              className="bg-background border-border focus-visible:ring-primary"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Phone Number</label>
            <Input
              value={form.phone_number}
              onChange={(e) => setForm(f => ({ ...f, phone_number: e.target.value }))}
              placeholder="+251912345678"
              className="bg-background border-border focus-visible:ring-primary"
            />
          </div>
          {error && <p className="text-sm text-red-400">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onClose()} disabled={loading} className="text-muted-foreground">Cancel</Button>
          <Button onClick={handleSubmit} disabled={loading} className="bg-indigo-600 hover:bg-indigo-700 text-white">
            {loading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null}
            Save Changes
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Main UserManager Component
// ---------------------------------------------------------------------------

export function UserManager({
  initialUsers,
  total,
  actorRole,
  subCities,
  cities,
  tabs,
  group = 'administrative',
}: {
  initialUsers: UserListItem[];
  total: number;
  actorRole: PortalRole;
  subCities: { id: string; name: string; city: { name: string } }[];
  cities: { id: string; name: string }[];
  tabs?: React.ReactNode;
  group?: 'administrative' | 'tenants';
}) {
  const router = useRouter();

  const displayUsers = useMemo(() => {
    if (actorRole === 'subcity_admin') {
      return initialUsers.filter((u) => u.role !== 'super_admin');
    }
    return initialUsers;
  }, [initialUsers, actorRole]);

  const [users, setUsers] = useState(displayUsers);

  React.useEffect(() => {
    setUsers(displayUsers);
  }, [displayUsers]);

  const [createOpen, setCreateOpen] = useState(false);
  const [editTarget, setEditTarget] = useState<UserListItem | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<UserListItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [actionLoading, startAction] = useTransition();
  const [actionError, setActionError] = useState<string | null>(null);

  const handleToggleStatus = (user: UserListItem) => {
    setActionError(null);
    setBusyId(user.id);
    startAction(async () => {
      const fn = user.deleted_at ? reactivateUser : deactivateUser;
      const res = await fn(user.id);
      setBusyId(null);
      if (res.error) {
        const e = res.error as any;
        setActionError(typeof e === 'string' ? e : e?.message ?? 'Action failed.');
      } else {
        router.refresh();
      }
    });
  };

  const handleDelete = () => {
    if (!deleteTarget) return;
    setActionError(null);
    setDeleting(true);
    startAction(async () => {
      const res = await deleteUserProfile(deleteTarget.id);
      setDeleting(false);
      if (res.error) {
        const e = res.error as any;
        setActionError(typeof e === 'string' ? e : e?.message ?? 'Delete failed.');
      } else {
        setDeleteTarget(null);
        router.refresh();
      }
    });
  };

  const columns: ColumnDef<UserListItem>[] = React.useMemo(() => [
    {
      accessorKey: 'full_name',
      header: 'User',
      cell: ({ row }) => {
        const user = row.original;
        return (
          <div className="flex items-center gap-3">
            <div className="h-9 w-9 rounded-full bg-muted flex items-center justify-center text-foreground font-medium text-sm shrink-0">
              {user.full_name.charAt(0).toUpperCase()}
            </div>
            <div>
              <p className="text-sm font-medium text-foreground">{user.full_name}</p>
              <p className="text-xs text-muted-foreground font-mono">{user.phone_number}</p>
            </div>
          </div>
        );
      },
    },
    {
      accessorKey: 'role',
      header: 'Role',
      cell: ({ row }) => {
        const user = row.original;
        return (
          <div className="flex items-center gap-1.5">
            <Badge
              variant="outline"
              className={`text-xs ${ROLE_COLORS[user.role] ?? ROLE_COLORS.tenant}`}
            >
              {ROLE_LABELS[user.role] ?? user.role}
            </Badge>
            {/* Owning/listing is a capability layered on top of `tenant`, not a
                distinct role — surface it as a badge so it isn't lost from view. */}
            {user.is_owner && (
              <Badge variant="outline" className={`text-xs ${ROLE_COLORS.direct_owner}`}>
                {ROLE_LABELS.direct_owner}
              </Badge>
            )}
          </div>
        );
      },
    },
    {
      id: 'jurisdiction',
      header: 'Jurisdiction',
      cell: ({ row }) => {
        const user = row.original;
        return (
          <span className="text-sm text-muted-foreground">
            {user.subcity_admin
              ? `${user.subcity_admin.assigned_sub_city.city.name} / ${user.subcity_admin.assigned_sub_city.name}`
              : user.city_admin
              ? `${user.city_admin.assigned_city.name}`
              : user.city_finance
              ? `${user.city_finance.assigned_city.name}`
              : '—'}
          </span>
        );
      },
    },
    {
      accessorKey: 'identity_verification_status',
      header: 'Identity',
      cell: ({ row }) => {
        const user = row.original;
        return (
          <Badge
            variant="outline"
            className={`text-xs capitalize ${
              VERIFICATION_COLORS[user.identity_verification_status] ??
              VERIFICATION_COLORS.unverified
            }`}
          >
            {user.identity_verification_status === 'verified' ? (
              <ShieldCheck className="h-3 w-3 mr-1" />
            ) : (
              <ShieldAlert className="h-3 w-3 mr-1" />
            )}
            {user.identity_verification_status}
          </Badge>
        );
      },
    },
    {
      accessorKey: 'status',
      header: 'Status',
      cell: ({ row }) => {
        const user = row.original;
        return (
          <Badge
            variant="outline"
            className={
              user.deleted_at
                ? 'bg-red-500/10 text-red-400 border-red-500/20 text-xs'
                : 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20 text-xs'
            }
          >
            {user.deleted_at ? 'Deactivated' : 'Active'}
          </Badge>
        );
      },
    },
    {
      id: 'actions',
      header: () => <div className="text-right">Actions</div>,
      cell: ({ row }) => {
        const user = row.original;
        return (
          <div className="flex items-center justify-end">
            <DropdownMenu>
              <DropdownMenuTrigger
                disabled={busyId === user.id}
                className="inline-flex h-8 w-8 items-center justify-center rounded-md text-muted-foreground hover:bg-muted hover:text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 disabled:opacity-50"
              >
                {busyId === user.id ? <Loader2 className="h-4 w-4 animate-spin" /> : <MoreHorizontal className="h-4 w-4" />}
                <span className="sr-only">Open menu</span>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-44 bg-background border-border text-foreground">
                <DropdownMenuGroup>
                  <DropdownMenuLabel>Actions</DropdownMenuLabel>
                  <DropdownMenuSeparator className="bg-muted" />
                  <DropdownMenuItem
                    onClick={() => setEditTarget(user)}
                    className="cursor-pointer focus:bg-muted"
                  >
                    <Pencil className="mr-2 h-4 w-4" /> Edit
                  </DropdownMenuItem>
                  <DropdownMenuItem
                    onClick={() => router.push(`/dashboard/users/${user.id}`)}
                    className="cursor-pointer focus:bg-muted"
                  >
                    <ExternalLink className="mr-2 h-4 w-4" /> Detail
                  </DropdownMenuItem>
                  
                  {!user.deleted_at ? (
                    <DropdownMenuItem
                      onClick={() => handleToggleStatus(user)}
                      className="cursor-pointer text-amber-500 focus:bg-amber-500/10 focus:text-amber-400"
                    >
                      <Snowflake className="mr-2 h-4 w-4" /> Deactivate
                    </DropdownMenuItem>
                  ) : (
                    <DropdownMenuItem
                      onClick={() => handleToggleStatus(user)}
                      className="cursor-pointer text-emerald-500 focus:bg-emerald-500/10 focus:text-emerald-400"
                    >
                      <CheckCircle2 className="mr-2 h-4 w-4" /> Reactivate
                    </DropdownMenuItem>
                  )}
                  
                  <DropdownMenuSeparator className="bg-muted" />
                  <DropdownMenuItem
                    onClick={() => { setActionError(null); setDeleteTarget(user); }}
                    className="cursor-pointer text-red-500 focus:bg-red-500/10 focus:text-red-400"
                  >
                    <Trash2 className="mr-2 h-4 w-4" /> Delete
                  </DropdownMenuItem>
                </DropdownMenuGroup>
              </DropdownMenuContent>
            </DropdownMenu>
          </div>
        );
      },
    },
  ], [handleToggleStatus, busyId, router]);


  return (
    <div className="space-y-6">
      <UserTabs actorRole={actorRole} />
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">User Management</h1>
          <p className="text-sm text-muted-foreground">
            {total} total users · manage roles, verification, and access.
          </p>
        </div>
        <Button
          onClick={() => setCreateOpen(true)}
          className="bg-indigo-600 hover:bg-indigo-700 text-white shrink-0"
        >
          <Plus className="mr-2 h-4 w-4" /> New User
        </Button>
      </div>

      {actionError && (
        <div className="bg-red-500/10 border border-red-500/20 rounded-md px-4 py-3 text-sm text-red-400">
          {actionError}
        </div>
      )}

      {/* Table */}
      <DataTable
        columns={columns}
        data={users}
        searchKey="full_name"
        searchPlaceholder="Search by name..."
      />

      <CreateUserModal
        open={createOpen}
        onClose={(refreshed) => {
          setCreateOpen(false);
          if (refreshed) router.refresh();
        }}
        actorRole={actorRole}
        subCities={subCities}
        cities={cities}
        group={group}
      />

      <EditUserModal
        user={editTarget}
        open={!!editTarget}
        onClose={(refreshed) => {
          setEditTarget(null);
          if (refreshed) router.refresh();
        }}
      />

      {/* Delete confirmation dialog */}
      <Dialog open={!!deleteTarget} onOpenChange={(v) => { if (!v && !deleting) { setDeleteTarget(null); setActionError(null); } }}>
        <DialogContent className="max-w-md bg-background border-border text-foreground">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-500">
              <Trash2 className="h-4 w-4" /> Delete User
            </DialogTitle>
            <DialogDescription className="text-muted-foreground">
              Are you sure you want to delete{' '}
              <span className="font-medium text-foreground">{deleteTarget?.full_name}</span>?
            </DialogDescription>
          </DialogHeader>
          <div className="rounded-lg border border-amber-500/20 bg-amber-500/10 p-3 text-sm text-amber-500">
            If this user has dependent records (like listings or showings), their account will be <span className="font-medium">soft-deleted</span> (kept for history) instead of permanently removed.
          </div>
          {actionError && (
            <p className="text-sm text-red-500">{actionError}</p>
          )}
          <DialogFooter className="gap-2">
            <Button variant="ghost" onClick={() => { setDeleteTarget(null); setActionError(null); }} disabled={deleting} className="text-muted-foreground">Cancel</Button>
            <Button className="bg-red-600 hover:bg-red-700 text-white" onClick={handleDelete} disabled={deleting}>
              {deleting && <Loader2 className="mr-1.5 h-4 w-4 animate-spin" />}
              Delete User
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

