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
import { RoleBadge, StatusBadge, VerificationBadge, UserAvatar, ROLE_LABELS, ACCOUNT_TYPE_LABELS, PROFILE_STATUS_LABELS, formatDateShort } from './user-meta';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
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
}: {
  open: boolean;
  onClose: (refreshed?: boolean) => void;
  actorRole: PortalRole;
}) {
  // Only an admin provisions accounts (`staff.manage`), and only staff accounts: plain users sign up themselves.
  const creatableRoles: PortalRole[] = actorRole === 'admin' ? ['admin', 'moderator', 'finance'] : [];

  const [form, setForm] = useState<Partial<CreateUserInput>>({ role: creatableRoles[0] as CreateUserInput['role'] });
  const [useInvite, setUseInvite] = useState(true);
  const [loading, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [success, setSuccess] = useState(false);

  const set = (k: keyof CreateUserInput, v: string) =>
    setForm((f) => ({ ...f, [k]: v }));

  const resetForm = () => {
    setForm({ role: creatableRoles[0] as CreateUserInput['role'] });
    setUseInvite(true);
    setError(null);
  };

  const handleSubmit = () => {
    if (!form.full_name || !form.phone_number || !form.email || !form.role) {
      setError('All fields are required.');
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
        role: form.role as CreateUserInput['role'],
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
    title: 'Staff',
    description: 'Staff accounts: admins, moderators and finance.',
  },
  tenants: {
    title: 'Users',
    description: 'Everyone who browses or lists. A user can do both; an account type (individual or agency) appears with the first listing.',
  },
};

export function UserManager({
  initialUsers,
  total,
  stats,
  actorRole,
  group = 'administrative',
}: {
  initialUsers: UserListItem[];
  total: number;
  stats: UserStats;
  actorRole: PortalRole;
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

  const displayUsers = initialUsers;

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
      const fn = user.status !== 'active' ? reactivateUser : deactivateUser;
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
              {user.account_type && (
                <span className="text-xs text-muted-foreground">{ACCOUNT_TYPE_LABELS[user.account_type] ?? user.account_type}</span>
              )}
            </div>
          );
        },
      },
      {
        id: 'identity',
        header: 'Identity',
        cell: ({ row }) => <VerificationBadge status={row.original.identity_verified ? 'verified' : 'unverified'} />,
      },
      {
        accessorKey: 'status',
        header: 'Status',
        cell: ({ row }) => <StatusBadge active={row.original.status === 'active'} label={PROFILE_STATUS_LABELS[row.original.status]} />,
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

                    {user.status === 'active' ? (
                      <DropdownMenuItem
                        onClick={() => handleToggleStatus(user)}
                        className="text-amber-600 focus:bg-amber-500/10 focus:text-amber-600 dark:text-amber-400 dark:focus:text-amber-400 [&_svg]:text-amber-600 dark:[&_svg]:text-amber-400"
                      >
                        <Snowflake className="mr-2 h-4 w-4" /> Suspend
                      </DropdownMenuItem>
                    ) : (
                      <DropdownMenuItem onClick={() => handleToggleStatus(user)}>
                        <CheckCircle2 className="mr-2 h-4 w-4" /> Reinstate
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

  const meta = GROUP_META[group];

  return (
    <div className="space-y-6">
      <UserTabs actorRole={actorRole} />

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">{meta.title}</h1>
          <p className="text-sm text-muted-foreground">{meta.description}</p>
        </div>
        {group === 'administrative' && actorRole === 'admin' && (
          <Button onClick={() => setCreateOpen(true)} className="shrink-0">
            <Plus className="h-4 w-4" /> New staff account
          </Button>
        )}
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
          label="Identity awaiting review"
          value={stats.pending}
          icon={ShieldAlert}
          tone="amber"
          active={verification === 'unverified'}
          onClick={() => updateParams({ status: 'all', verification: 'unverified' })}
        />
        <StatTile
          label="Suspended or removed"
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
              <SelectItem value="deactivated">Suspended or removed</SelectItem>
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
              <SelectItem value="unverified">Unverified</SelectItem>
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
              <p className="text-xs text-muted-foreground">Accounts appear here as people sign up.</p>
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
