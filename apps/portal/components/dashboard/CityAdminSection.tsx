import Link from 'next/link';
import type { CityAdminDashboard } from '@Gezalink/api';
import { formatETB } from '@Gezalink/core-sdk';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { AlertTriangle, CalendarClock, HandCoins, ShieldOff, TrendingUp, UserX } from 'lucide-react';

const humanize = (s: string) => s.replace(/_/g, ' ');

function daysSince(d: Date | null): string {
  if (!d) return '—';
  const days = Math.floor((Date.now() - new Date(d).getTime()) / 86_400_000);
  return days <= 0 ? 'today' : `${days}d`;
}

export function CityAdminSection({ data }: { data: CityAdminDashboard }) {
  const { alerts } = data;
  const hasAlerts =
    alerts.dealsPendingOverSla > 0 || alerts.showingsTodayNotStarted > 0 || alerts.requirementsNeedReassignment > 0;
  const maxSubcity = Math.max(1, ...data.listingsBySubcity.map((s) => s.count));

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2">
        <h2 className="text-lg font-semibold text-foreground">{data.cityName} — City Overview</h2>
      </div>

      {/* Alerts */}
      {hasAlerts && (
        <div className="grid gap-3 sm:grid-cols-2">
          {alerts.requirementsNeedReassignment > 0 && (
            <Link href="/admin/requirements?needsReassignment=1" className="flex items-center gap-3 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-400 hover:bg-red-500/15">
              <UserX className="h-4 w-4 shrink-0" />
              <span><strong>{alerts.requirementsNeedReassignment}</strong> requirement(s) are with an advisor who is blocked or revoked.</span>
            </Link>
          )}
          {alerts.dealsPendingOverSla > 0 && (
            <div className="flex items-center gap-3 rounded-lg border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-400">
              <AlertTriangle className="h-4 w-4 shrink-0" />
              <span><strong>{alerts.dealsPendingOverSla}</strong> deal(s) pending financial verification over 72h.</span>
            </div>
          )}
          {alerts.showingsTodayNotStarted > 0 && (
            <div className="flex items-center gap-3 rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-400">
              <CalendarClock className="h-4 w-4 shrink-0" />
              <span><strong>{alerts.showingsTodayNotStarted}</strong> showing(s) scheduled today not yet started.</span>
            </div>
          )}
        </div>
      )}

      {/* KPI cards */}
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        <Card className="bg-card border-border shadow-none">
          <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
            <CardTitle className="text-sm font-medium text-muted-foreground">Deals closed (week)</CardTitle>
            <TrendingUp className="h-4 w-4 text-emerald-500" />
          </CardHeader>
          <CardContent><div className="text-2xl font-bold text-foreground">{data.dealsClosedThisWeek}</div></CardContent>
        </Card>
        <Card className="bg-card border-border shadow-none">
          <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
            <CardTitle className="text-sm font-medium text-muted-foreground">Deals closed (month)</CardTitle>
            <TrendingUp className="h-4 w-4 text-emerald-500" />
          </CardHeader>
          <CardContent><div className="text-2xl font-bold text-foreground">{data.dealsClosedThisMonth}</div></CardContent>
        </Card>
        <Card className="bg-card border-border shadow-none">
          <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
            <CardTitle className="text-sm font-medium text-muted-foreground">Unpaid to brokers</CardTitle>
            <HandCoins className="h-4 w-4 text-amber-500" />
          </CardHeader>
          <CardContent>
            <div className="text-xl font-bold text-foreground">{formatETB(data.commissionsPayable.broker.total)}</div>
            <div className="text-xs text-muted-foreground">{data.commissionsPayable.broker.count} payout(s)</div>
          </CardContent>
        </Card>
        <Card className="bg-card border-border shadow-none">
          <CardHeader className="flex flex-row items-center justify-between pb-2 space-y-0">
            <CardTitle className="text-sm font-medium text-muted-foreground">Unpaid to sub-cities</CardTitle>
            <HandCoins className="h-4 w-4 text-amber-500" />
          </CardHeader>
          <CardContent>
            <div className="text-xl font-bold text-foreground">{formatETB(data.commissionsPayable.subcity.total)}</div>
            <div className="text-xs text-muted-foreground">{data.commissionsPayable.subcity.count} payout(s)</div>
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Blocked-user watchlist */}
        <Card className="bg-card border-border shadow-none">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
              <ShieldOff className="h-4 w-4" /> Blocked-user watchlist
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {data.blockedUsers.length === 0 ? (
              <p className="text-sm text-muted-foreground">No blocked users.</p>
            ) : (
              data.blockedUsers.map((u) => (
                <Link key={u.id} href={`/admin/users/${u.id}`} className="flex items-center justify-between rounded-md border border-border px-3 py-2 text-sm hover:bg-muted/40">
                  <div>
                    <div className="font-medium text-foreground">{u.full_name}</div>
                    <div className="text-xs text-muted-foreground capitalize">{humanize(u.role)}{u.block_reason ? ` · ${u.block_reason}` : ''}</div>
                  </div>
                  <Badge variant="secondary" className="text-amber-500">blocked {daysSince(u.blocked_at)}</Badge>
                </Link>
              ))
            )}
          </CardContent>
        </Card>

        {/* Open requirements by status */}
        <Card className="bg-card border-border shadow-none">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-medium text-muted-foreground">Open requirements by status</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1.5">
            {data.requirementsByStatus.every((s) => s.count === 0) ? (
              <p className="text-sm text-muted-foreground">No open requirements.</p>
            ) : (
              data.requirementsByStatus.map((s) => (
                <Link key={s.status} href={`/admin/requirements?status=${s.status}`} className="flex items-center justify-between text-sm hover:text-foreground">
                  <span className="capitalize text-muted-foreground">{humanize(s.status)}</span>
                  <span className="font-medium text-foreground">{s.count}</span>
                </Link>
              ))
            )}
          </CardContent>
        </Card>
      </div>

      {/* Active listings by sub-city */}
      <Card className="bg-card border-border shadow-none">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-medium text-muted-foreground">Active listings by sub-city</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2">
          {data.listingsBySubcity.length === 0 ? (
            <p className="text-sm text-muted-foreground">No active listings.</p>
          ) : (
            data.listingsBySubcity.map((s) => (
              <div key={s.sub_city} className="flex items-center gap-3">
                <span className="w-32 shrink-0 truncate text-sm text-muted-foreground">{s.sub_city}</span>
                <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                  <div className="h-full rounded-full bg-indigo-500" style={{ width: `${(s.count / maxSubcity) * 100}%` }} />
                </div>
                <span className="w-8 shrink-0 text-right text-sm font-medium text-foreground">{s.count}</span>
              </div>
            ))
          )}
        </CardContent>
      </Card>
    </div>
  );
}
