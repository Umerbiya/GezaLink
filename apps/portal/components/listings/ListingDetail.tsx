'use client';

import React, { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { approveListing, rejectListing, removeListing, errorMessage } from '@Gezalink/api';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription,
} from '@/components/ui/dialog';
import {
  ArrowLeft, Building2, MapPin, CalendarDays, CheckCircle, XCircle, Trash2, Loader2, Heart, User,
} from 'lucide-react';
import { ListingStatusBadge, AMENITY_LABELS, CONSTRUCTION_STATUS_LABELS, type AmenityFlags } from './listing-meta';
import { formatETB, listingMediaUrl } from '@/lib/utils';
import { formatDate } from '@/components/users/user-meta';

/** `listing.approve`, `listing.reject` and `listing.remove`: Admin and Moderator. Finance reads. */
const MODERATION_ROLES = ['admin', 'moderator'];

interface ListingDetailProps {
  listing: {
    id: string;
    title: string;
    description: string | null;
    price: string;
    status: string;
    category: string | null;
    property_type: string;
    purpose: string;
    is_negotiable: boolean;
    show_map: boolean;
    construction_status: string;
    rejection_reason: string | null;
    neighborhood: string | null;
    agent_display_name: string | null;
    created_at: Date;
    published_at: Date | null;
    expires_at: Date | null;
    sub_city: { name: string; city: { name: string } };
    property_metadata: (AmenityFlags & {
      woreda: string | null;
      bedrooms: number;
      bathrooms: number;
      kitchens: number | null;
      area_sqm: string | null;
      floor_count: number;
    }) | null;
    owner: { id: string; full_name: string; phone_number: string | null; account_type: string | null };
    media: Array<{ id: string; storage_url: string; watermarked_url: string | null; is_primary: boolean }>;
    price_history: Array<{ id: string; old_price: string; new_price: string; changed_at: Date }>;
    _count: { user_favorites: number };
    auditLogs: Array<{ id: string; action: string; note: string | null; created_at: Date }>;
  };
  video: { id: string; storage_url: string; status: string } | null;
  actorId: string;
  actorRole: string;
}

type Dialog = 'reject' | 'remove' | null;

export function ListingDetail({ listing, video, actorId, actorRole }: ListingDetailProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [reason, setReason] = useState('');

  // Separation of duties: staff cannot act on a listing that is theirs (the matrix refuses it as well).
  const canModerate = MODERATION_ROLES.includes(actorRole) && listing.owner.id !== actorId;
  const removable = !['rented', 'sold', 'removed', 'archived'].includes(listing.status);
  const meta = listing.property_metadata;
  const cover = listing.media.find((m) => m.is_primary) ?? listing.media[0];

  const run = (key: string, fn: () => Promise<{ error?: unknown }>) => {
    setActionError(null);
    setBusy(key);
    startTransition(async () => {
      const res = await fn();
      setBusy(null);
      if (res?.error) setActionError(errorMessage(res.error));
      else { setDialog(null); setReason(''); router.refresh(); }
    });
  };

  return (
    <div className="space-y-6">
      <Link href="/admin/listings" className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground">
        <ArrowLeft className="h-4 w-4" /> Back to listings
      </Link>

      <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-5">
        <div className="flex items-start gap-4 min-w-0">
          {cover ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img
              src={listingMediaUrl(cover)}
              alt=""
              className="h-20 w-20 rounded-xl object-cover shadow-lg shrink-0 ring-1 ring-border"
            />
          ) : (
            <div className="h-20 w-20 rounded-xl bg-muted flex items-center justify-center shrink-0 ring-1 ring-border">
              <Building2 className="h-7 w-7 text-muted-foreground" />
            </div>
          )}
          <div className="min-w-0 pt-0.5">
            <h1 className="text-2xl font-bold tracking-tight text-foreground">{listing.title}</h1>
            <div className="mt-2 flex items-center gap-1.5 flex-wrap">
              <ListingStatusBadge status={listing.status} />
              {listing.category && <span className="text-xs text-muted-foreground capitalize">{listing.category}</span>}
            </div>
            <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-sm text-muted-foreground">
              <span className="text-base font-semibold text-foreground">{formatETB(listing.price)}</span>
              <span className="capitalize">{listing.property_type} &middot; {listing.purpose}</span>
              <span className="inline-flex items-center gap-1.5">
                <MapPin className="h-3.5 w-3.5 shrink-0" />
                {listing.sub_city.city.name} &rarr; {listing.sub_city.name}
                {listing.neighborhood ? ` · ${listing.neighborhood}` : ''}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <CalendarDays className="h-3.5 w-3.5 shrink-0" />
                Posted {formatDate(listing.created_at)}
              </span>
              <span className="inline-flex items-center gap-1.5">
                <Heart className="h-3.5 w-3.5 shrink-0" /> {listing._count.user_favorites}
              </span>
            </div>
          </div>
        </div>

        {canModerate && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {listing.status === 'pending_review' && (
              <>
                <Button
                  size="sm"
                  className="bg-emerald-600 hover:bg-emerald-700 text-white"
                  disabled={isPending}
                  onClick={() => run('approve', () => approveListing(listing.id))}
                >
                  {busy === 'approve' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle className="h-3.5 w-3.5" />}
                  Approve
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  className="text-red-600 hover:text-red-600 hover:bg-red-500/10 dark:text-red-400 border-red-500/20"
                  onClick={() => { setActionError(null); setReason(''); setDialog('reject'); }}
                >
                  <XCircle className="h-3.5 w-3.5" /> Reject
                </Button>
              </>
            )}
            {removable && (
              <Button
                variant="outline"
                size="sm"
                className="text-red-600 hover:text-red-600 hover:bg-red-500/10 dark:text-red-400 border-red-500/20"
                onClick={() => { setActionError(null); setReason(''); setDialog('remove'); }}
              >
                <Trash2 className="h-3.5 w-3.5" /> Remove
              </Button>
            )}
          </div>
        )}
      </div>

      {actionError && !dialog && (
        <div className="rounded-lg border border-destructive/20 bg-destructive/10 px-4 py-3 text-sm text-destructive">{actionError}</div>
      )}

      {listing.rejection_reason && (listing.status === 'rejected' || listing.status === 'removed') && (
        <div className="rounded-lg border border-amber-500/20 bg-amber-500/10 px-4 py-3 text-sm text-amber-700 dark:text-amber-400">
          <span className="font-medium">{listing.status === 'removed' ? 'Removal reason:' : 'Rejection reason:'}</span> {listing.rejection_reason}
        </div>
      )}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2 space-y-6">
          <Card className="bg-card border-border shadow-none">
            <CardHeader className="pb-3"><CardTitle className="text-sm font-medium text-muted-foreground">Description</CardTitle></CardHeader>
            <CardContent className="text-sm text-foreground whitespace-pre-wrap">
              {listing.description || <span className="text-muted-foreground">No description.</span>}
            </CardContent>
          </Card>

          {meta && (
            <Card className="bg-card border-border shadow-none">
              <CardHeader className="pb-3"><CardTitle className="text-sm font-medium text-muted-foreground">Property</CardTitle></CardHeader>
              <CardContent className="space-y-3">
                <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-sm">
                  <div><dt className="text-xs text-muted-foreground">Bedrooms</dt><dd className="text-foreground">{meta.bedrooms}</dd></div>
                  <div><dt className="text-xs text-muted-foreground">Bathrooms</dt><dd className="text-foreground">{meta.bathrooms}</dd></div>
                  <div><dt className="text-xs text-muted-foreground">Area</dt><dd className="text-foreground">{meta.area_sqm ? `${meta.area_sqm} m²` : '—'}</dd></div>
                  <div><dt className="text-xs text-muted-foreground">Floors</dt><dd className="text-foreground">{meta.floor_count}</dd></div>
                  <div><dt className="text-xs text-muted-foreground">Construction</dt><dd className="text-foreground">{CONSTRUCTION_STATUS_LABELS[listing.construction_status] ?? listing.construction_status}</dd></div>
                  <div><dt className="text-xs text-muted-foreground">Woreda</dt><dd className="text-foreground">{meta.woreda ?? '—'}</dd></div>
                  <div><dt className="text-xs text-muted-foreground">Negotiable</dt><dd className="text-foreground">{listing.is_negotiable ? 'Yes' : 'No'}</dd></div>
                  <div><dt className="text-xs text-muted-foreground">Exact pin</dt><dd className="text-foreground">{listing.show_map ? 'Shown' : 'Area only'}</dd></div>
                </dl>
                <div className="flex flex-wrap gap-1.5">
                  {AMENITY_LABELS.filter((a) => meta[a.key]).map((a) => (
                    <span key={a.key} className="rounded-md bg-muted px-2 py-0.5 text-xs text-foreground">{a.label}</span>
                  ))}
                </div>
              </CardContent>
            </Card>
          )}

          {listing.media.length > 0 && (
            <Card className="bg-card border-border shadow-none">
              <CardHeader className="pb-3"><CardTitle className="text-sm font-medium text-muted-foreground">Photos ({listing.media.length})</CardTitle></CardHeader>
              <CardContent className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {listing.media.map((m) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img key={m.id} src={listingMediaUrl(m)} alt="" className="aspect-[4/3] w-full rounded-lg object-cover ring-1 ring-border" />
                ))}
              </CardContent>
            </Card>
          )}

          {video && (
            <Card className="bg-card border-border shadow-none">
              <CardHeader className="pb-3"><CardTitle className="text-sm font-medium text-muted-foreground">Video ({video.status})</CardTitle></CardHeader>
            </Card>
          )}
        </div>

        <div className="space-y-6">
          <Card className="bg-card border-border shadow-none">
            <CardHeader className="pb-3"><CardTitle className="text-sm font-medium text-muted-foreground">Lister</CardTitle></CardHeader>
            <CardContent className="text-sm space-y-1">
              <Link href={`/admin/users/${listing.owner.id}`} className="inline-flex items-center gap-1.5 font-medium text-foreground hover:underline">
                <User className="h-3.5 w-3.5" /> {listing.owner.full_name}
              </Link>
              <p className="text-xs text-muted-foreground capitalize">{listing.owner.account_type ?? 'No account type yet'}</p>
              {listing.agent_display_name && <p className="text-xs text-muted-foreground">Agent: {listing.agent_display_name}</p>}
              {listing.owner.phone_number && <p className="text-xs text-muted-foreground">{listing.owner.phone_number}</p>}
            </CardContent>
          </Card>

          <Card className="bg-card border-border shadow-none">
            <CardHeader className="pb-3"><CardTitle className="text-sm font-medium text-muted-foreground">Dates</CardTitle></CardHeader>
            <CardContent className="text-sm space-y-1 text-muted-foreground">
              <p>Published: <span className="text-foreground">{listing.published_at ? formatDate(listing.published_at) : '—'}</span></p>
              <p>Expires: <span className="text-foreground">{listing.expires_at ? formatDate(listing.expires_at) : '—'}</span></p>
            </CardContent>
          </Card>

          {listing.price_history.length > 0 && (
            <Card className="bg-card border-border shadow-none">
              <CardHeader className="pb-3"><CardTitle className="text-sm font-medium text-muted-foreground">Price history</CardTitle></CardHeader>
              <CardContent className="space-y-1.5 text-xs">
                {listing.price_history.map((h) => (
                  <p key={h.id} className="text-muted-foreground">
                    {formatDate(h.changed_at)}: {formatETB(h.old_price)} &rarr; <span className="text-foreground">{formatETB(h.new_price)}</span>
                  </p>
                ))}
              </CardContent>
            </Card>
          )}

          <Card className="bg-card border-border shadow-none">
            <CardHeader className="pb-3"><CardTitle className="text-sm font-medium text-muted-foreground">Activity</CardTitle></CardHeader>
            <CardContent className="space-y-2">
              {listing.auditLogs.length === 0 ? (
                <p className="text-xs text-muted-foreground">No activity recorded.</p>
              ) : (
                listing.auditLogs.map((log) => (
                  <div key={log.id} className="text-xs">
                    <span className="font-medium text-foreground">{log.action.replace(/_/g, ' ')}</span>
                    <span className="text-muted-foreground"> &middot; {formatDate(log.created_at)}</span>
                    {log.note && <p className="text-muted-foreground">{log.note}</p>}
                  </div>
                ))
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      <Dialog open={dialog !== null} onOpenChange={(v) => { if (!v && !isPending) { setDialog(null); setReason(''); setActionError(null); } }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="text-destructive">{dialog === 'reject' ? 'Reject listing' : 'Remove listing'}</DialogTitle>
            <DialogDescription>
              {dialog === 'reject'
                ? 'The lister will see this reason and can fix and resubmit.'
                : 'A take-down is final and the posting fee is not refunded. The lister will see this reason.'}
            </DialogDescription>
          </DialogHeader>
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} rows={3} className="resize-none" placeholder="Reason…" />
          {actionError && <p className="text-sm text-destructive">{actionError}</p>}
          <DialogFooter className="gap-2">
            <Button variant="ghost" onClick={() => { setDialog(null); setReason(''); setActionError(null); }} disabled={isPending}>Cancel</Button>
            <Button
              variant="destructive"
              disabled={isPending || !reason.trim()}
              onClick={() => run(dialog ?? 'x', () => (dialog === 'reject' ? rejectListing(listing.id, reason.trim()) : removeListing(listing.id, reason.trim())))}
            >
              {isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              {dialog === 'reject' ? 'Reject listing' : 'Remove listing'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
