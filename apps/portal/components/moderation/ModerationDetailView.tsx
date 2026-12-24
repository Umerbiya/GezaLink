'use client';

import { ListingRefText } from '@/components/listing-ref-text';
import React, { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertTriangle, ArrowLeft, Building2, CalendarDays, CheckCircle, CheckCircle2, Copy, Flag, Loader2, MapPin, RefreshCw,
  ShieldAlert, Trash2, User, UserX, XCircle,
} from 'lucide-react';
import { errorMessage, getBlockImpact, suspendUser } from '@Gezalink/api';
import type { ModerationDetail } from '@Gezalink/api/modules/listings';
import {
  approveListingAction, recheckListingAction, rejectListingAction, removeListingAction, reviewSpotCheckAction,
} from '@Gezalink/api/modules/listings/actions';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { formatDate } from '@/components/users/user-meta';
import { AMENITY_LABELS, CONSTRUCTION_STATUS_LABELS, ListingStatusBadge } from '@/components/listings/listing-meta';
import {
  CHECK_TITLES, decisionLabel, describeCheck, rejectionLabel, REJECTION_REASONS, type ModerationTabKey,
} from '@/lib/moderation';
import { cn, formatETB, listingMediaUrl } from '@/lib/utils';
import { Age, TrustBadgeList } from './moderation-bits';

const media = (key: string) => listingMediaUrl({ storage_url: key, watermarked_url: null });
const REMOVABLE = ['draft', 'pending_payment', 'pending_review', 'active', 'paused', 'under_offer', 'expired', 'rejected'];

type DialogKind = 'reject' | 'remove' | 'suspend' | 'spot_remove' | null;

const CHECK_ICON = {
  pass: { Icon: CheckCircle2, cls: 'text-emerald-600 dark:text-emerald-400' },
  warn: { Icon: AlertTriangle, cls: 'text-amber-600 dark:text-amber-400' },
  fail: { Icon: XCircle, cls: 'text-red-600 dark:text-red-400' },
} as const;

function closeness(distance: number): string {
  if (distance === 0) return 'Identical';
  if (distance <= 2) return 'Near-identical';
  return 'Very similar';
}

export function ModerationDetailView({ detail, backTab }: { detail: ModerationDetail; backTab: ModerationTabKey }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [reasonCode, setReasonCode] = useState<string>('');
  const [text, setText] = useState('');
  const [impact, setImpact] = useState<number | null>(null);

  const { listing, lister } = detail;
  const status = listing.status;
  const canDecide = status === 'pending_review';
  const canRemove = REMOVABLE.includes(status);
  const matchedIds = new Set(detail.photo_matches.map((m) => m.media_id));
  const back = backTab === 'pending' ? '/admin/moderation/listings' : `/admin/moderation/listings?tab=${backTab}`;
  const cover = detail.media.find((m) => m.is_primary) ?? detail.media[0];
  const meta = detail.metadata;
  const needsNote = reasonCode === 'other';
  const suspended = lister?.status === 'suspended';

  const closeDialog = () => {
    if (isPending) return;
    setDialog(null);
    setReasonCode('');
    setText('');
    setError(null);
  };

  const run = (key: string, fn: () => Promise<{ error: unknown }>, done?: string) => {
    setError(null);
    setNotice(null);
    setBusy(key);
    startTransition(async () => {
      const res = await fn();
      setBusy(null);
      if (res.error) {
        setError(errorMessage(res.error));
        return;
      }
      setDialog(null);
      setReasonCode('');
      setText('');
      if (done) setNotice(done);
      router.refresh();
    });
  };

  const openSuspend = () => {
    setError(null);
    setText('');
    setImpact(null);
    setDialog('suspend');
    if (lister) void getBlockImpact(lister.profile_id).then((r) => setImpact(r.data?.activeListings ?? null));
  };

  const submitDialog = () => {
    const note = text.trim();
    if (dialog === 'reject') {
      run('reject', () => rejectListingAction({ id: listing.id, reason_code: reasonCode, note: note || null }), 'Rejected. The lister has been notified.');
    } else if (dialog === 'remove') {
      run('remove', () => removeListingAction({ id: listing.id, reason: note }), 'Removed. The lister has been notified.');
    } else if (dialog === 'spot_remove' && detail.spot_check) {
      run('spot', () => reviewSpotCheckAction({ id: detail.spot_check!.id, outcome: 'removed', reason: note }), 'Removed. The lister has been notified.');
    } else if (dialog === 'suspend' && lister) {
      run('suspend', () => suspendUser(lister.profile_id, note), 'Account suspended.');
    }
  };

  const dialogCopy = {
    reject: { title: 'Reject listing', body: 'The lister is told the reason and can edit and resubmit. Their posting slot is returned.', cta: 'Reject listing', label: 'Note for the lister' },
    remove: { title: 'Remove listing', body: 'A take-down is final: the listing is hidden, the posting fee is not refunded and the lister cannot resubmit it. They see this reason.', cta: 'Remove listing', label: 'Reason the lister will see' },
    spot_remove: { title: 'Remove sampled listing', body: 'The listing is taken down and the sample is closed. The lister sees this reason.', cta: 'Remove listing', label: 'Reason the lister will see' },
    suspend: { title: 'Suspend user', body: 'They can still read their data but cannot post or change anything. Their live listings stay up until you remove them. Reinstate them from the Users page.', cta: 'Suspend user', label: 'Reason (kept in the audit log)' },
  } as const;
  const copy = dialog ? dialogCopy[dialog] : null;
  const canSubmit = dialog === 'reject' ? Boolean(reasonCode) && (!needsNote || Boolean(text.trim())) : Boolean(text.trim());

  return (
    <div className="space-y-6">
      <Link href={back} className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> Back to the queue
      </Link>

      <div className="flex flex-col justify-between gap-5 lg:flex-row lg:items-start">
        <div className="flex min-w-0 items-start gap-4">
          {cover ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={media(cover.storage_url)} alt="" className="h-20 w-20 shrink-0 rounded-xl object-cover ring-1 ring-border" />
          ) : (
            <div className="flex h-20 w-20 shrink-0 items-center justify-center rounded-xl bg-muted ring-1 ring-border">
              <Building2 className="h-7 w-7 text-muted-foreground" aria-hidden />
            </div>
          )}
          <div className="min-w-0 pt-0.5">
            <h1 className="text-2xl font-bold tracking-tight text-foreground">{listing.title}</h1>
            <ListingRefText value={listing.reference_number} className="text-sm" />
            <div className="mt-2 flex flex-wrap items-center gap-2">
              <ListingStatusBadge status={status} />
              {detail.review_queued_at && status === 'pending_review' ? (
                <span className="text-xs text-muted-foreground">
                  In the queue for <Age since={detail.review_queued_at} />
                </span>
              ) : null}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-sm text-muted-foreground">
              <span className="text-base font-semibold text-foreground">{formatETB(listing.price)}</span>
              <span className="capitalize">{listing.property_type} · {listing.purpose}</span>
              <span className="inline-flex items-center gap-1.5">
                <MapPin className="h-3.5 w-3.5 shrink-0" aria-hidden />
                {detail.city_name} → {detail.sub_city_name}
                {listing.neighborhood ? ` · ${listing.neighborhood}` : ''}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CalendarDays className="h-3.5 w-3.5 shrink-0" aria-hidden />
                Created {formatDate(listing.created_at)}
              </span>
            </div>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {canDecide ? (
            <>
              <Button
                size="sm"
                className="bg-emerald-600 text-white hover:bg-emerald-700"
                disabled={isPending}
                onClick={() => run('approve', () => approveListingAction(listing.id), 'Approved. The listing is live and the lister has been notified.')}
              >
                {busy === 'approve' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle className="h-3.5 w-3.5" />}
                Approve
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="border-red-500/20 text-red-600 hover:bg-red-500/10 hover:text-red-600 dark:text-red-400"
                disabled={isPending}
                onClick={() => { setError(null); setDialog('reject'); }}
              >
                <XCircle className="h-3.5 w-3.5" /> Reject
              </Button>
            </>
          ) : null}
          {canRemove ? (
            <Button
              variant="outline"
              size="sm"
              className="border-red-500/20 text-red-600 hover:bg-red-500/10 hover:text-red-600 dark:text-red-400"
              disabled={isPending}
              onClick={() => { setError(null); setDialog('remove'); }}
            >
              <Trash2 className="h-3.5 w-3.5" /> Remove
            </Button>
          ) : null}
          <Button
            variant="outline"
            size="sm"
            disabled={isPending}
            onClick={() => run('recheck', () => recheckListingAction(listing.id), 'Checks re-run.')}
            title="Run the six automated checks again, for example after the photos have been analysed"
          >
            {busy === 'recheck' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
            Re-run checks
          </Button>
        </div>
      </div>

      {error && !dialog ? (
        <div role="alert" className="rounded-lg border border-destructive/20 bg-destructive/10 px-4 py-3 text-sm text-destructive">{error}</div>
      ) : null}
      {notice ? (
        <div role="status" className="rounded-lg border border-emerald-500/20 bg-emerald-500/10 px-4 py-3 text-sm text-emerald-700 dark:text-emerald-300">{notice}</div>
      ) : null}

      {detail.decision ? (
        <div className="rounded-lg border border-amber-500/20 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-300">
          {status === 'removed' ? (
            <>
              <span className="font-medium">Removal reason:</span> {detail.decision.note}
            </>
          ) : (
            <>
              <span className="font-medium">Rejected: {rejectionLabel(detail.decision.code).toLowerCase()}.</span>{' '}
              {detail.decision.note}
            </>
          )}
        </div>
      ) : null}

      {detail.pending_revision ? (
        <div className="rounded-lg border border-indigo-500/20 bg-indigo-500/10 px-4 py-3 text-sm text-indigo-800 dark:text-indigo-300">
          <span className="font-medium">An edit to this live listing is waiting for review</span>
          {' '}({detail.pending_revision.reasons.map((r) => r.replace(/_/g, ' ')).join(', ')}). Seekers still see the version below.
        </div>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          {/* Automated checks */}
          <Card className="border-border bg-card shadow-none">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium text-muted-foreground">
                Automated checks
                {detail.checks.created_at ? (
                  <span className="ml-2 font-normal">
                    run {formatDate(detail.checks.created_at)} ({detail.checks.trigger})
                  </span>
                ) : null}
              </CardTitle>
            </CardHeader>
            <CardContent>
              {detail.checks.results.length === 0 ? (
                <p className="text-sm text-muted-foreground">No check has been recorded for this listing. Use Re-run checks.</p>
              ) : (
                <ul className="divide-y divide-border">
                  {detail.checks.results.map((c) => {
                    const { Icon, cls } = CHECK_ICON[c.status];
                    const lines = describeCheck(c.check, c.status, c.details);
                    return (
                      <li key={c.check} className="flex items-start gap-3 py-2.5">
                        <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', cls)} aria-hidden />
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-foreground">
                            {CHECK_TITLES[c.check] ?? c.check}
                            <span className="sr-only"> {c.status}</span>
                          </p>
                          {lines.length === 0 ? <p className="text-xs text-muted-foreground">Nothing found.</p> : lines.map((l) => (
                            <p key={l} className="text-xs text-muted-foreground">{l}</p>
                          ))}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </CardContent>
          </Card>

          {/* Duplicate photo comparison */}
          {detail.photo_matches.length > 0 ? (
            <Card className="border-amber-500/30 bg-card shadow-none">
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-sm font-medium text-amber-700 dark:text-amber-300">
                  <Copy className="h-4 w-4" aria-hidden /> Photos also found on other owners&apos; live listings ({detail.photo_matches.length})
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-4">
                {detail.photo_matches.map((m) => (
                  <div key={`${m.media_id}:${m.other_media_id}`} className="rounded-lg border border-border p-3">
                    <div className="grid grid-cols-2 gap-3">
                      <Figure src={media(m.media_key)} caption="This listing" />
                      <Figure src={media(m.other_key)} caption={`Listing by ${m.other_owner_name}`} />
                    </div>
                    <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs">
                      <span className="text-muted-foreground">
                        <Badge variant="outline" className="mr-2 border-amber-500/30 text-amber-700 dark:text-amber-300">
                          {closeness(m.distance)}
                        </Badge>
                        {m.distance} of 64 bits differ
                      </span>
                      <span className="text-muted-foreground">
                        <Link href={`/admin/moderation/listings/${m.other_listing_id}`} className="font-medium text-foreground hover:underline">
                          {m.other_title}
                        </Link>{' '}
                        <span className="capitalize">({m.other_status.replace(/_/g, ' ')})</span>
                        {' · '}
                        <Link href={`/admin/users/${m.other_owner_id}`} className="hover:underline">{m.other_owner_name}</Link>
                      </span>
                    </div>
                  </div>
                ))}
              </CardContent>
            </Card>
          ) : null}

          {/* The video, live or waiting for review (video audit, dec-20) */}
          {detail.video ? (
            <VideoCard
              video={detail.video}
              replaced={detail.video_replaced}
              live={detail.listing.status === 'active' || detail.listing.status === 'under_offer'}
            />
          ) : null}

          {/* Photos: what a pending revision changes (R3.5) */}
          {detail.photo_diff ? <PhotoDiffCard diff={detail.photo_diff} /> : null}

          {/* Photos */}
          <Card className="border-border bg-card shadow-none">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium text-muted-foreground">Photos ({detail.media.length})</CardTitle>
            </CardHeader>
            <CardContent>
              {detail.media.length === 0 ? (
                <p className="text-sm text-muted-foreground">No photos.</p>
              ) : (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {detail.media.map((m) => (
                    <a key={m.id} href={media(m.storage_url)} target="_blank" rel="noreferrer" className="group block">
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      <img
                        src={media(m.storage_url)}
                        alt=""
                        className={cn(
                          'aspect-[4/3] w-full rounded-lg object-cover ring-1',
                          matchedIds.has(m.id) ? 'ring-2 ring-amber-500' : 'ring-border',
                        )}
                      />
                      <p className="mt-1 flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                        {m.is_primary ? <span className="text-foreground">Cover</span> : null}
                        {m.waiting ? <span className="text-indigo-600 dark:text-indigo-400">Waiting for review</span> : null}
                        {m.width && m.height ? <span>{m.width} × {m.height}</span> : null}
                        {!m.analyzed ? <span className="text-amber-600 dark:text-amber-400">Not analysed</span> : null}
                        {m.is_blank ? <span className="text-red-600 dark:text-red-400">Blank</span> : null}
                        {matchedIds.has(m.id) ? <span className="text-amber-600 dark:text-amber-400">Duplicate</span> : null}
                      </p>
                    </a>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          <Card className="border-border bg-card shadow-none">
            <CardHeader className="pb-3"><CardTitle className="text-sm font-medium text-muted-foreground">Description</CardTitle></CardHeader>
            <CardContent className="whitespace-pre-wrap text-sm text-foreground">
              {listing.description || <span className="text-muted-foreground">No description.</span>}
              {listing.agent_display_name ? <p className="mt-3 text-xs text-muted-foreground">Agent shown: {listing.agent_display_name}</p> : null}
            </CardContent>
          </Card>

          {meta ? (
            <Card className="border-border bg-card shadow-none">
              <CardHeader className="pb-3"><CardTitle className="text-sm font-medium text-muted-foreground">Property</CardTitle></CardHeader>
              <CardContent className="space-y-3">
                <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                  <Fact label="Bedrooms" value={meta.bedrooms} />
                  <Fact label="Bathrooms" value={meta.bathrooms} />
                  <Fact label="Area" value={meta.area_sqm ? `${meta.area_sqm} m²` : '—'} />
                  <Fact label="Floors" value={meta.floor_count} />
                  <Fact label="Construction" value={CONSTRUCTION_STATUS_LABELS[listing.construction_status] ?? listing.construction_status} />
                  <Fact label="Woreda" value={meta.woreda ?? '—'} />
                  <Fact label="Negotiable" value={listing.is_negotiable ? 'Yes' : 'No'} />
                  <Fact label="Furnished" value={meta.is_furnished ? 'Yes' : 'No'} />
                </dl>
                <div className="flex flex-wrap gap-1.5">
                  {AMENITY_LABELS.filter((a) => meta[a.key as keyof typeof meta]).map((a) => (
                    <span key={a.key} className="rounded-md bg-muted px-2 py-0.5 text-xs text-foreground">{a.label}</span>
                  ))}
                </div>
              </CardContent>
            </Card>
          ) : null}
        </div>

        <div className="space-y-6">
          {detail.spot_check ? (
            <Card className="border-indigo-500/30 bg-card shadow-none">
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-sm font-medium text-indigo-700 dark:text-indigo-300">
                  <ShieldAlert className="h-4 w-4" aria-hidden /> Spot-check
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3 text-sm">
                <p className="text-muted-foreground">
                  Published automatically and sampled {formatDate(detail.spot_check.sampled_at)}. Look at it as a seeker would.
                </p>
                <div className="flex flex-wrap gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={isPending}
                    onClick={() => run('spot', () => reviewSpotCheckAction({ id: detail.spot_check!.id, outcome: 'confirmed' }), 'Spot-check closed. The listing stays live.')}
                  >
                    {busy === 'spot' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle className="h-3.5 w-3.5" />}
                    Looks fine
                  </Button>
                  <Button
                    size="sm"
                    variant="outline"
                    className="border-red-500/20 text-red-600 hover:bg-red-500/10 hover:text-red-600 dark:text-red-400"
                    disabled={isPending}
                    onClick={() => { setError(null); setDialog('spot_remove'); }}
                  >
                    <Trash2 className="h-3.5 w-3.5" /> Remove
                  </Button>
                </div>
              </CardContent>
            </Card>
          ) : null}

          <Card className="border-border bg-card shadow-none">
            <CardHeader className="pb-3"><CardTitle className="text-sm font-medium text-muted-foreground">Lister</CardTitle></CardHeader>
            <CardContent className="space-y-3 text-sm">
              {lister ? (
                <>
                  <div>
                    <Link href={`/admin/users/${lister.profile_id}`} className="inline-flex items-center gap-1.5 font-medium text-foreground hover:underline">
                      <User className="h-3.5 w-3.5" aria-hidden /> {lister.full_name}
                    </Link>
                    <p className="text-xs capitalize text-muted-foreground">
                      {lister.account_type ?? 'No account type'}
                      {lister.agency_name ? ` · ${lister.agency_name}` : ''}
                      {' · member since '}{formatDate(lister.member_since).split(',').slice(0, 2).join(',')}
                    </p>
                    {suspended ? <Badge variant="destructive" className="mt-1">Suspended</Badge> : null}
                  </div>
                  <TrustBadgeList kinds={lister.trust_kinds} />
                  <dl className="grid grid-cols-2 gap-x-3 gap-y-2">
                    <Fact label="Listings" value={lister.listings_total} />
                    <Fact label="Live now" value={lister.listings_live} />
                    <Fact label="Rejected before" value={lister.rejections} tone={lister.rejections > 0 ? 'warn' : undefined} />
                    <Fact label="Removed before" value={lister.removals} tone={lister.removals > 0 ? 'bad' : undefined} />
                    <Fact label="Open reports" value={lister.open_reports} tone={lister.open_reports > 0 ? 'warn' : undefined} />
                    <Fact label="Last removal" value={lister.last_removed_at ? formatDate(lister.last_removed_at).split(',').slice(0, 2).join(',') : '—'} />
                  </dl>
                  {!suspended ? (
                    <Button
                      size="sm"
                      variant="outline"
                      className="w-full border-red-500/20 text-red-600 hover:bg-red-500/10 hover:text-red-600 dark:text-red-400"
                      disabled={isPending}
                      onClick={openSuspend}
                    >
                      <UserX className="h-3.5 w-3.5" /> Suspend user
                    </Button>
                  ) : null}
                </>
              ) : (
                <p className="text-muted-foreground">The lister&apos;s profile could not be loaded.</p>
              )}
            </CardContent>
          </Card>

          {detail.reports.length > 0 ? (
            <Card className="border-border bg-card shadow-none">
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center justify-between text-sm font-medium text-muted-foreground">
                  <span className="flex items-center gap-2"><Flag className="h-4 w-4 text-amber-500" aria-hidden /> Reports ({detail.reports.length})</span>
                  <Link href="/admin/moderation/reports" className="text-xs font-normal hover:text-foreground hover:underline">Triage</Link>
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                {detail.reports.map((r) => (
                  <div key={r.id} className="text-xs">
                    <p className="text-foreground">
                      {r.reasons.map((x) => x.replace(/_/g, ' ')).join(', ')}
                      <span className="text-muted-foreground"> · {r.status.replace(/_/g, ' ')}</span>
                    </p>
                    {r.note ? <p className="italic text-muted-foreground">“{r.note}”</p> : null}
                    <p className="text-muted-foreground">{r.reporter_name ?? 'Anonymous'} · {formatDate(r.created_at)}</p>
                  </div>
                ))}
              </CardContent>
            </Card>
          ) : null}

          <Card className="border-border bg-card shadow-none">
            <CardHeader className="pb-3"><CardTitle className="text-sm font-medium text-muted-foreground">Activity</CardTitle></CardHeader>
            <CardContent className="space-y-2">
              {detail.decisions.length === 0 ? (
                <p className="text-xs text-muted-foreground">No decisions recorded.</p>
              ) : (
                detail.decisions.map((d) => (
                  <div key={d.id} className="text-xs">
                    <span className="font-medium text-foreground">{decisionLabel(d.action)}</span>
                    <span className="text-muted-foreground"> · {d.actor_name ?? 'System'} · {formatDate(d.created_at)}</span>
                    {d.note ? <p className="text-muted-foreground">{d.note}</p> : null}
                  </div>
                ))
              )}
            </CardContent>
          </Card>

          {detail.price_history.length > 0 ? (
            <Card className="border-border bg-card shadow-none">
              <CardHeader className="pb-3"><CardTitle className="text-sm font-medium text-muted-foreground">Price history</CardTitle></CardHeader>
              <CardContent className="space-y-1.5 text-xs">
                {detail.price_history.map((h) => (
                  <p key={h.changed_at} className="text-muted-foreground">
                    {formatDate(h.changed_at)}: {formatETB(h.old_price)} → <span className="text-foreground">{formatETB(h.new_price)}</span>
                  </p>
                ))}
              </CardContent>
            </Card>
          ) : null}
        </div>
      </div>

      <Dialog open={dialog !== null} onOpenChange={(v) => { if (!v) closeDialog(); }}>
        <DialogContent className="max-w-md">
          {copy ? (
            <>
              <DialogHeader>
                <DialogTitle>{copy.title}</DialogTitle>
                <DialogDescription>{copy.body}</DialogDescription>
              </DialogHeader>

              {dialog === 'reject' ? (
                <fieldset className="space-y-1.5">
                  <legend className="mb-1 text-sm font-medium text-foreground">Reason</legend>
                  {REJECTION_REASONS.map((r) => (
                    <label
                      key={r.code}
                      className={cn(
                        'flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2 text-sm transition-colors',
                        reasonCode === r.code ? 'border-primary/50 bg-primary/5' : 'border-border hover:bg-muted/50',
                      )}
                    >
                      <input
                        type="radio"
                        name="reason_code"
                        value={r.code}
                        checked={reasonCode === r.code}
                        onChange={() => setReasonCode(r.code)}
                        className="mt-1"
                      />
                      <span>
                        <span className="font-medium text-foreground">{r.label}</span>
                        <span className="block text-xs text-muted-foreground">{r.hint}</span>
                      </span>
                    </label>
                  ))}
                </fieldset>
              ) : null}

              {dialog === 'suspend' && impact !== null && impact > 0 ? (
                <p className="rounded-lg bg-amber-500/10 px-3 py-2 text-xs text-amber-800 dark:text-amber-300">
                  They have {impact} live {impact === 1 ? 'listing' : 'listings'}. {impact === 1 ? 'It stays' : 'They stay'} up until removed.
                </p>
              ) : null}

              <div className="space-y-1.5">
                <label htmlFor="moderation-text" className="text-sm font-medium text-foreground">
                  {copy.label}
                  {dialog === 'reject' && !needsNote ? <span className="font-normal text-muted-foreground"> (optional)</span> : null}
                </label>
                <Textarea id="moderation-text" value={text} onChange={(e) => setText(e.target.value)} rows={3} className="resize-none" />
              </div>
              {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
              <DialogFooter className="gap-2">
                <Button variant="ghost" onClick={closeDialog} disabled={isPending}>Cancel</Button>
                <Button variant="destructive" disabled={isPending || !canSubmit} onClick={submitDialog}>
                  {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  {copy.cta}
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

/**
 * The listing's video. Nothing machine-checks a video, so a moderator watching it is the review: it says whether seekers see it now
 * or only once the pending edit is approved. The file is fetched only when played (`preload="none"`).
 */
function VideoCard({
  video,
  replaced,
  live,
}: {
  video: NonNullable<ModerationDetail['video']>;
  /** The live video this one replaces when approved: seekers see it now, and it is deleted on approval. */
  replaced: ModerationDetail['video_replaced'];
  live: boolean;
}) {
  const player = (v: NonNullable<ModerationDetail['video']>, testId?: string) => (
    <div data-testid={testId}>
      {v.status === 'ready' ? (
        <video controls preload="none" playsInline poster={media(v.poster_key)} className="aspect-video w-full rounded-lg bg-black">
          <source src={media(v.storage_url)} />
        </video>
      ) : (
        <p className="text-sm text-muted-foreground">The upload was never completed, so there is no file to watch yet.</p>
      )}
    </div>
  );
  const mb = video.size_bytes ? `${(video.size_bytes / (1024 * 1024)).toFixed(1)} MB` : null;
  return (
    <Card className="border-border bg-card shadow-none" data-testid="moderation-video">
      <CardHeader className="pb-3">
        <CardTitle className="flex flex-wrap items-center gap-x-2 text-sm font-medium text-muted-foreground">
          Video
          {video.waiting ? (
            <span className="text-xs font-normal text-indigo-600 dark:text-indigo-400">
              {replaced
                ? 'Replacement waiting for review: seekers keep the current video until this edit is approved, then it is deleted'
                : 'Waiting for review: seekers cannot see it until this edit is approved'}
            </span>
          ) : (
            <span className="text-xs font-normal">{live ? 'Live' : 'Goes live with the listing'}</span>
          )}
          {mb ? <span className="text-xs font-normal">{mb}</span> : null}
        </CardTitle>
      </CardHeader>
      <CardContent className={replaced ? 'grid gap-4 sm:grid-cols-2' : undefined}>
        {replaced ? (
          <div>
            <p className="mb-2 text-xs font-medium text-muted-foreground">Live now (replaced on approval)</p>
            {player(replaced, 'moderation-video-replaced')}
          </div>
        ) : null}
        <div>
          {replaced ? <p className="mb-2 text-xs font-medium text-muted-foreground">New</p> : null}
          {player(video, 'moderation-video-player')}
        </div>
      </CardContent>
    </Card>
  );
}

/** The photos a pending revision changes: what seekers see now beside what they will see once it is applied. */
function PhotoDiffCard({ diff }: { diff: NonNullable<ModerationDetail['photo_diff']> }) {
  const added = new Set(diff.added);
  const removed = new Set(diff.removed);
  const column = (title: string, items: ModerationDetail['media'], tag: (m: ModerationDetail['media'][number]) => string | null) => (
    <div data-testid={`photo-diff-${title.toLowerCase().replace(/\s+/g, '-')}`}>
      <p className="mb-2 text-xs font-medium text-muted-foreground">{title} ({items.length})</p>
      <div className="grid grid-cols-2 gap-2">
        {items.map((m) => {
          const label = tag(m);
          return (
            <figure key={m.id}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={media(m.storage_url)}
                alt=""
                className={cn('aspect-[4/3] w-full rounded-md object-cover ring-1', label ? 'ring-2 ring-indigo-500' : 'ring-border')}
              />
              <figcaption className="mt-1 flex flex-wrap gap-x-2 text-xs text-muted-foreground">
                {m.is_primary ? <span className="text-foreground">Cover</span> : null}
                {label ? <span className="text-indigo-600 dark:text-indigo-400">{label}</span> : null}
                {!m.analyzed ? <span className="text-amber-600 dark:text-amber-400">Not analysed</span> : null}
                {m.is_blank ? <span className="text-red-600 dark:text-red-400">Blank</span> : null}
              </figcaption>
            </figure>
          );
        })}
      </div>
    </div>
  );
  return (
    <Card className="border-indigo-500/30 bg-card shadow-none">
      <CardHeader className="pb-3">
        <CardTitle className="text-sm font-medium text-muted-foreground">
          Photos in this edit: {diff.added.length} new, {diff.removed.length} taken down
        </CardTitle>
      </CardHeader>
      <CardContent className="grid gap-4 sm:grid-cols-2">
        {column('Seekers see now', diff.live, (m) => (removed.has(m.id) ? 'Taken down on apply' : null))}
        {column('After apply', diff.after, (m) => (added.has(m.id) ? 'New' : null))}
      </CardContent>
    </Card>
  );
}

function Figure({ src, caption }: { src: string; caption: string }) {
  return (
    <figure>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={src} alt={caption} className="aspect-[4/3] w-full rounded-md object-cover ring-1 ring-border" />
      <figcaption className="mt-1 truncate text-xs text-muted-foreground">{caption}</figcaption>
    </figure>
  );
}

function Fact({ label, value, tone }: { label: string; value: React.ReactNode; tone?: 'warn' | 'bad' }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd
        className={cn(
          'text-foreground',
          tone === 'warn' && 'text-amber-700 dark:text-amber-300',
          tone === 'bad' && 'font-semibold text-red-600 dark:text-red-400',
        )}
      >
        {value}
      </dd>
    </div>
  );
}
