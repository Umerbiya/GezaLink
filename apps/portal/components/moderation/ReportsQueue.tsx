'use client';

import { ListingRefText } from '@/components/listing-ref-text';
import React, { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CalendarDays, CheckCircle2, EyeOff, Flag, Gavel, Loader2, MessageSquarePlus } from 'lucide-react';
import { errorMessage, updateListingReportStatus, type ListingReportRow } from '@Gezalink/api';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { REPORT_TABS, reasonLabel, reportsHref, type ReportTabKey } from '@/lib/reports';

const STATUS_STYLE: Record<string, string> = {
  pending: 'border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300',
  reviewed: 'border-sky-500/30 bg-sky-500/10 text-sky-700 dark:text-sky-300',
  action_taken: 'border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  dismissed: 'border-border bg-muted text-muted-foreground',
};

const ACTIONS = [
  { status: 'reviewed', label: 'Mark reviewed', Icon: CheckCircle2, hint: 'Looked at it, no decision yet' },
  { status: 'action_taken', label: 'Action taken', Icon: Gavel, hint: 'The listing was rejected, removed or fixed' },
  { status: 'dismissed', label: 'Dismiss', Icon: EyeOff, hint: 'Nothing wrong with the listing' },
] as const;

export function ReportsQueue({
  reports,
  counts,
  tab,
  nextCursor = null,
  paged = false,
}: {
  reports: ListingReportRow[];
  counts: Record<ReportTabKey, number>;
  tab: ReportTabKey;
  /** The service's cursor for the next page of this tab, or null on the last one. */
  nextCursor?: string | null;
  /** True when this page was reached through a cursor (so "First page" is offered). */
  paged?: boolean;
}) {
  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-foreground">
            <Flag className="h-6 w-6 text-amber-500" /> Listing reports
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Reports from seekers about a listing. Open the listing to decide, then close the report.
          </p>
        </div>
        <Link
          href="/admin/moderation/listings"
          className="inline-flex items-center gap-2 self-start rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground hover:bg-muted sm:self-auto"
        >
          Listing queue
        </Link>
      </div>

      <nav aria-label="Report status" className="w-full border-b border-border">
        <div className="no-scrollbar flex items-center gap-6 overflow-x-auto">
          {REPORT_TABS.map((t) => {
            const active = t.key === tab;
            return (
              <Link
                key={t.key}
                href={reportsHref(t.key)}
                aria-current={active ? 'page' : undefined}
                className={cn(
                  'relative flex items-center gap-2 whitespace-nowrap pb-3 text-sm font-medium transition-colors',
                  active ? 'text-indigo-500' : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {t.label}
                <span
                  className={cn(
                    'rounded-full px-1.5 py-0.5 text-xs tabular-nums',
                    t.key === 'pending' && counts.pending > 0 ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300' : 'bg-muted text-muted-foreground',
                  )}
                >
                  {counts[t.key]}
                </span>
                {active ? <span className="absolute -bottom-px left-0 right-0 h-0.5 rounded-t-full bg-indigo-500" /> : null}
              </Link>
            );
          })}
        </div>
      </nav>

      {reports.length === 0 ? (
        <Card className="border-border bg-card shadow-none">
          <CardContent className="py-16 text-center">
            <Flag className="mx-auto mb-3 h-8 w-8 text-muted-foreground/50" aria-hidden />
            <p className="text-sm font-medium text-foreground">{tab === 'pending' ? 'No reports waiting' : 'No reports here'}</p>
            <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
              Seekers can report a listing from its page. New reports appear under Pending.
            </p>
          </CardContent>
        </Card>
      ) : (
        <ul className="space-y-3">
          {reports.map((r) => (
            <li key={r.id}>
              <ReportCard report={r} />
            </li>
          ))}
        </ul>
      )}

      {paged || nextCursor ? (
        <nav aria-label="Report pages" className="flex items-center justify-between gap-3 border-t border-border pt-4 text-sm">
          {paged ? (
            <Link href={reportsHref(tab)} className="inline-flex h-8 items-center rounded-lg border border-border px-3 text-foreground hover:bg-muted">
              First page
            </Link>
          ) : (
            <span />
          )}
          {nextCursor ? (
            <Link href={reportsHref(tab, nextCursor)} className="inline-flex h-8 items-center rounded-lg border border-border px-3 text-foreground hover:bg-muted">
              Older reports
            </Link>
          ) : (
            <span className="text-xs text-muted-foreground">End of the list</span>
          )}
        </nav>
      ) : null}
    </div>
  );
}

function ReportCard({ report }: { report: ListingReportRow }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState('');
  const [noting, setNoting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const change = (status: string) => {
    setError(null);
    setBusy(status);
    startTransition(async () => {
      const res = await updateListingReportStatus(report.id, status, note.trim() || undefined);
      setBusy(null);
      if (res.error) setError(errorMessage(res.error));
      else {
        setNote('');
        setNoting(false);
        router.refresh();
      }
    });
  };

  return (
    <Card className="border-border bg-card shadow-none">
      <CardContent className="space-y-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <Link
              href={`/admin/moderation/listings/${report.listingId}`}
              className="text-sm font-medium text-foreground hover:text-indigo-500 hover:underline"
            >
              {report.listingTitle}
            </Link>
            <ListingRefText value={report.listingReference} className="block" />
            {report.subcityName ? <p className="text-xs text-muted-foreground">{report.subcityName}</p> : null}
          </div>
          <Badge variant="outline" className={cn('whitespace-nowrap capitalize', STATUS_STYLE[report.status] ?? STATUS_STYLE.dismissed)}>
            {report.status.replace(/_/g, ' ')}
          </Badge>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {report.reasons.map((x) => (
            <Badge key={x} variant="outline" className="border-border bg-muted/50 text-muted-foreground">
              {reasonLabel(x)}
            </Badge>
          ))}
        </div>
        {report.note ? <p className="whitespace-pre-wrap text-sm italic text-muted-foreground">“{report.note}”</p> : null}

        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span>Reported by {report.reporterName}</span>
          <span className="inline-flex items-center gap-1.5">
            <CalendarDays className="h-3.5 w-3.5" aria-hidden /> {new Date(report.createdAt).toLocaleDateString('en-GB')}
          </span>
          {report.reviewedAt ? <span>Closed {new Date(report.reviewedAt).toLocaleDateString('en-GB')}</span> : null}
        </p>
        {report.reviewNote ? (
          <p className="rounded-lg bg-muted/60 px-3 py-2 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">Review note:</span> {report.reviewNote}
          </p>
        ) : null}

        {noting ? (
          <Textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            rows={2}
            maxLength={1000}
            placeholder="Note for the record (optional)"
            aria-label="Review note"
            className="resize-none"
          />
        ) : null}
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}

        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
          <Link
            href={`/admin/moderation/listings/${report.listingId}`}
            className="inline-flex h-8 items-center rounded-lg border border-border px-3 text-sm text-foreground hover:bg-muted"
          >
            Open listing
          </Link>
          {ACTIONS.filter((a) => a.status !== report.status).map(({ status, label, Icon, hint }) => (
            <Button key={status} size="sm" variant="outline" title={hint} disabled={isPending} onClick={() => change(status)}>
              {busy === status ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Icon className="h-3.5 w-3.5" />}
              {label}
            </Button>
          ))}
          {report.status !== 'pending' ? (
            <Button size="sm" variant="ghost" disabled={isPending} onClick={() => change('pending')}>
              Reopen
            </Button>
          ) : null}
          <Button size="sm" variant="ghost" className="ml-auto" onClick={() => setNoting((v) => !v)} aria-expanded={noting}>
            <MessageSquarePlus className="h-3.5 w-3.5" /> {noting ? 'Hide note' : 'Add note'}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
