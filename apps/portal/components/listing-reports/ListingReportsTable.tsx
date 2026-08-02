'use client';

import React, { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { updateListingReportStatus, type ListingReportRow } from '@Gezalink/api';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { CalendarDays, Flag } from 'lucide-react';

const STATUS_COLORS: Record<string, string> = {
  pending: 'bg-amber-500/10 text-amber-400 border-amber-500/20 animate-pulse',
  reviewed: 'bg-blue-500/10 text-blue-400 border-blue-500/20',
  action_taken: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
  dismissed: 'bg-muted text-muted-foreground border-border',
};

const STATUS_OPTIONS = [
  { value: 'pending', label: 'Pending' },
  { value: 'reviewed', label: 'Reviewed' },
  { value: 'action_taken', label: 'Action taken' },
  { value: 'dismissed', label: 'Dismissed' },
];

const REASON_LABELS: Record<string, string> = {
  inaccurate_details: 'Inaccurate details',
  already_unavailable: 'Already rented/sold',
  suspected_fraud: 'Suspected fraud',
  wrong_price: 'Wrong price',
  wrong_location: 'Wrong location',
  duplicate: 'Duplicate',
  offensive_content: 'Offensive content',
  other: 'Other',
};

const reasonLabel = (value: string) =>
  REASON_LABELS[value] ?? value.replace(/_/g, ' ');

export function ListingReportsTable({ reports }: { reports: ListingReportRow[] }) {
  const router = useRouter();
  const [statusFilter, setStatusFilter] = useState('');
  const [isPending, startTransition] = useTransition();
  const [busyId, setBusyId] = useState<string | null>(null);

  const updateFilter = (value: string | null) => {
    setStatusFilter(value ?? '');
    const params = new URLSearchParams(window.location.search);
    if (value && value !== '__all__') params.set('status', value);
    else params.delete('status');
    router.push(`/admin/listing-reports?${params.toString()}`);
  };

  const changeStatus = (reportId: string, status: string) => {
    setBusyId(reportId);
    startTransition(async () => {
      await updateListingReportStatus(reportId, status);
      setBusyId(null);
      router.refresh();
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
            <Flag className="h-6 w-6 text-amber-500" /> Listing Reports
          </h1>
          <p className="text-sm text-muted-foreground mt-1">
            Tenant-submitted quality and abuse reports. Triage each and take action on the listing.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <Select value={statusFilter} onValueChange={(val: any) => updateFilter(val)}>
            <SelectTrigger className="w-56 bg-card border-border text-foreground">
              <SelectValue placeholder="Filter by status" />
            </SelectTrigger>
            <SelectContent className="bg-card border-border text-foreground">
              <SelectItem value="__all__">All Reports</SelectItem>
              {STATUS_OPTIONS.map((o) => (
                <SelectItem key={o.value} value={o.value}>
                  {o.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <Card className="bg-card border-border shadow-none">
        <CardContent className="p-0">
          <Table>
            <TableHeader className="border-border">
              <TableRow className="border-border hover:bg-transparent">
                <TableHead className="text-muted-foreground pl-6">Listing</TableHead>
                <TableHead className="text-muted-foreground">Issues</TableHead>
                <TableHead className="text-muted-foreground">Reporter</TableHead>
                <TableHead className="text-muted-foreground">Date</TableHead>
                <TableHead className="text-muted-foreground">Status</TableHead>
                <TableHead className="text-muted-foreground text-right pr-6">Triage</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {reports.length === 0 ? (
                <TableRow className="border-border">
                  <TableCell colSpan={6} className="text-center py-12 text-muted-foreground">
                    No reports found.
                  </TableCell>
                </TableRow>
              ) : (
                reports.map((report) => (
                  <TableRow key={report.id} className="border-border hover:bg-muted/40 align-top">
                    <TableCell className="pl-6">
                      <Link
                        href={`/admin/listings/${report.listingId}`}
                        className="text-sm font-medium text-foreground hover:text-indigo-400 hover:underline"
                      >
                        {report.listingTitle}
                      </Link>
                      {report.subcityName ? (
                        <div className="text-xs text-muted-foreground mt-0.5">{report.subcityName}</div>
                      ) : null}
                    </TableCell>
                    <TableCell className="max-w-xs">
                      <div className="flex flex-wrap gap-1.5">
                        {report.reasons.map((r) => (
                          <Badge
                            key={r}
                            variant="outline"
                            className="bg-muted/50 text-muted-foreground border-border capitalize"
                          >
                            {reasonLabel(r)}
                          </Badge>
                        ))}
                      </div>
                      {report.note ? (
                        <p className="text-xs text-muted-foreground mt-1.5 italic whitespace-pre-wrap">
                          “{report.note}”
                        </p>
                      ) : null}
                    </TableCell>
                    <TableCell>
                      <span className="text-sm text-muted-foreground">{report.reporterName}</span>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2 text-sm text-muted-foreground whitespace-nowrap">
                        <CalendarDays className="h-4 w-4 text-muted-foreground" />
                        {new Date(report.createdAt).toLocaleDateString()}
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge
                        variant="outline"
                        className={`capitalize whitespace-nowrap ${STATUS_COLORS[report.status] || 'bg-muted text-muted-foreground'}`}
                      >
                        {report.status.replace(/_/g, ' ')}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-right pr-6">
                      <Select
                        value={report.status}
                        onValueChange={(val: any) => changeStatus(report.id, val)}
                        disabled={isPending && busyId === report.id}
                      >
                        <SelectTrigger className="w-40 ml-auto bg-card border-border text-foreground">
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent className="bg-card border-border text-foreground">
                          {STATUS_OPTIONS.map((o) => (
                            <SelectItem key={o.value} value={o.value}>
                              {o.label}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
