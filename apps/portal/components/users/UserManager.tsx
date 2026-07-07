'use client';

import React, { useState, useTransition, useCallback } from 'react';
import { useRouter, useSearchParams, usePathname } from 'next/navigation';
import Link from 'next/link';
import {
  createUser,
  updateUserRole,
  deactivateUser,
  reactivateUser,
  type UserListItem,
  type CreateUserInput,
  type PortalRole,
} from '@Gezalink/api';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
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
  Plus,
  Search,
  ExternalLink,
  UserCheck,
  UserX,
  ShieldCheck,
  ShieldAlert,
  Loader2,
} from 'lucide-react';

// ---------------------------------------------------------------------------
// Helpers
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

const VERIFICATION_COLORS: Record<string, string> = {
  verified: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
  pending: 'bg-amber-500/10 text-amber-400 border-amber-500/20',
  unverified: 'bg-zinc-500/10 text-zinc-400 border-zinc-500/20',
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
}: {
  open: boolean;
  onClose: (refreshed?: boolean) => void;
  actorRole: PortalRole;
  subCities: { id: string; name: string; city: { name: string } }[];
  cities: { id: string; name: string }[];
}) {
  const [form, setForm] = useState<Partial<CreateUserInput>>({ role: 'subcity_admin' });
  const [useInvite, setUseInvite] = useState(true);
  const [loading, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  const creatableRoles: PortalRole[] =
    actorRole === 'super_admin'
      ? ['super_admin', 'city_admin', 'subcity_admin']
      : ['subcity_admin'];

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
    if (form.role === 'city_admin' && !form.city_id) {
      setError('City assignment is required for City Admin.');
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
        role: form.role as PortalRole,
        sub_city_id: form.sub_city_id,
        city_id: form.city_id,
        temp_password: useInvite ? undefined : form.temp_password,
      });
      if (res.error) {
        setError(res.error as any);
      } else {
        setSuccess(true);
        setTimeout(() => {
          setSuccess(false);
          setForm({ role: 'subcity_admin' });
          onClose(true);
        }, 1200);
      }
    });
  };

  return (
    <Dialog open={open} onOpenChange={() => onClose()}>
      <DialogContent className="bg-zinc-950 border-zinc-800 text-zinc-100 max-w-lg">
        <DialogHeader>
          <DialogTitle>Create New User</DialogTitle>
          <DialogDescription className="text-zinc-400">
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
            <div className="grid grid-cols-2 gap-4">
              <div className="space-y-1.5 col-span-2">
                <label className="text-xs font-medium text-zinc-400">Full Name</label>
                <Input
                  value={form.full_name ?? ''}
                  onChange={(e) => set('full_name', e.target.value)}
                  placeholder="Abebe Girma"
                  className="bg-zinc-900 border-zinc-800 focus-visible:ring-indigo-500"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-400">Phone Number</label>
                <Input
                  value={form.phone_number ?? ''}
                  onChange={(e) => set('phone_number', e.target.value)}
                  placeholder="+251912345678"
                  className="bg-zinc-900 border-zinc-800 focus-visible:ring-indigo-500"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-400">Email Address</label>
                <Input
                  value={form.email ?? ''}
                  onChange={(e) => set('email', e.target.value)}
                  type="email"
                  placeholder="user@example.com"
                  className="bg-zinc-900 border-zinc-800 focus-visible:ring-indigo-500"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-zinc-400">Role</label>
                <Select
                  value={form.role ?? ''}
                  onValueChange={(v: string | null) => v && set('role', v)}
                >
                  <SelectTrigger className="bg-zinc-900 border-zinc-800 text-zinc-100">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent className="bg-zinc-900 border-zinc-800 text-zinc-100">
                    {creatableRoles.map((r) => (
                      <SelectItem key={r} value={r} className="focus:bg-zinc-800 focus:text-zinc-100">
                        {ROLE_LABELS[r]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              {form.role === 'subcity_admin' && (
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-400">Assign Sub-City</label>
                  <Select
                    value={form.sub_city_id ?? ''}
                    onValueChange={(v: string | null) => v && set('sub_city_id', v)}
                  >
                    <SelectTrigger className="bg-zinc-900 border-zinc-800 text-zinc-100">
                      <SelectValue placeholder="Select sub-city..." />
                    </SelectTrigger>
                    <SelectContent className="bg-zinc-900 border-zinc-800 text-zinc-100">
                      {subCities.map((sc) => (
                        <SelectItem key={sc.id} value={sc.id} className="focus:bg-zinc-800 focus:text-zinc-100">
                          {sc.city.name} → {sc.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
              {form.role === 'city_admin' && (
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-400">Assign City</label>
                  <Select
                    value={form.city_id ?? ''}
                    onValueChange={(v: string | null) => v && set('city_id', v)}
                  >
                    <SelectTrigger className="bg-zinc-900 border-zinc-800 text-zinc-100">
                      <SelectValue placeholder="Select city..." />
                    </SelectTrigger>
                    <SelectContent className="bg-zinc-900 border-zinc-800 text-zinc-100">
                      {cities.map((c) => (
                        <SelectItem key={c.id} value={c.id} className="focus:bg-zinc-800 focus:text-zinc-100">
                          {c.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>

            <div className="border border-zinc-800 rounded-lg p-4 space-y-3">
              <div className="flex items-center gap-3">
                <button
                  onClick={() => setUseInvite(true)}
                  className={`flex-1 text-sm py-2 rounded-md border transition-colors ${useInvite
                      ? 'bg-indigo-500/10 border-indigo-500/30 text-indigo-400'
                      : 'bg-zinc-900 border-zinc-800 text-zinc-500 hover:border-zinc-600'
                    }`}
                >
                  Email Invite
                </button>
                <button
                  onClick={() => setUseInvite(false)}
                  className={`flex-1 text-sm py-2 rounded-md border transition-colors ${!useInvite
                      ? 'bg-indigo-500/10 border-indigo-500/30 text-indigo-400'
                      : 'bg-zinc-900 border-zinc-800 text-zinc-500 hover:border-zinc-600'
                    }`}
                >
                  Set Temp Password
                </button>
              </div>
              {!useInvite && (
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-zinc-400">Temporary Password</label>
                  <Input
                    value={form.temp_password ?? ''}
                    onChange={(e) => set('temp_password', e.target.value)}
                    type="password"
                    placeholder="Min. 8 characters"
                    className="bg-zinc-900 border-zinc-800 focus-visible:ring-indigo-500"
                  />
                </div>
              )}
            </div>

            {error && <p className="text-sm text-red-400">{error as any}</p>}
          </div>
        )}

        {!success && (
          <DialogFooter>
            <Button variant="ghost" onClick={() => onClose()} className="text-zinc-400">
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
// Main UserManager Component
// ---------------------------------------------------------------------------

export function UserManager({
  initialUsers,
  total,
  actorRole,
  subCities,
}: {
  initialUsers: UserListItem[];
  total: number;
  actorRole: PortalRole;
  subCities: { id: string; name: string; city: { name: string } }[];
  cities: { id: string; name: string }[];
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();

  const [users, setUsers] = useState(initialUsers);
  const [createOpen, setCreateOpen] = useState(false);
  const [actionLoading, startAction] = useTransition();
  const [actionError, setActionError] = useState<string | null>(null);

  const currentSearch = searchParams.get('search') ?? '';
  const currentRole = searchParams.get('role') ?? '';

  const updateFilter = useCallback(
    (key: string, value: string) => {
      const params = new URLSearchParams(searchParams.toString());
      if (value) params.set(key, value);
      else params.delete(key);
      params.delete('page');
      router.push(`${pathname}?${params.toString()}`);
    },
    [pathname, router, searchParams]
  );

  const handleDeactivate = (user: UserListItem) => {
    setActionError(null);
    startAction(async () => {
      const fn = user.deleted_at ? reactivateUser : deactivateUser;
      const res = await fn(user.id);
      if (res.error) {
        setActionError(res.error as any);
      } else {
        setUsers((prev) =>
          prev.map((u) =>
            u.id === user.id
              ? { ...u, deleted_at: user.deleted_at ? null : new Date() }
              : u
          )
        );
      }
    });
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-100">User Management</h1>
          <p className="text-sm text-zinc-400">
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

      {/* Filters */}
      <div className="flex flex-col sm:flex-row gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-zinc-500" />
          <Input
            defaultValue={currentSearch}
            onChange={(e) => updateFilter('search', e.target.value)}
            placeholder="Search by name or phone..."
            className="pl-9 bg-zinc-900 border-zinc-800 text-zinc-200"
          />
        </div>
        <Select value={currentRole ?? ''} onValueChange={(v: string | null) => updateFilter('role', v === '__all__' || !v ? '' : v)}>
          <SelectTrigger className="w-48 bg-zinc-900 border-zinc-800 text-zinc-100">
            <SelectValue placeholder="All roles" />
          </SelectTrigger>
          <SelectContent className="bg-zinc-900 border-zinc-800 text-zinc-100">
            <SelectItem value="__all__" className="focus:bg-zinc-800 focus:text-zinc-100">All Roles</SelectItem>
            {Object.entries(ROLE_LABELS).map(([v, l]) => (
              <SelectItem key={v} value={v} className="focus:bg-zinc-800 focus:text-zinc-100">
                {l}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {actionError && (
        <div className="bg-red-500/10 border border-red-500/20 rounded-md px-4 py-3 text-sm text-red-400">
          {actionError}
        </div>
      )}

      {/* Table */}
      <Card className="bg-zinc-900 border-zinc-800 shadow-none">
        <CardContent className="p-0">
          <Table>
            <TableHeader className="border-zinc-800">
              <TableRow className="border-zinc-800 hover:bg-transparent">
                <TableHead className="text-zinc-400 font-medium pl-6">User</TableHead>
                <TableHead className="text-zinc-400 font-medium">Role</TableHead>
                <TableHead className="text-zinc-400 font-medium">Jurisdiction</TableHead>
                <TableHead className="text-zinc-400 font-medium">Identity</TableHead>
                <TableHead className="text-zinc-400 font-medium">Status</TableHead>
                <TableHead className="text-zinc-400 font-medium text-right pr-6">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.length === 0 ? (
                <TableRow className="border-zinc-800">
                  <TableCell colSpan={6} className="text-center py-12 text-zinc-500">
                    No users found.
                  </TableCell>
                </TableRow>
              ) : (
                users.map((user) => (
                  <TableRow
                    key={user.id}
                    className="border-zinc-800 hover:bg-zinc-800/40 transition-colors group"
                  >
                    <TableCell className="pl-6">
                      <div className="flex items-center gap-3">
                        <div className="h-9 w-9 rounded-full bg-zinc-800 flex items-center justify-center text-zinc-300 font-medium text-sm shrink-0">
                          {user.full_name.charAt(0).toUpperCase()}
                        </div>
                        <div>
                          <p className="text-sm font-medium text-zinc-200">{user.full_name}</p>
                          <p className="text-xs text-zinc-500">{user.phone_number}</p>
                        </div>
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant="outline"
                        className={`text-xs ${ROLE_COLORS[user.role] ?? ROLE_COLORS.tenant}`}
                      >
                        {ROLE_LABELS[user.role] ?? user.role}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-sm text-zinc-400">
                      {user.subcity_admin
                        ? `${user.subcity_admin.assigned_sub_city.city.name} / ${user.subcity_admin.assigned_sub_city.name}`
                        : user.city_admin
                        ? `${user.city_admin.assigned_city.name}`
                        : '—'}
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant="outline"
                        className={`text-xs ${VERIFICATION_COLORS[user.identity_verification_status] ??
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
                    </TableCell>
                    <TableCell>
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
                    </TableCell>
                    <TableCell className="text-right pr-6">
                      <div className="flex items-center justify-end gap-2 opacity-0 group-hover:opacity-100 transition-opacity">
                        <Link href={`/dashboard/users/${user.id}`}>
                          <Button
                            variant="ghost"
                            size="icon"
                            className="h-8 w-8 text-zinc-400 hover:text-indigo-400 hover:bg-indigo-400/10"
                          >
                            <ExternalLink className="h-4 w-4" />
                          </Button>
                        </Link>
                        <Button
                          variant="ghost"
                          size="icon"
                          disabled={actionLoading}
                          onClick={() => handleDeactivate(user)}
                          className={`h-8 w-8 ${user.deleted_at
                              ? 'text-zinc-400 hover:text-emerald-400 hover:bg-emerald-400/10'
                              : 'text-zinc-400 hover:text-red-400 hover:bg-red-400/10'
                            }`}
                        >
                          {user.deleted_at ? (
                            <UserCheck className="h-4 w-4" />
                          ) : (
                            <UserX className="h-4 w-4" />
                          )}
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
      <CreateUserModal
        open={createOpen}
        onClose={(refreshed) => {
          setCreateOpen(false);
          if (refreshed) router.refresh();
        }}
        actorRole={actorRole}
        subCities={subCities}
        cities={cities}
      />
    </div>
  );
}
