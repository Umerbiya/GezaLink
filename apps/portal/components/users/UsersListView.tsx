import Link from 'next/link';
import type { UserSearchResult } from '@Gezalink/api/modules/identity';

import { Empty, Pager, Pill, inputClass } from '@/components/finance/finance-bits';
import { RoleBadge, UserAvatar, formatDateShort, ACCOUNT_TYPE_LABELS, PROFILE_STATUS_LABELS } from '@/components/users/user-meta';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  ACCOUNT_TYPE_FILTER_OPTIONS,
  BADGE_FILTER_OPTIONS,
  PLAN_FILTER_OPTIONS,
  ROLE_FILTER_OPTIONS,
  STATUS_FILTER_OPTIONS,
  TRUST_BADGE_LABEL,
  hasFilters,
  usersHref,
  type UserFilterField,
} from '@/lib/users-console';

type Filters = Partial<Record<UserFilterField, string | null | undefined>>;

function FilterSelect({
  name,
  label,
  value,
  options,
}: {
  name: UserFilterField;
  label: string;
  value: string | null | undefined;
  options: readonly { value: string; label: string }[];
}) {
  return (
    <label className="flex min-w-[9rem] flex-col gap-1 text-xs font-medium text-muted-foreground">
      {label}
      <select name={name} defaultValue={value ?? ''} className={inputClass}>
        <option value="">Any</option>
        {options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

/** The users list: a GET form (so a filtered view is a link you can share) and the page of people it returns. */
export function UsersListView({ result, filters }: { result: UserSearchResult; filters: Filters }) {
  return (
    <div className="space-y-4">
      <form method="get" action="/admin/users" className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-card p-4" role="search">
        <label className="flex min-w-[14rem] flex-1 flex-col gap-1 text-xs font-medium text-muted-foreground">
          Search
          <input
            type="search"
            name="q"
            defaultValue={filters.q ?? ''}
            placeholder="Name, email, phone or id"
            maxLength={100}
            className={inputClass}
          />
        </label>
        <FilterSelect name="role" label="Role" value={filters.role} options={ROLE_FILTER_OPTIONS} />
        <FilterSelect name="account_type" label="Account type" value={filters.account_type} options={ACCOUNT_TYPE_FILTER_OPTIONS} />
        <FilterSelect name="status" label="Status" value={filters.status} options={STATUS_FILTER_OPTIONS} />
        <FilterSelect name="badge" label="Badge" value={filters.badge} options={BADGE_FILTER_OPTIONS} />
        <FilterSelect name="plan" label="Plan" value={filters.plan} options={PLAN_FILTER_OPTIONS} />
        <div className="flex gap-2">
          <button type="submit" className="inline-flex h-9 items-center rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground hover:bg-primary/90">
            Apply
          </button>
          {hasFilters(filters) ? (
            <Link href="/admin/users" className="inline-flex h-9 items-center rounded-md border border-border px-3 text-sm hover:bg-muted">
              Clear
            </Link>
          ) : null}
        </div>
      </form>

      <p className="text-sm text-muted-foreground" aria-live="polite">
        {result.total === 0 ? 'No one matches.' : `${result.total} ${result.total === 1 ? 'person' : 'people'}`}
      </p>

      {result.rows.length === 0 ? (
        <Empty title="No one matches these filters" body="Loosen a filter, or check the spelling of the name, email or phone." />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Person</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Account</TableHead>
                <TableHead>Badges</TableHead>
                <TableHead>Plan</TableHead>
                <TableHead className="text-right">Listings</TableHead>
                <TableHead className="text-right">Open reports</TableHead>
                <TableHead>Joined</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {result.rows.map((u) => (
                <TableRow key={u.id}>
                  <TableCell>
                    <Link href={`/admin/users/${u.id}`} className="flex items-center gap-3 hover:underline">
                      <UserAvatar id={u.id} name={u.full_name || '?'} size="sm" />
                      <span className="min-w-0">
                        <span className="block truncate font-medium text-foreground">{u.full_name || 'No name'}</span>
                        <span className="block truncate text-xs text-muted-foreground">{u.email ?? u.phone_number ?? 'No contact'}</span>
                      </span>
                    </Link>
                  </TableCell>
                  <TableCell>
                    <RoleBadge role={u.role} />
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-1">
                      {u.account_type ? <span className="text-sm">{ACCOUNT_TYPE_LABELS[u.account_type] ?? u.account_type}</span> : <span className="text-muted-foreground">—</span>}
                      {u.status !== 'active' ? <Pill tone={u.status === 'suspended' ? 'warning' : 'danger'}>{PROFILE_STATUS_LABELS[u.status] ?? u.status}</Pill> : null}
                    </div>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap gap-1">
                      {u.trust_badges.length === 0 ? <span className="text-muted-foreground">—</span> : null}
                      {u.trust_badges.map((b) => (
                        <Pill key={b} tone="success">
                          {TRUST_BADGE_LABEL[b] ?? b}
                        </Pill>
                      ))}
                    </div>
                  </TableCell>
                  <TableCell>
                    {u.plan_code ? (
                      <Pill tone={u.plan_status === 'past_due' ? 'warning' : 'info'}>
                        {u.plan_code}
                        {u.plan_status === 'past_due' ? ' · past due' : ''}
                      </Pill>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </TableCell>
                  <TableCell className="text-right tabular-nums">{u.listings_total}</TableCell>
                  <TableCell className="text-right tabular-nums">
                    {u.reports_open > 0 ? <Pill tone="danger">{u.reports_open}</Pill> : <span className="text-muted-foreground">0</span>}
                  </TableCell>
                  <TableCell className="whitespace-nowrap text-sm text-muted-foreground">{formatDateShort(u.created_at)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      <Pager page={result.page} pageSize={result.page_size} total={result.total} hrefFor={(p) => usersHref(filters, p)} />
    </div>
  );
}
