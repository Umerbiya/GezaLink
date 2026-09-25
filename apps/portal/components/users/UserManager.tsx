'use client';

import React, { useState, useTransition, useMemo, useEffect } from 'react';
import { useRouter, useSearchParams, usePathname } from 'next/navigation';
import {
  createUser,
  deactivateUser,
  reactivateUser,
  updateUserProfile,
  updateUserCredentials,
  getUserDetail,
  deleteUserProfile,
  errorMessage,
  type UserListItem,
  type CreateUserInput,
  type PortalRole,
  type UserStats,
} from '@Gezalink/api';

import { UserTabs } from './UserTabs';
import { RoleBadge, StatusBadge, VerificationBadge, UserAvatar, ROLE_LABELS, formatDateShort } from './user-meta';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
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
import { StatTile } from '@/components/ui/stat-tile';
import { ColumnDef } from '@tanstack/react-table';
import {
  Plus,
  Search,
  ExternalLink,
  UserCheck,
  Loader2,
  MoreHorizontal,
  Pencil,
  Trash2,
  Snowflake,
  CheckCircle2,
  Users,
  ShieldCheck,
  ShieldAlert,
  UserX,
  X,
  SearchX,
} from 'lucide-react';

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
        ? ['subcity_admin', 'city_finance', 'call_center_agent', 'advisor']
        : actorRole === 'subcity_admin'
          ? ['advisor']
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

  const resetForm = () => {
    setForm(group === 'tenants' ? { role: 'tenant' } : { role: creatableRoles[0] });
    setIsOwner(false);
    setUseInvite(true);
    setError(null);
  };

  const handleSubmit = () => {
    if (!form.full_name || !form.phone_number || !form.email || !form.role) {
      setError('All fields are required.');
      return;
    }
    if (['subcity_admin', 'advisor'].includes(form.role ?? '') && !form.sub_city_id) {
      setError(`Sub-city assignment is required for ${ROLE_LABELS[form.role!]}.`);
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
        setError(errorMessage(res.error));
      } else {
        setSuccess(true);
        setTimeout(() => {
          setSuccess(false);
          resetForm();
          onClose(true);
        }, 1100);
      }
    });
  };

  return (
    <Dialog
      open={open}
      onOpenChange={(v) => {
        if (!v) {
          onClose();
          resetForm();
        }
      }}
    >
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>New user</DialogTitle>
          <DialogDescription>
            They&apos;ll get an email invite, or you can set a temporary password below.
          </DialogDescription>
        </DialogHeader>

        {success ? (
          <div className="py-10 flex flex-col items-center gap-3 text-emerald-500">
            <div className="flex h-14 w-14 items-center justify-center rounded-full bg-emerald-500/10">
              <UserCheck className="h-7 w-7" />
            </div>
            <p className="font-medium text-foreground">User created</p>
          </div>
        ) : (
          <div className="space-y-5 py-1">
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-1.5 md:col-span-2">
                <label className="text-xs font-medium text-muted-foreground">Full name</label>
                <Input
                  value={form.full_name ?? ''}
                  onChange={(e) => set('full_name', e.target.value)}
                  placeholder="Abebe Girma"
                  className="h-9"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-muted-foreground">Phone number</label>
                <Input
                  value={form.phone_number ?? ''}
                  onChange={(e) => set('phone_number', e.target.value)}
                  placeholder="+251912345678"
                  className="h-9"
                />
              </div>
              <div className="space-y-1.5">
                <label className="text-xs font-medium text-muted-foreground">Email address</label>
                <Input
                  value={form.email ?? ''}
                  onChange={(e) => set('email', e.target.value)}
                  type="email"
                  placeholder="user@example.com"
                  className="h-9"
                />
              </div>
              {group === 'tenants' ? (
                <div className="flex items-center justify-between rounded-lg border border-border h-9 px-3 md:col-span-2">
                  <label htmlFor="create-user-is-owner" className="text-sm text-foreground">
                    Also lists property (owner)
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
                    <SelectTrigger className="h-9 w-full">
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
              )}

              {['subcity_admin', 'advisor'].includes(form.role ?? '') && (
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground">Assign sub-city</label>
                  <Select
                    value={form.sub_city_id ?? ''}
                    onValueChange={(v: string | null) => v && set('sub_city_id', v)}
                  >
                    <SelectTrigger className="h-9 w-full">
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
              {['city_admin', 'city_finance', 'call_center_agent'].includes(form.role ?? '') && (
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground">Assign city</label>
                  <Select
                    value={form.city_id ?? ''}
                    onValueChange={(v: string | null) => v && set('city_id', v)}
                  >
                    <SelectTrigger className="h-9 w-full">
                      <SelectValue placeholder="Select city..." />
                    </SelectTrigger>
                    <SelectContent>
                      {cities.map((c) => (
                        <SelectItem key={c.id} value={c.id}>
                          {c.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}
            </div>

            <div className="rounded-lg border border-border p-3.5 space-y-3">
              <div className="flex items-center gap-2 rounded-md bg-muted/50 p-1">
                <button
                  type="button"
                  onClick={() => setUseInvite(true)}
                  className={`flex-1 text-sm py-1.5 rounded-[calc(var(--radius-md)-2px)] font-medium transition-colors ${useInvite ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
                    }`}
                >
                  Email invite
                </button>
                <button
                  type="button"
                  onClick={() => setUseInvite(false)}
                  className={`flex-1 text-sm py-1.5 rounded-[calc(var(--radius-md)-2px)] font-medium transition-colors ${!useInvite ? 'bg-background text-foreground shadow-sm' : 'text-muted-foreground hover:text-foreground'
                    }`}
                >
                  Temporary password
                </button>
              </div>
              {!useInvite && (
                <div className="space-y-1.5">
                  <label className="text-xs font-medium text-muted-foreground">Temporary password</label>
                  <Input
                    value={form.temp_password ?? ''}
                    onChange={(e) => set('temp_password', e.target.value)}
                    type="password"
                    placeholder="Min. 8 characters"
                    className="h-9"
                  />
                </div>
              )}
            </div>

            {error && (
              <p className="text-sm text-destructive rounded-md bg-destructive/10 px-3 py-2">{error}</p>
            )}
          </div>
        )}

        {!success && (
          <DialogFooter>
            <Button variant="ghost" onClick={() => { onClose(); resetForm(); }}>
              Cancel
            </Button>
            <Button onClick={handleSubmit} disabled={loading}>
              {loading && <Loader2 className="h-4 w-4 animate-spin" />}
              {loading ? 'Creating…' : 'Create user'}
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
  const [email, setEmail] = useState('');
  const [originalEmail, setOriginalEmail] = useState('');
  const [emailLoading, setEmailLoading] = useState(false);
  const [newPassword, setNewPassword] = useState('');
  const [loading, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!user) return;
    setForm({ full_name: user.full_name, phone_number: user.phone_number });
    setNewPassword('');
    setError(null);
    setEmail('');
    setOriginalEmail('');
    setEmailLoading(true);
    getUserDetail(user.id).then((res) => {
      if (res.data) {
        setEmail(res.data.profile.email ?? '');
        setOriginalEmail(res.data.profile.email ?? '');
      }
      setEmailLoading(false);
    });
  }, [user]);

  const handleSubmit = () => {
    if (!form.full_name || !form.phone_number) {
      setError('Name and phone are required.');
      return;
    }
    if (newPassword && newPassword.length < 8) {
      setError('Password must be at least 8 characters.');
      return;
    }
    if (!user) return;

    setError(null);
    startTransition(async () => {
      const res = await updateUserProfile(user.id, form);
      if (res.error) {
        setError(errorMessage(res.error));
        return;
      }

      const emailChanged = email.trim() && email.trim() !== originalEmail;
      if (emailChanged || newPassword) {
        const credRes = await updateUserCredentials(user.id, {
          email: emailChanged ? email.trim() : undefined,
          password: newPassword || undefined,
        });
        if (credRes.error) {
          setError(errorMessage(credRes.error));
          return;
        }
      }

      onClose(true);
    });
  };

  return (
    <Dialog open={open} onOpenChange={() => onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Edit profile</DialogTitle>
          <DialogDescription>Update this user&apos;s name, phone, email, or password.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4 py-1">
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Full name</label>
            <Input
              value={form.full_name}
              onChange={(e) => setForm((f) => ({ ...f, full_name: e.target.value }))}
              placeholder="Abebe Girma"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Phone number</label>
            <Input
              value={form.phone_number}
              onChange={(e) => setForm((f) => ({ ...f, phone_number: e.target.value }))}
              placeholder="+251912345678"
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Email address</label>
            <Input
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              type="email"
              placeholder={emailLoading ? 'Loading…' : 'user@example.com'}
              disabled={emailLoading}
            />
          </div>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">New password</label>
            <Input
              value={newPassword}
              onChange={(e) => setNewPassword(e.target.value)}
              type="password"
              placeholder="Leave blank to keep current password"
            />
          </div>
          {error && <p className="text-sm text-destructive rounded-md bg-destructive/10 px-3 py-2">{error}</p>}
        </div>
        <DialogFooter>
          <Button variant="ghost" onClick={() => onClose()} disabled={loading}>
            Cancel
          </Button>
          <Button onClick={handleSubmit} disabled={loading || emailLoading}>
            {loading && <Loader2 className="h-4 w-4 animate-spin" />}
            Save changes
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------------------------------------------------------------------------
// Stat tile — doubles as a one-click filter into the table below it.
// ---------------------------------------------------------------------------

// ---------------------------------------------------------------------------
// Main UserManager Component
// ---------------------------------------------------------------------------

const GROUP_META: Record<'administrative' | 'tenants', { title: string; description: string }> = {
  administrative: {
    title: 'Administrative users',
    description: 'Staff accounts — city/subcity admins, finance, intake agents, and advisors.',
  },
  tenants: {
    title: 'Tenants',
    description: 'End-user accounts. Owners are tenants who also list property.',
  },
};

export function UserManager({
  initialUsers,
  total,
  stats,
  actorRole,
  subCities,
  cities,
  group = 'administrative',
}: {
  initialUsers: UserListItem[];
  total: number;
  stats: UserStats;
  actorRole: PortalRole;
  subCities: { id: string; name: string; city: { name: string } }[];
  cities: { id: string; name: string }[];
  group?: 'administrative' | 'tenants';
}) {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const [isNavPending, startNav] = useTransition();

  const page = Number(searchParams.get('page') ?? '1') || 1;
  const pageSize = Number(searchParams.get('pageSize') ?? '20') || 20;
  const status = searchParams.get('status') ?? 'active';
  const verification = searchParams.get('verification') ?? '';
  const searchQuery = searchParams.get('search') ?? '';

  const [searchInput, setSearchInput] = useState(searchQuery);
  useEffect(() => setSearchInput(searchQuery), [searchQuery]);

  const updateParams = (patch: Record<string, string | null>, opts?: { resetPage?: boolean }) => {
    const params = new URLSearchParams(searchParams.toString());
    Object.entries(patch).forEach(([k, v]) => {
      if (v === null || v === '') params.delete(k);
      else params.set(k, v);
    });
    if (opts?.resetPage !== false) params.set('page', '1');
    startNav(() => {
      router.push(`${pathname}?${params.toString()}`, { scroll: false });
    });
  };

  // Debounce free-text search into the URL so every keystroke doesn't refetch.
  useEffect(() => {
    if (searchInput === searchQuery) return;
    const t = setTimeout(() => {
      updateParams({ search: searchInput || null });
    }, 350);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchInput]);

  const displayUsers = useMemo(() => {
    if (actorRole === 'subcity_admin') {
      return initialUsers.filter((u) => u.role !== 'super_admin');
    }
    return initialUsers;
  }, [initialUsers, actorRole]);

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
        setActionError(errorMessage(res.error));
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
        setActionError(errorMessage(res.error));
      } else {
        setDeleteTarget(null);
        router.refresh();
      }
    });
  };

  const hasActiveFilters = Boolean(searchQuery || verification || status !== 'active');
  const clearFilters = () => {
    setSearchInput('');
    updateParams({ search: null, status: null, verification: null });
  };

  const columns: ColumnDef<UserListItem>[] = React.useMemo(
    () => [
      {
        accessorKey: 'full_name',
        header: 'User',
        cell: ({ row }) => {
          const user = row.original;
          return (
            <div className="flex items-center gap-3">
              <UserAvatar id={user.id} name={user.full_name} size="sm" />
              <div className="min-w-0">
                <p className="text-sm font-medium text-foreground truncate">{user.full_name}</p>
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
            <div className="flex items-center gap-1.5 flex-wrap">
              <RoleBadge role={user.role} />
              {user.is_owner && <RoleBadge role="direct_owner" />}
            </div>
          );
        },
      },
      {
        id: 'jurisdiction',
        header: 'Jurisdiction',
        cell: ({ row }) => {
          const user = row.original;
          const label = user.subcity_admin
            ? `${user.subcity_admin.assigned_sub_city.city.name} / ${user.subcity_admin.assigned_sub_city.name}`
            : user.city_admin
              ? user.city_admin.assigned_city.name
              : user.city_finance
                ? user.city_finance.assigned_city.name
                : user.advisor
                  ? `${user.advisor.assigned_sub_city.city.name} / ${user.advisor.assigned_sub_city.name}`
                  : null;
          return <span className="text-sm text-muted-foreground">{label ?? '—'}</span>;
        },
      },
      {
        accessorKey: 'identity_verification_status',
        header: 'Identity',
        cell: ({ row }) => <VerificationBadge status={row.original.identity_verification_status} />,
      },
      {
        accessorKey: 'status',
        header: 'Status',
        cell: ({ row }) => <StatusBadge active={!row.original.deleted_at} />,
      },
      {
        accessorKey: 'created_at',
        header: 'Joined',
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground">{formatDateShort(row.original.created_at)}</span>
        ),
      },
      {
        id: 'actions',
        header: () => <div className="text-right">Actions</div>,
        cell: ({ row }) => {
          const user = row.original;
          return (
            <div className="flex items-center justify-end">
              <DropdownMenu>
                <DropdownMenuTrigger render={<Button variant="ghost" size="icon-sm" disabled={busyId === user.id} />}>
                  {busyId === user.id ? (
                    <Loader2 className="h-4 w-4 animate-spin" />
                  ) : (
                    <MoreHorizontal className="h-4 w-4" />
                  )}
                  <span className="sr-only">Open menu</span>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end" className="w-44">
                  <DropdownMenuGroup>
                    <DropdownMenuLabel>Actions</DropdownMenuLabel>
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onClick={() => router.push(`/admin/users/${user.id}`)}>
                      <ExternalLink className="mr-2 h-4 w-4" /> View detail
                    </DropdownMenuItem>
                    <DropdownMenuItem onClick={() => setEditTarget(user)}>
                      <Pencil className="mr-2 h-4 w-4" /> Edit
                    </DropdownMenuItem>

                    {!user.deleted_at ? (
                      <DropdownMenuItem
                        onClick={() => handleToggleStatus(user)}
                        className="text-amber-600 focus:bg-amber-500/10 focus:text-amber-600 dark:text-amber-400 dark:focus:text-amber-400 [&_svg]:text-amber-600 dark:[&_svg]:text-amber-400"
                      >
                        <Snowflake className="mr-2 h-4 w-4" /> Deactivate
                      </DropdownMenuItem>
                    ) : (
                      <DropdownMenuItem onClick={() => handleToggleStatus(user)}>
                        <CheckCircle2 className="mr-2 h-4 w-4" /> Reactivate
                      </DropdownMenuItem>
                    )}

                    <DropdownMenuSeparator />
                    <DropdownMenuItem
                      onClick={() => {
                        setActionError(null);
                        setDeleteTarget(user);
                      }}
                      variant="destructive"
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
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [busyId, router]
  );

  // A SubCity Admin only ever sees advisors here (buildScopedWhere), so the
  // generic "administrative users" framing would describe a list they can't see.
  const meta =
    group === 'administrative' && actorRole === 'subcity_admin'
      ? { title: 'Advisors', description: 'Advisor accounts assigned to your sub-city.' }
      : GROUP_META[group];

  return (
    <div className="space-y-6">
      <UserTabs actorRole={actorRole} />

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">{meta.title}</h1>
          <p className="text-sm text-muted-foreground">{meta.description}</p>
        </div>
        <Button onClick={() => setCreateOpen(true)} className="shrink-0">
          <Plus className="h-4 w-4" /> New user
        </Button>
      </div>

      {/* Stat tiles — click to filter the table below */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <StatTile
          label="Total accounts"
          value={stats.total}
          icon={Users}
          tone="neutral"
          active={status === 'all' && !verification}
          onClick={() => updateParams({ status: 'all', verification: null })}
        />
        <StatTile
          label="Verified"
          value={stats.verified}
          icon={ShieldCheck}
          tone="emerald"
          active={verification === 'verified'}
          onClick={() => updateParams({ status: 'all', verification: 'verified' })}
        />
        <StatTile
          label="Pending verification"
          value={stats.pending}
          icon={ShieldAlert}
          tone="amber"
          active={verification === 'pending'}
          onClick={() => updateParams({ status: 'all', verification: 'pending' })}
        />
        <StatTile
          label="Deactivated"
          value={stats.deactivated}
          icon={UserX}
          tone="red"
          active={status === 'deactivated'}
          onClick={() => updateParams({ status: 'deactivated', verification: null })}
        />
      </div>

      {actionError && (
        <div className="bg-destructive/10 border border-destructive/20 rounded-lg px-4 py-3 text-sm text-destructive">
          {actionError}
        </div>
      )}

      {/* Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-sm">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Search by name or phone…"
            className="pl-9 h-9"
          />
        </div>
        <div className="flex items-center gap-2">
          <Select
            value={status}
            onValueChange={(v: string | null) => v && updateParams({ status: v === 'active' ? null : v })}
          >
            <SelectTrigger className="h-9 w-[140px]">
              <SelectValue placeholder="Status" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="active">Active</SelectItem>
              <SelectItem value="deactivated">Deactivated</SelectItem>
              <SelectItem value="all">All statuses</SelectItem>
            </SelectContent>
          </Select>
          <Select
            value={verification || 'any'}
            onValueChange={(v: string | null) => v && updateParams({ verification: v === 'any' ? null : v })}
          >
            <SelectTrigger className="h-9 w-[160px]">
              <SelectValue placeholder="Verification" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="any">Any verification</SelectItem>
              <SelectItem value="verified">Verified</SelectItem>
              <SelectItem value="pending">Pending</SelectItem>
              <SelectItem value="unverified">Unverified</SelectItem>
              <SelectItem value="rejected">Rejected</SelectItem>
            </SelectContent>
          </Select>
          {hasActiveFilters && (
            <Button variant="ghost" size="sm" onClick={clearFilters} className="text-muted-foreground">
              <X className="h-3.5 w-3.5" /> Clear
            </Button>
          )}
        </div>
      </div>

      {/* Table */}
      <DataTable
        columns={columns}
        data={displayUsers}
        isLoading={isNavPending}
        pagination={{
          page,
          pageSize,
          total,
          onPageChange: (p) => updateParams({ page: `${p}` }, { resetPage: false }),
          onPageSizeChange: (size) => updateParams({ pageSize: `${size}` }),
        }}
        emptyState={
          hasActiveFilters ? (
            <div className="flex flex-col items-center gap-2 py-6">
              <SearchX className="h-8 w-8 text-muted-foreground/60" />
              <p className="text-sm font-medium text-foreground">No matching users</p>
              <p className="text-xs text-muted-foreground">Try a different search term or filter.</p>
              <Button variant="outline" size="sm" onClick={clearFilters} className="mt-1">
                Clear filters
              </Button>
            </div>
          ) : (
            <div className="flex flex-col items-center gap-2 py-6">
              <Users className="h-8 w-8 text-muted-foreground/60" />
              <p className="text-sm font-medium text-foreground">No users yet</p>
              <p className="text-xs text-muted-foreground">Get started by creating the first account.</p>
              <Button size="sm" onClick={() => setCreateOpen(true)} className="mt-1">
                <Plus className="h-4 w-4" /> New user
              </Button>
            </div>
          )
        }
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
      <Dialog
        open={!!deleteTarget}
        onOpenChange={(v) => {
          if (!v && !deleting) {
            setDeleteTarget(null);
            setActionError(null);
          }
        }}
      >
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <Trash2 className="h-4 w-4" /> Delete user
            </DialogTitle>
            <DialogDescription>
              Are you sure you want to delete{' '}
              <span className="font-medium text-foreground">{deleteTarget?.full_name}</span>?
            </DialogDescription>
          </DialogHeader>
          <div className="rounded-lg border border-amber-500/20 bg-amber-500/10 p-3 text-sm text-amber-600 dark:text-amber-400">
            If this user has dependent records (like listings or showings), their account will be{' '}
            <span className="font-medium">soft-deleted</span> (kept for history) instead of permanently removed.
          </div>
          {actionError && <p className="text-sm text-destructive">{actionError}</p>}
          <DialogFooter className="gap-2">
            <Button
              variant="ghost"
              onClick={() => {
                setDeleteTarget(null);
                setActionError(null);
              }}
              disabled={deleting}
            >
              Cancel
            </Button>
            <Button variant="destructive" onClick={handleDelete} disabled={deleting}>
              {deleting && <Loader2 className="h-4 w-4 animate-spin" />}
              Delete user
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
