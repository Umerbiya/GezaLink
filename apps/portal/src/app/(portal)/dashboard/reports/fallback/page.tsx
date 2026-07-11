import { redirect } from 'next/navigation';
import { getMyProfile, getBlockedFallbackReport } from '@Gezalink/api';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ShieldAlert } from 'lucide-react';

export const metadata = { title: 'Blocked-Fallback Impact | Gezalink Portal' };

export default async function FallbackReportPage({
  searchParams,
}: {
  searchParams: { from?: string; to?: string };
}) {
  const { data: actor } = await getMyProfile();
  if (!actor || !['super_admin', 'city_admin'].includes(actor.role)) redirect('/dashboard');

  const { from, to } = await searchParams;
  const { data, error } = await getBlockedFallbackReport({ date_from: from, date_to: to });

  return (
    <div className="max-w-4xl mx-auto py-2 space-y-6 animate-in fade-in slide-in-from-bottom-4 duration-500">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
          <ShieldAlert className="h-6 w-6 text-amber-400" /> Blocked-Fallback Impact
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          Showings that fell back from the primary rep (Premium broker) to a secondary
          assignee because the primary was blocked or unavailable. Last 90 days by default.
        </p>
      </div>

      <Card className="bg-card border-border shadow-none">
        <CardHeader className="border-b border-border pb-4">
          <CardTitle className="text-lg font-medium text-foreground">
            Fallback assignments{data ? ` — ${data.total} total` : ''}
          </CardTitle>
        </CardHeader>
        <CardContent className="p-0">
          {error ? (
            <p className="p-6 text-sm text-muted-foreground">Failed to load report.</p>
          ) : !data || data.rows.length === 0 ? (
            <p className="p-6 text-sm text-muted-foreground">No fallback assignments in this period.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow className="border-border hover:bg-transparent">
                  <TableHead className="text-muted-foreground pl-6">City</TableHead>
                  <TableHead className="text-muted-foreground">Fallback reason</TableHead>
                  <TableHead className="text-muted-foreground text-right pr-6">Count</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {data.rows.map((r, i) => (
                  <TableRow key={i} className="border-border hover:bg-muted/40">
                    <TableCell className="pl-6 text-foreground">{r.city}</TableCell>
                    <TableCell className="text-muted-foreground">{r.reason}</TableCell>
                    <TableCell className="text-right pr-6 font-medium text-foreground">{r.count}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
