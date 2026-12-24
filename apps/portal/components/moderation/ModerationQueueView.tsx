import { ListingRefText } from '@/components/listing-ref-text';
import Link from 'next/link';
import { Building2, ChevronLeft, ChevronRight, ClipboardCheck, Flag, Layers } from 'lucide-react';
import type { ModerationCounts, ModerationQueue } from '@Gezalink/api/modules/listings';

import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { MODERATION_TABS, rejectionLabel, splitRejection, type ModerationTabKey } from '@/lib/moderation';
import { cn, formatETB, listingMediaUrl } from '@/lib/utils';
import { Age, CheckPills, TrustBadgeList } from './moderation-bits';

const BASE = '/admin/moderation/listings';

const EMPTY: Record<ModerationTabKey, { title: string; body: string }> = {
  pending: { title: 'Nothing waiting', body: 'Every submitted listing has a decision. New ones appear here as listers submit them.' },
  spot_check: { title: 'No samples to review', body: 'Auto-published listings are sampled at the rate set in System Config.' },
  rejected: { title: 'No rejected listings', body: 'Listings you send back for changes are listed here until the lister resubmits.' },
  removed: { title: 'No removed listings', body: 'Take-downs are listed here, newest first.' },
};

function detailHref(id: string, tab: ModerationTabKey) {
  return tab === 'pending' ? `${BASE}/${id}` : `${BASE}/${id}?tab=${tab}`;
}

function tabHref(tab: ModerationTabKey, page = 1) {
  const q = new URLSearchParams();
  if (tab !== 'pending') q.set('tab', tab);
  if (page > 1) q.set('page', String(page));
  const s = q.toString();
  return s ? `${BASE}?${s}` : BASE;
}

/** What the "decided" column says on each tab. */
function DecisionCell({ row, tab }: { row: ModerationQueue['rows'][number]; tab: ModerationTabKey }) {
  if (tab === 'pending' || tab === 'spot_check') {
    return (
      <div className="flex flex-col gap-0.5">
        <Age since={row.queued_at} />
        {row.has_pending_revision ? <span className="text-xs text-muted-foreground">Edit to a live listing</span> : null}
      </div>
    );
  }
  const rejection = tab === 'rejected' ? splitRejection(row.decision_reason) : null;
  const reason = rejection ? `${rejectionLabel(rejection.code)}${rejection.note ? `: ${rejection.note}` : ''}` : row.decision_reason;
  return (
    <div className="flex max-w-xs flex-col gap-0.5">
      <span className="text-sm text-foreground line-clamp-2">{reason ?? 'No reason recorded'}</span>
      <span className="text-xs text-muted-foreground">
        {row.decided_by_name ? `${row.decided_by_name} · ` : ''}
        <Age since={row.queued_at} suffix="ago" tinted={false} />
      </span>
    </div>
  );
}

export function ModerationQueueView({
  queue,
  counts,
  tab,
}: {
  queue: ModerationQueue;
  counts: ModerationCounts;
  tab: ModerationTabKey;
}) {
  const pages = Math.max(Math.ceil(queue.total / queue.page_size), 1);
  const empty = EMPTY[tab];
  const decidedTab = tab === 'rejected' || tab === 'removed';

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-foreground">
            <ClipboardCheck className="h-6 w-6 text-indigo-500" /> Listing moderation
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Review what listers submit, compare duplicate photos, and decide. The lister is told about every decision.
          </p>
        </div>
        <Link
          href="/admin/moderation/reports"
          className="inline-flex items-center gap-2 self-start rounded-lg border border-border bg-card px-3 py-2 text-sm text-foreground hover:bg-muted sm:self-auto"
        >
          <Flag className="h-4 w-4 text-amber-500" />
          Reports
          {counts.open_reports > 0 ? (
            <Badge variant="outline" className="border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300">
              {counts.open_reports} open
            </Badge>
          ) : null}
        </Link>
      </div>

      <nav aria-label="Moderation queues" className="w-full border-b border-border">
        <div className="no-scrollbar flex items-center gap-6 overflow-x-auto">
          {MODERATION_TABS.map((t) => {
            const active = t.key === tab;
            const n = counts[t.key];
            return (
              <Link
                key={t.key}
                href={tabHref(t.key)}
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
                    t.key === 'pending' && n > 0 ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300' : 'bg-muted text-muted-foreground',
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

      <Card className="border-border bg-card shadow-none">
        <CardContent className="p-0">
          <Table>
            <TableHeader className="border-border">
              <TableRow className="border-border hover:bg-transparent">
                <TableHead className="pl-6 text-muted-foreground">Listing</TableHead>
                <TableHead className="text-muted-foreground">Lister</TableHead>
                <TableHead className="text-muted-foreground">Checks</TableHead>
                <TableHead className="text-muted-foreground">{decidedTab ? 'Decision' : tab === 'spot_check' ? 'Sampled' : 'In queue'}</TableHead>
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
                  <TableRow key={`${r.listing_id}:${r.spot_check_id ?? ''}`} className="border-border align-top hover:bg-muted/40">
                    <TableCell className="pl-6">
                      <Link href={detailHref(r.listing_id, tab)} className="group flex items-start gap-3">
                        {r.cover_key ? (
                          // eslint-disable-next-line @next/next/no-img-element
                          <img
                            src={listingMediaUrl({ storage_url: r.cover_key, watermarked_url: null })}
                            alt=""
                            className="h-14 w-14 shrink-0 rounded-lg object-cover ring-1 ring-border"
                          />
                        ) : (
                          <div className="flex h-14 w-14 shrink-0 items-center justify-center rounded-lg bg-muted ring-1 ring-border">
                            <Building2 className="h-5 w-5 text-muted-foreground" aria-hidden />
                          </div>
                        )}
                        <div className="min-w-0">
                          <p className="line-clamp-1 text-sm font-medium text-foreground group-hover:underline">{r.title}</p>
                          <ListingRefText value={r.reference_number} className="block" />
                          <p className="mt-0.5 text-xs text-muted-foreground">
                            {formatETB(r.price)} · <span className="capitalize">{r.property_type}</span> · <span className="capitalize">{r.purpose}</span>
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {r.city_name} → {r.sub_city_name} · {r.photo_count} {r.photo_count === 1 ? 'photo' : 'photos'}
                          </p>
                          {r.open_reports > 0 ? (
                            <Badge variant="outline" className="mt-1 gap-1 border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300">
                              <Flag data-icon="inline-start" /> {r.open_reports} {r.open_reports === 1 ? 'report' : 'reports'}
                            </Badge>
                          ) : null}
                        </div>
                      </Link>
                    </TableCell>
                    <TableCell>
                      <Link href={`/admin/users/${r.owner_id}`} className="text-sm font-medium text-foreground hover:underline">
                        {r.owner_name}
                      </Link>
                      <p className="mb-1 text-xs capitalize text-muted-foreground">{r.owner_account_type ?? 'No account type'}</p>
                      <TrustBadgeList kinds={r.trust_kinds} />
                    </TableCell>
                    <TableCell>
                      <CheckPills checks={r.checks} />
                    </TableCell>
                    <TableCell>
                      <DecisionCell row={r} tab={tab} />
                    </TableCell>
                    <TableCell className="pr-6 text-right">
                      <Link
                        href={detailHref(r.listing_id, tab)}
                        className="inline-flex items-center rounded-lg border border-border px-3 py-1.5 text-sm text-foreground hover:bg-muted"
                      >
                        {decidedTab ? 'View' : 'Review'}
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
            Page {queue.page} of {pages} · {queue.total} listings
          </span>
          <div className="flex gap-2">
            <PageLink disabled={queue.page <= 1} href={tabHref(tab, queue.page - 1)} label="Previous page">
              <ChevronLeft className="h-4 w-4" />
            </PageLink>
            <PageLink disabled={queue.page >= pages} href={tabHref(tab, queue.page + 1)} label="Next page">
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
