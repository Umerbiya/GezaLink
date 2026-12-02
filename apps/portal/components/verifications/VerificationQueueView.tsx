import Link from 'next/link';
import { ChevronLeft, ChevronRight, FileCheck2, Layers } from 'lucide-react';
import type { VerificationCounts, VerificationQueue } from '@Gezalink/api/modules/identity';

import { Card, CardContent } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Age } from '@/components/moderation/moderation-bits';
import {
  VERIFICATION_TAB_LIST,
  documentLabel,
  kindLabel,
  reasonLabel,
  type VerificationKindFilter,
  type VerificationTabKey,
} from '@/lib/verifications';
import { cn } from '@/lib/utils';
import { EndsIn, NameMatch, ResubmissionFlag } from './verification-bits';

const BASE = '/admin/verifications';

const EMPTY: Record<VerificationTabKey, { title: string; body: string }> = {
  pending: { title: 'Nothing waiting', body: 'IDs and business licences appear here as listers submit them.' },
  approved: { title: 'No approved documents', body: 'Approved IDs and licences, each holding a badge until it ends or is revoked.' },
  expiring: { title: 'Nothing ends soon', body: 'Approved documents that end within 30 days are listed here. The lister is reminded at 30 and 7 days.' },
  rejected: { title: 'No rejected documents', body: 'Documents you send back are listed here until the lister submits again.' },
  revoked: { title: 'No revoked documents', body: 'Revocations, and documents that ended, are listed here, newest first.' },
};

export function queueHref(tab: VerificationTabKey, kind: VerificationKindFilter | null, page = 1): string {
  const q = new URLSearchParams();
  if (tab !== 'pending') q.set('tab', tab);
  if (kind) q.set('kind', kind);
  if (page > 1) q.set('page', String(page));
  const s = q.toString();
  return s ? `${BASE}?${s}` : BASE;
}

function detailHref(id: string, tab: VerificationTabKey): string {
  return tab === 'pending' ? `${BASE}/${id}` : `${BASE}/${id}?tab=${tab}`;
}

function DecisionCell({ row, tab }: { row: VerificationQueue['rows'][number]; tab: VerificationTabKey }) {
  if (tab === 'pending') return <Age since={row.submitted_at} />;
  if (tab === 'approved' || tab === 'expiring') {
    return (
      <div className="flex flex-col gap-0.5">
        <EndsIn expiresOn={row.expires_on} />
        {row.decided_at ? (
          <span className="text-xs text-muted-foreground">
            {row.decided_by_name ? `${row.decided_by_name} · ` : ''}
            <Age since={row.decided_at} suffix="ago" tinted={false} />
          </span>
        ) : null}
      </div>
    );
  }
  return (
    <div className="flex max-w-xs flex-col gap-0.5">
      <span className="text-sm text-foreground">{reasonLabel(row.reason_code)}</span>
      {row.decided_at ? (
        <span className="text-xs text-muted-foreground">
          {row.decided_by_name ? `${row.decided_by_name} · ` : row.reason_code === 'expired' ? 'Ended on its own · ' : ''}
          <Age since={row.decided_at} suffix="ago" tinted={false} />
        </span>
      ) : null}
    </div>
  );
}

export function VerificationQueueView({
  queue,
  counts,
  tab,
  kind,
}: {
  queue: VerificationQueue;
  counts: VerificationCounts;
  tab: VerificationTabKey;
  kind: VerificationKindFilter | null;
}) {
  const pages = Math.max(Math.ceil(queue.total / queue.page_size), 1);
  const empty = EMPTY[tab];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-foreground">
          <FileCheck2 className="h-6 w-6 text-indigo-500" /> Verifications
        </h1>
        <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
          Review the IDs and business licences listers submit. Approving grants the Verified Owner or Verified Agency badge until the
          document ends; revoking removes it at once. The lister is told about every decision.
        </p>
      </div>

      <nav aria-label="Verification queues" className="w-full border-b border-border">
        <div className="no-scrollbar flex items-center gap-6 overflow-x-auto">
          {VERIFICATION_TAB_LIST.map((t) => {
            const active = t.key === tab;
            const n = counts[t.key];
            return (
              <Link
                key={t.key}
                href={queueHref(t.key, kind)}
                title={t.hint}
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
                    (t.key === 'pending' || t.key === 'expiring') && n > 0 ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300' : 'bg-muted text-muted-foreground',
                  )}
                >
                  {n}
                </span>
                {active ? <span className="absolute -bottom-px left-0 right-0 h-0.5 rounded-t-full bg-indigo-500" /> : null}
              </Link>
            );
          })}
        </div>
      </nav>

      <div className="flex items-center gap-2 text-sm" role="group" aria-label="Filter by kind">
        <span className="text-muted-foreground">Show</span>
        {([[null, 'All'], ['identity', 'ID checks'], ['business_license', 'Business licences']] as const).map(([k, label]) => (
          <Link
            key={label}
            href={queueHref(tab, k)}
            aria-current={kind === k ? 'true' : undefined}
            className={cn(
              'rounded-full border px-3 py-1 text-xs font-medium',
              kind === k ? 'border-indigo-500/40 bg-indigo-500/10 text-indigo-600 dark:text-indigo-300' : 'border-border text-muted-foreground hover:bg-muted',
            )}
          >
            {label}
          </Link>
        ))}
      </div>

      <Card className="border-border bg-card shadow-none">
        <CardContent className="p-0">
          <Table>
            <TableHeader className="border-border">
              <TableRow className="border-border hover:bg-transparent">
                <TableHead className="pl-6 text-muted-foreground">Document</TableHead>
                <TableHead className="text-muted-foreground">Person or agency</TableHead>
                <TableHead className="text-muted-foreground">Name check</TableHead>
                <TableHead className="text-muted-foreground">
                  {tab === 'pending' ? 'In queue' : tab === 'approved' || tab === 'expiring' ? 'Document ends' : 'Decision'}
                </TableHead>
                <TableHead className="pr-6 text-right text-muted-foreground">
                  <span className="sr-only">Open</span>
                </TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {queue.rows.length === 0 ? (
                <TableRow className="border-border hover:bg-transparent">
                  <TableCell colSpan={5} className="py-16 text-center">
                    <Layers className="mx-auto mb-3 h-8 w-8 text-muted-foreground/50" aria-hidden />
                    <p className="text-sm font-medium text-foreground">{empty.title}</p>
                    <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">{empty.body}</p>
                  </TableCell>
                </TableRow>
              ) : (
                queue.rows.map((r) => (
                  <TableRow key={r.verification_id} className="border-border align-top hover:bg-muted/40">
                    <TableCell className="pl-6">
                      <Link href={detailHref(r.verification_id, tab)} className="group block">
                        <p className="text-sm font-medium text-foreground group-hover:underline">{kindLabel(r.kind)}</p>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {documentLabel(r.document_type)} · {r.document_no ?? 'no number'} · {r.evidence_count} {r.evidence_count === 1 ? 'file' : 'files'}
                        </p>
                        {r.resubmission ? <div className="mt-1"><ResubmissionFlag /></div> : null}
                      </Link>
                    </TableCell>
                    <TableCell>
                      <Link href={`/admin/users/${r.profile_id}`} className="text-sm font-medium text-foreground hover:underline">
                        {r.profile_name}
                      </Link>
                      <p className="text-xs capitalize text-muted-foreground">{r.account_type ?? 'No account type'}</p>
                      {r.agency_name ? <p className="text-xs text-muted-foreground">{r.agency_name}</p> : null}
                    </TableCell>
                    <TableCell>
                      <p className="mb-0.5 line-clamp-1 max-w-[14rem] text-sm text-foreground">{r.name_on_document ?? 'No name given'}</p>
                      <NameMatch match={r.name_match} />
                    </TableCell>
                    <TableCell>
                      <DecisionCell row={r} tab={tab} />
                    </TableCell>
                    <TableCell className="pr-6 text-right">
                      <Link
                        href={detailHref(r.verification_id, tab)}
                        className="inline-flex items-center rounded-lg border border-border px-3 py-1.5 text-sm text-foreground hover:bg-muted"
                      >
                        {tab === 'pending' ? 'Review' : 'View'}
                      </Link>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {pages > 1 ? (
        <div className="flex items-center justify-between text-sm text-muted-foreground">
          <span>
            Page {queue.page} of {pages} · {queue.total} documents
          </span>
          <div className="flex gap-2">
            <PageLink disabled={queue.page <= 1} href={queueHref(tab, kind, queue.page - 1)} label="Previous page">
              <ChevronLeft className="h-4 w-4" />
            </PageLink>
            <PageLink disabled={queue.page >= pages} href={queueHref(tab, kind, queue.page + 1)} label="Next page">
              <ChevronRight className="h-4 w-4" />
            </PageLink>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function PageLink({ disabled, href, label, children }: { disabled: boolean; href: string; label: string; children: React.ReactNode }) {
  const cls = 'inline-flex h-8 w-8 items-center justify-center rounded-lg border border-border';
  if (disabled) return <span aria-disabled className={cn(cls, 'opacity-40')}>{children}</span>;
  return (
    <Link href={href} aria-label={label} className={cn(cls, 'hover:bg-muted')}>
      {children}
    </Link>
  );
}
