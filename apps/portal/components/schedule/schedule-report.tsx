'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import type { ScheduleReport } from '@Gezalink/api';
import { CalendarClock, CalendarCheck2, CircleSlash, Users } from 'lucide-react';

import { cn } from '@/lib/utils';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { OUTCOME_META } from '@/components/schedule/field-ui';

const ROLE_LABEL: Record<string, string> = {
  subcity_admin: 'SubCity Admin',
  premium_broker: 'Premium Broker',
  city_admin: 'City Admin',
  advisor: 'Advisor',
};

const STATUS_META: Record<string, { label: string; cls: string }> = {
  confirmed: { label: 'Confirmed', cls: 'text-sky-600 dark:text-sky-400' },
  no_show: { label: 'No-show', cls: 'text-rose-600 dark:text-rose-400' },
  in_progress: { label: 'In progress', cls: 'text-amber-600 dark:text-amber-400' },
  completed: { label: 'Completed', cls: 'text-emerald-600 dark:text-emerald-400' },
  cancelled: { label: 'Cancelled', cls: 'text-rose-600 dark:text-rose-400' },
  requested: { label: 'Requested', cls: 'text-muted-foreground' },
};

const fmtWhen = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'UTC' })
    : '—';

export function ScheduleReportView({ report }: { report: ScheduleReport }) {
  const router = useRouter();
  const [from, setFrom] = useState(report.from);
  const [to, setTo] = useState(report.to);
  const [repFilter, setRepFilter] = useState<string>('__all__');
  const [statusFilter, setStatusFilter] = useState<string>('__all__');

  const totals = useMemo(() => {
    const booked = report.reps.reduce((n, r) => n + r.booked, 0);
    const available = report.reps.reduce((n, r) => n + r.available, 0);
    return { reps: report.reps.length, booked, available, showings: report.showings.length };
  }, [report]);

  const repNames = useMemo(() => {
    const m = new Map<string, string>();
    for (const s of report.showings) if (s.rep_name) m.set(s.rep_name, s.rep_name);
    return [...m.keys()].sort();
  }, [report.showings]);

  const filteredShowings = useMemo(
    () =>
      report.showings.filter(
        (s) =>
          (repFilter === '__all__' || s.rep_name === repFilter) &&
          (statusFilter === '__all__' || s.status === statusFilter),
      ),
    [report.showings, repFilter, statusFilter],
  );

  const apply = () => router.push(`/admin/schedule/report?from=${from}&to=${to}`);

  return (
    <div className="space-y-5">
      {/* Date range */}
      <Card className="border-border bg-card shadow-none">
        <CardContent className="flex flex-wrap items-end gap-3 p-4">
          <label className="space-y-1 text-xs text-muted-foreground">
            <span>From</span>
            <input
              type="date"
              value={from}
              onChange={(e) => setFrom(e.target.value)}
              className="block rounded-md border border-border bg-background px-3 py-1.5 text-sm text-foreground"
            />
          </label>
          <label className="space-y-1 text-xs text-muted-foreground">
            <span>To</span>
            <input
              type="date"
              value={to}
              onChange={(e) => setTo(e.target.value)}
              className="block rounded-md border border-border bg-background px-3 py-1.5 text-sm text-foreground"
            />
          </label>
          <Button onClick={apply} className="bg-indigo-600 text-white hover:bg-indigo-700">
            Apply
          </Button>
        </CardContent>
      </Card>

      {/* Summary */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <Stat icon={<Users className="h-4 w-4" />} label="Reps" value={totals.reps} />
        <Stat icon={<CalendarClock className="h-4 w-4 text-rose-500" />} label="Booked slots" value={totals.booked} />
        <Stat icon={<CalendarCheck2 className="h-4 w-4 text-emerald-500" />} label="Available slots" value={totals.available} />
        <Stat icon={<CircleSlash className="h-4 w-4 text-amber-500" />} label="Showings" value={totals.showings} />
      </div>

      {/* Rep utilization */}
      <Card className="border-border bg-card shadow-none">
        <div className="border-b border-border px-4 py-3 text-sm font-semibold text-foreground">Rep utilization</div>
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Rep</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>SubCity</TableHead>
                <TableHead className="text-right">Booked</TableHead>
                <TableHead className="text-right">Available</TableHead>
                <TableHead className="text-right">Blocked</TableHead>
                <TableHead className="w-40">Utilization</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {report.reps.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="py-8 text-center text-muted-foreground">
                    No reps in this city.
                  </TableCell>
                </TableRow>
              ) : (
                report.reps.map((r) => {
                  const used = r.booked + r.blocked_slots;
                  const pct = r.total > 0 ? Math.round((used / r.total) * 100) : 0;
                  return (
                    <TableRow key={r.id}>
                      <TableCell className="font-medium text-foreground">
                        {r.name}
                        {r.blocked && (
                          <span className="ml-2 rounded bg-rose-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-rose-500">
                            BLOCKED
                          </span>
                        )}
                      </TableCell>
                      <TableCell className="text-muted-foreground">{ROLE_LABEL[r.role] ?? r.role}</TableCell>
                      <TableCell className="text-muted-foreground">{r.subcity_name ?? '—'}</TableCell>
                      <TableCell className="text-right tabular-nums text-rose-500">{r.booked}</TableCell>
                      <TableCell className="text-right tabular-nums text-emerald-500">{r.available}</TableCell>
                      <TableCell className="text-right tabular-nums text-amber-500">{r.blocked_slots}</TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
                            <div className="h-full rounded-full bg-indigo-500" style={{ width: `${pct}%` }} />
                          </div>
                          <span className="w-9 text-right text-xs tabular-nums text-muted-foreground">{pct}%</span>
                        </div>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
      </Card>

      {/* Showings */}
      <Card className="border-border bg-card shadow-none">
        <div className="flex flex-wrap items-center gap-3 border-b border-border px-4 py-3">
          <span className="mr-auto text-sm font-semibold text-foreground">Showings ({filteredShowings.length})</span>
          <select
            value={repFilter}
            onChange={(e) => setRepFilter(e.target.value)}
            className="rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground"
          >
            <option value="__all__">All reps</option>
            {repNames.map((n) => (
              <option key={n} value={n}>
                {n}
              </option>
            ))}
          </select>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="rounded-md border border-border bg-background px-2 py-1.5 text-sm text-foreground"
          >
            <option value="__all__">All statuses</option>
            {Object.keys(STATUS_META).map((s) => (
              <option key={s} value={s}>
                {STATUS_META[s].label}
              </option>
            ))}
          </select>
        </div>
        <div className="overflow-x-auto">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>When</TableHead>
                <TableHead>Property</TableHead>
                <TableHead>SubCity</TableHead>
                <TableHead>Executor</TableHead>
                <TableHead>Executed by</TableHead>
                <TableHead>Customer</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filteredShowings.length === 0 ? (
                <TableRow>
                  <TableCell colSpan={7} className="py-8 text-center text-muted-foreground">
                    No showings in this window.
                  </TableCell>
                </TableRow>
              ) : (
                filteredShowings.map((s) => {
                  const st = STATUS_META[s.status] ?? { label: s.status, cls: 'text-muted-foreground' };
                  const outcome = s.outcome ? OUTCOME_META[s.outcome] : null;
                  return (
                    <TableRow key={s.id}>
                      <TableCell className="whitespace-nowrap tabular-nums text-foreground">{fmtWhen(s.scheduled_at)}</TableCell>
                      <TableCell className="max-w-[200px] truncate text-foreground">{s.listing_title}</TableCell>
                      <TableCell className="text-muted-foreground">{s.subcity_name ?? '—'}</TableCell>
                      <TableCell className="text-muted-foreground">{s.rep_name ?? '—'}</TableCell>
                      <TableCell className="text-muted-foreground">{s.executed_by_name ?? '—'}</TableCell>
                      <TableCell className="text-muted-foreground">{s.tenant_name ?? '—'}</TableCell>
                      <TableCell>
                        <span className={cn('text-sm font-medium', st.cls)}>{st.label}</span>
                        {outcome && <span className="ml-1 text-xs text-muted-foreground">· {outcome.emoji} {outcome.label}</span>}
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </div>
      </Card>
    </div>
  );
}

function Stat({ icon, label, value }: { icon: React.ReactNode; label: string; value: number }) {
  return (
    <Card className="border-border bg-card shadow-none">
      <CardContent className="flex items-center gap-3 p-4">
        <div className="flex h-9 w-9 items-center justify-center rounded-full bg-muted text-muted-foreground">{icon}</div>
        <div>
          <div className="text-lg font-bold tabular-nums text-foreground">{value}</div>
          <div className="text-xs text-muted-foreground">{label}</div>
        </div>
      </CardContent>
    </Card>
  );
}
