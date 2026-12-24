'use client';

import { ListingRefText } from '@/components/listing-ref-text';
import { useMemo, useState, useTransition } from 'react';
import Image from 'next/image';
import { useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { Eye, MoreHorizontal, Pencil } from 'lucide-react';
import { resolveMediaUrl } from '@Gezalink/api/media-url';
import {
  archiveListingAction, bulkListingAction, cancelSubmissionAction, markClosedAction, pauseListingAction,
  reopenListingAction, resumeListingAction,
} from '@Gezalink/api/modules/listings/actions';
import { Link, useRouter } from '@/i18n/navigation';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { BoostDialog } from '@/components/dashboard/boost-dialog';
import { RenewDialog } from '@/components/dashboard/renew-dialog';
import { bulkEligibility, editHref, isPubliclyViewable, rowActions, type RowAction } from '@/lib/dashboard';
import { errorKey } from '@/lib/lister-errors';
import { ownerStatusKey, ownerStatusVariant } from '@/lib/owner-listing-status';
import { formatEtb, formatShortDate, priceUnitForPurpose } from '@/lib/utils';

export interface DashboardRow {
  id: string;
  reference_number: string;
  title: string;
  price: string;
  purpose: string;
  status: string;
  subcity_name: string | null;
  city_name: string | null;
  cover_url: string | null;
  photo_count: number;
  expires_at: string | null;
  pending_revision_id: string | null;
}

/** What decides whether a row offers Boost (`rowActions`). Absent, no row does. */
export interface BoostAccess {
  flags: Record<string, boolean>;
  /** Listings with a boost running or queued, which the sheet still manages while boosts are off sale. */
  boostedIds: readonly string[];
}

export function ListingsTable({ rows, boost, canEdit = true }: {
  rows: DashboardRow[];
  boost?: BoostAccess;
  /** `v2_listing_wizard`: no way into the wizard while it is off (dec-23 2.3). */
  canEdit?: boolean;
}) {
  const t = useTranslations('dashboard');
  const owner = useTranslations('owner');
  const router = useRouter();
  const [selected, setSelected] = useState<string[]>([]);
  const [pending, start] = useTransition();
  const [confirmingArchive, setConfirmingArchive] = useState(false);
  // a renewal takes a new slot, so it asks what that costs first (S4.4)
  const [renewing, setRenewing] = useState<{ id: string; title: string } | null>(null);
  // the Boost sheet (S4.5): what the listing can take, what is running, and what the lister holds or can buy
  const [boosting, setBoosting] = useState<{ id: string; title: string } | null>(null);

  const chosen = useMemo(() => rows.filter((r) => selected.includes(r.id)), [rows, selected]);
  const eligible = useMemo(() => bulkEligibility(chosen), [chosen]);
  const allSelected = rows.length > 0 && selected.length === rows.length;

  const toggle = (id: string) => setSelected((s) => (s.includes(id) ? s.filter((x) => x !== id) : [...s, id]));

  const fail = (error: { code?: string; message?: string } | null | undefined) =>
    toast.error(t(errorKey('dashboard', error) as never));

  const runRow = (row: DashboardRow, action: RowAction) => {
    if (action === 'renew') return setRenewing({ id: row.id, title: row.title });
    if (action === 'boost') return setBoosting({ id: row.id, title: row.title });
    if (action === 'pay') return router.push(`/dashboard/listings/${row.id}/pay`);
    return start(async () => {
      const result = await {
        pause: () => pauseListingAction(row.id),
        resume: () => resumeListingAction(row.id),
        reopen: () => reopenListingAction(row.id),
        archive: () => archiveListingAction(row.id),
        rented: () => markClosedAction({ id: row.id, outcome: 'rented' }),
        sold: () => markClosedAction({ id: row.id, outcome: 'sold' }),
        cancelSubmission: () => cancelSubmissionAction(row.id),
      }[action]();
      if (result.error) {
        fail(result.error);
        return;
      }
      toast.success(t('toastDone'));
      router.refresh();
    });
  };

  const runBulk = (action: 'pause' | 'resume' | 'renew' | 'archive') =>
    start(async () => {
      const ids = eligible[action];
      setConfirmingArchive(false);
      const result = await bulkListingAction({ ids, action });
      if (result.error) {
        fail(result.error);
        return;
      }
      const ok = result.data.filter((r) => r.ok).length;
      toast.success(t('bulk.done', { ok, total: result.data.length }));
      const skipped = selected.length - ids.length;
      if (skipped > 0) toast.message(t('bulk.skipped', { count: skipped }));
      // with billing on, a renewal that needs a new payment is chosen one listing at a time (a duration each)
      const needPayment = result.data.filter((r) => r.code === 'duration_required').length;
      if (needPayment > 0) toast.message(t('bulk.needsPayment', { count: needPayment }));
      setSelected([]);
      router.refresh();
    });

  const bulkActions = (['pause', 'resume', 'renew', 'archive'] as const).filter((a) => eligible[a].length > 0);

  return (
    <div className="space-y-3">
      {selected.length > 0 && (
        <div role="region" aria-label={t('bulk.selected', { count: selected.length })} className="flex flex-wrap items-center gap-2 rounded-xl border border-brand/30 bg-brand-light/60 p-3">
          <p className="me-2 text-sm font-medium text-brand-text">{t('bulk.selected', { count: selected.length })}</p>
          {confirmingArchive ? (
            <>
              <span className="text-sm text-foreground">{t('bulk.confirmArchive')}</span>
              <Button variant="destructive" size="md" disabled={pending} onClick={() => runBulk('archive')}>{t('bulk.confirm')}</Button>
              <Button variant="outline" size="md" onClick={() => setConfirmingArchive(false)}>{t('bulk.cancel')}</Button>
            </>
          ) : (
            <>
              {bulkActions.map((a) => (
                <Button
                  key={a}
                  variant={a === 'archive' ? 'destructive' : 'outline'}
                  size="md"
                  disabled={pending}
                  onClick={() => (a === 'archive' ? setConfirmingArchive(true) : runBulk(a))}
                >
                  {t(`bulk.${a}`)} ({eligible[a].length})
                </Button>
              ))}
              <Button variant="ghost" size="md" onClick={() => setSelected([])}>{t('bulk.clear')}</Button>
            </>
          )}
        </div>
      )}

      <div className="overflow-hidden rounded-2xl border border-border bg-card shadow-sm">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10">
                <Checkbox
                  aria-label={t('table.selectAll')}
                  checked={allSelected}
                  onCheckedChange={() => setSelected(allSelected ? [] : rows.map((r) => r.id))}
                />
              </TableHead>
              <TableHead>{t('table.listing')}</TableHead>
              <TableHead>{t('table.status')}</TableHead>
              <TableHead className="hidden text-end sm:table-cell">{t('table.price')}</TableHead>
              <TableHead className="hidden md:table-cell">{t('table.ends')}</TableHead>
              <TableHead className="w-24 text-end"><span className="sr-only">{t('table.actions')}</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((r) => {
              const cover = resolveMediaUrl(r.cover_url);
              const statusKey = ownerStatusKey(r.status);
              const title = r.title.trim() || t('untitled');
              const actions = rowActions(r.status, r.purpose, { flags: boost?.flags ?? {}, hasBoost: boost?.boostedIds.includes(r.id) ?? false });
              return (
                <TableRow key={r.id} data-state={selected.includes(r.id) ? 'selected' : undefined}>
                  <TableCell>
                    <Checkbox aria-label={t('table.selectRow', { title })} checked={selected.includes(r.id)} onCheckedChange={() => toggle(r.id)} />
                  </TableCell>
                  <TableCell>
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="relative size-14 shrink-0 overflow-hidden rounded-lg bg-muted">
                        {cover ? <Image src={cover} alt="" fill sizes="56px" className="object-cover" /> : null}
                      </div>
                      <div className="min-w-0">
                        {canEdit ? (
                          <Link href={editHref(r.id)} className="block truncate rounded-sm font-semibold outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring/50">
                            {title}
                          </Link>
                        ) : (
                          <p className="truncate font-semibold">{title}</p>
                        )}
                        <ListingRefText value={r.reference_number} className="block" />
                        <p className="truncate text-xs text-muted-foreground">
                          {[r.subcity_name, r.city_name].filter(Boolean).join(', ')}
                          {r.subcity_name || r.city_name ? ' · ' : ''}
                          {t('photoCount', { count: r.photo_count })}
                        </p>
                        {r.pending_revision_id && <Badge variant="warning" size="sm" className="mt-1">{t('revisionBadge')}</Badge>}
                      </div>
                    </div>
                  </TableCell>
                  <TableCell>
                    <Badge variant={ownerStatusVariant(r.status)}>{statusKey ? owner(statusKey as never) : r.status}</Badge>
                  </TableCell>
                  <TableCell className="hidden text-end tabular-nums sm:table-cell">
                    {Number(r.price) > 0 ? formatEtb(r.price, priceUnitForPurpose(r.purpose as 'rent' | 'sale')) : '—'}
                  </TableCell>
                  <TableCell className="hidden text-muted-foreground md:table-cell">{r.expires_at ? formatShortDate(r.expires_at) : '—'}</TableCell>
                  <TableCell className="text-end">
                    <div className="flex items-center justify-end gap-1">
                      {canEdit && (
                        <Link href={editHref(r.id)} aria-label={`${t('row.edit')}: ${title}`} className={buttonVariants({ variant: 'ghost', size: 'icon' })}>
                          <Pencil aria-hidden />
                        </Link>
                      )}
                      {actions.length > 0 || isPubliclyViewable(r.status) ? (
                        <DropdownMenu>
                          <DropdownMenuTrigger className={buttonVariants({ variant: 'ghost', size: 'icon' })} aria-label={t('row.more', { title })} disabled={pending}>
                            <MoreHorizontal aria-hidden />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end">
                            {isPubliclyViewable(r.status) && (
                              <DropdownMenuItem render={<Link href={`/listings/${r.id}`} />}>
                                <Eye aria-hidden /> {t('row.view')}
                              </DropdownMenuItem>
                            )}
                            {isPubliclyViewable(r.status) && actions.length > 0 && <DropdownMenuSeparator />}
                            {actions.map((a) => (
                              <DropdownMenuItem
                                key={a}
                                variant={a === 'archive' ? 'destructive' : undefined}
                                onClick={() => runRow(r, a)}
                              >
                                {t(`row.${a === 'rented' ? 'markRented' : a === 'sold' ? 'markSold' : a}`)}
                              </DropdownMenuItem>
                            ))}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      ) : null}
                    </div>
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      <RenewDialog listing={renewing} onClose={() => setRenewing(null)} />
      <BoostDialog listing={boosting} onClose={() => setBoosting(null)} />
    </div>
  );
}
