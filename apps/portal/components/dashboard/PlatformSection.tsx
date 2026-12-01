import Link from 'next/link';
import type { PlatformDashboard } from '@Gezalink/api';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { ShieldOff } from 'lucide-react';

function daysSince(d: Date | null): string {
  if (!d) return '—';
  const days = Math.floor((Date.now() - new Date(d).getTime()) / 86_400_000);
  return days <= 0 ? 'today' : `${days}d`;
}

export function PlatformSection({ data }: { data: PlatformDashboard }) {
  const maxSubcity = Math.max(1, ...data.listingsBySubcity.map((s) => s.count));

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-2">
        <h2 className="text-lg font-semibold text-foreground">Platform overview</h2>
      </div>

      <div>
        {/* Suspended accounts */}
        <Card className="bg-card border-border shadow-none">
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-sm font-medium text-muted-foreground">
              <ShieldOff className="h-4 w-4" /> Suspended accounts
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-2">
            {data.suspendedUsers.length === 0 ? (
              <p className="text-sm text-muted-foreground">No suspended accounts.</p>
            ) : (
              data.suspendedUsers.map((u) => (
                <Link key={u.id} href={`/admin/users/${u.id}`} className="flex items-center justify-between rounded-md border border-border px-3 py-2 text-sm hover:bg-muted/40">
                  <div>
                    <div className="font-medium text-foreground">{u.full_name}</div>
                    <div className="text-xs text-muted-foreground capitalize">{u.role}</div>
                  </div>
                  <Badge variant="secondary" className="text-amber-500">suspended {daysSince(u.updated_at)}</Badge>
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
