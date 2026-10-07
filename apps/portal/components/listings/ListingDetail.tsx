'use client';

import React, { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  approveListing, rejectListing, renewListing, boostListing, unboostListing,
  closeListing, reopenListing, deleteListing, setListingMapVisibility, extendReservation, errorMessage,
} from '@Gezalink/api';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { Input } from '@/components/ui/input';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter, DialogDescription,
} from '@/components/ui/dialog';
import {
  ArrowLeft, ChevronRight, Building2, MapPin, CheckCircle, XCircle, RefreshCw, Zap, ZapOff,
  XOctagon, Trash2, ImageIcon, Pencil, Loader2, Clock, ExternalLink, Bed, Bath, Ruler, Layers,
  TrendingUp, TrendingDown, Phone, CalendarDays, FileText, Users, MessageSquare, Heart, Tag, Percent,
  ChefHat, Video, Layers3,
} from 'lucide-react';
import {
  ListingStatusBadge, ListingTierBadge, SOURCE_LABELS, CONSTRUCTION_STATUS_LABELS,
  AMENITY_LABELS, type AmenityFlags,
} from './listing-meta';
import { formatDate } from '@/components/users/user-meta';
import { formatETB, listingMediaUrl, daysUntil, cn } from '@/lib/utils';
import { resolveMediaUrl } from '@Gezalink/api/media-url';

const NEARBY_PLACE_GROUPS: { key: 'nearby_schools' | 'nearby_hospitals' | 'nearby_markets'; label: string }[] = [
  { key: 'nearby_schools', label: 'Schools' },
  { key: 'nearby_hospitals', label: 'Hospitals' },
  { key: 'nearby_markets', label: 'Markets' },
];

const UTILITY_LABELS: Record<string, string> = {
  water: 'Water',
  electricity: 'Electricity',
  internet: 'Internet',
};

const ADMIN_ROLES = ['super_admin', 'city_admin', 'subcity_admin'];
const MAP_ADMIN_ROLES = ['super_admin', 'city_admin'];

const AUDIT_ACTION_LABELS: Record<string, string> = {
  status_change: 'Status Change',
  listing_edit: 'Listing Edited',
  admin_override: 'Admin Action',
};

const AUDIT_TONE: Record<string, string> = {
  status_change: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-400',
  admin_override: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
};

interface ListingDetailProps {
  listing: {
    id: string;
    title: string;
    description: string | null;
    price: string;
    deal_price: string | null;
    deal_expires_at: Date | null;
    status: string;
    listing_tier: string;
    listing_source: string;
    property_type: string;
    purpose: string;
    is_negotiable: boolean;
    is_single_unit: boolean;
    is_boosted: boolean;
    is_demoted: boolean;
    is_public: boolean;
    show_map: boolean;
    construction_status: string;
    rejection_reason: string | null;
    lat: string | null;
    lng: string | null;
    owner_id: string;
    created_at: Date;
    expires_at: Date | null;
    last_renewed_at: Date | null;
    // §6 two-tier reserve (Phase 3) — set only while status === 'reserved'.
    reserved_deadline_at: Date | null;
    reservation_extension_used: boolean;
    sub_city: { name: string; city: { name: string } };
    property_metadata: (AmenityFlags & {
      woreda: string | null;
      karta_id: string | null;
      bedrooms: number;
      bathrooms: number;
      kitchens: number | null;
      area_sqm: string | null;
      floor_count: number;
      nearby_schools: string[];
      nearby_hospitals: string[];
      nearby_markets: string[];
      utilities_status: Record<string, boolean>;
    }) | null;
    owner: { id: string; full_name: string; phone_number: string };
    sourcing_admin: { profile: { full_name: string } } | null;
    local_broker: { profile: { full_name: string; phone_number: string }; tier: string } | null;
    media: Array<{ id: string; storage_url: string; watermarked_url: string | null; is_primary: boolean }>;
    boost_records: Array<{ id: string; expires_at: Date | null; created_at: Date }>;
    _count: { requirement_listings: number; inquiries: number; contact_attempts: number; showing_requests: number; lease_contracts: number; user_favorites: number };
    transaction: { id: string; closing_price: string; closed_at: Date } | null;
    auditLogs: Array<{ id: string; action: string; note: string | null; created_at: Date }>;
  };
  video: { id: string; storage_url: string; status: string } | null;
  actorId: string;
  actorRole: string;
}

export function ListingDetail({ listing, video, actorId, actorRole }: ListingDetailProps) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectReason, setRejectReason] = useState('');
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [mapOn, setMapOn] = useState(listing.show_map);
  const [extendOpen, setExtendOpen] = useState(false);
  const [extendConsent, setExtendConsent] = useState('');
  const [extendRef, setExtendRef] = useState('');

  const isAdmin = ADMIN_ROLES.includes(actorRole);
  const canToggleMap = MAP_ADMIN_ROLES.includes(actorRole);
  const canDelete = listing.owner_id === actorId || ['super_admin', 'city_admin'].includes(actorRole);
  const isResidential = ['apartment', 'house', 'condo'].includes(listing.property_type);
  const hasActiveDeal = !!listing.deal_price && !!listing.deal_expires_at && new Date(listing.deal_expires_at) > new Date();

  const run = (key: string, fn: () => Promise<{ error?: { message?: string } | null }>, onDone?: () => void) => {
    setActionError(null);
    setBusy(key);
    startTransition(async () => {
      const res = await fn();
      setBusy(null);
      if (res?.error) {
        setActionError(errorMessage(res.error as any));
      } else {
        onDone?.();
        router.refresh();
      }
    });
  };

  const handleReject = () => {
    if (!rejectReason.trim()) {
      setActionError('A rejection reason is required.');
      return;
    }
    run('reject', () => rejectListing(listing.id, rejectReason.trim()), () => {
      setRejectOpen(false);
      setRejectReason('');
    });
  };

  const handleDelete = () => {
    setActionError(null);
    setBusy('delete');
    startTransition(async () => {
      const res = await deleteListing(listing.id);
      setBusy(null);
      if (res.error) {
        setActionError(errorMessage(res.error as any));
      } else {
        router.push('/admin/listings');
      }
    });
  };

  // §6/§11 (Phase 4) — one-time call-center extension of a reservation's 72h TTL.
  // On-behalf action: a verbal-consent note is mandatory (recorded in the same
  // on_behalf_actions trail as offer on-behalf responses).
  const handleExtend = () => {
    if (!extendConsent.trim()) {
      setActionError('A verbal-consent note is required to extend on the tenant’s behalf.');
      return;
    }
    run('extend', () => extendReservation(listing.id, extendConsent.trim(), extendRef.trim() || undefined), () => {
      setExtendOpen(false);
      setExtendConsent('');
      setExtendRef('');
    });
  };

  const handleMapToggle = (next: boolean) => {
    setActionError(null);
    setMapOn(next);
    setBusy('map');
    startTransition(async () => {
      const res = await setListingMapVisibility(listing.id, next);
      setBusy(null);
      if (res?.error) {
        setActionError(errorMessage(res.error as any));
        setMapOn(!next);
      } else {
        router.refresh();
      }
    });
  };

  const activeBoost = listing.boost_records[0];
  const primaryMedia = listing.media.find((m) => m.is_primary) ?? listing.media[0];

  return (
    <div className="space-y-6">
      {/* Breadcrumb */}
      <nav className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Link href="/admin/listings" className="hover:text-foreground transition-colors">
          Listings
        </Link>
        <ChevronRight className="h-3 w-3" />
        <span className="text-foreground truncate max-w-[280px]">{listing.title}</span>
      </nav>

      {/* Hero */}
      <Card className="shadow-none">
        <CardContent className="pt-6">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
            <div className="flex items-start gap-4 min-w-0">
              <Link href="/admin/listings" className="mt-1 shrink-0">
                <Button variant="ghost" size="icon" className="text-muted-foreground hover:text-foreground -ml-2">
                  <ArrowLeft className="h-5 w-5" />
                </Button>
              </Link>
              {primaryMedia ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={listingMediaUrl(primaryMedia)}
                  alt=""
                  className="h-20 w-20 rounded-xl object-cover shadow-lg shrink-0 ring-1 ring-border"
                />
              ) : (
                <div className="h-20 w-20 rounded-xl bg-muted flex items-center justify-center shrink-0 shadow-lg ring-1 ring-border">
                  <Building2 className="h-7 w-7 text-muted-foreground" />
                </div>
              )}
              <div className="min-w-0 pt-0.5">
                <h1 className="text-2xl font-bold tracking-tight text-foreground">{listing.title}</h1>
                <div className="mt-2 flex items-center gap-1.5 flex-wrap">
                  <ListingStatusBadge status={listing.status} />
                  <ListingTierBadge tier={listing.listing_tier} />
                  {listing.is_boosted && (
                    <Badge variant="outline" className="font-medium bg-amber-500/10 text-amber-600 border-amber-500/20 dark:text-amber-400">
                      <TrendingUp className="h-3 w-3" /> Boosted
                    </Badge>
                  )}
                  {listing.is_demoted && (
                    <Badge variant="outline" className="font-medium bg-red-500/10 text-red-600 border-red-500/20 dark:text-red-400">
                      <TrendingDown className="h-3 w-3" /> Demoted
                    </Badge>
                  )}
                  {hasActiveDeal && (
                    <Badge variant="outline" className="font-medium bg-orange-500/10 text-orange-600 border-orange-500/20 dark:text-orange-400">
                      <Percent className="h-3 w-3" /> Deal until {formatDate(listing.deal_expires_at!)}
                    </Badge>
                  )}
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-sm text-muted-foreground">
                  {hasActiveDeal ? (
                    <span className="inline-flex items-center gap-2">
                      <span className="text-sm text-muted-foreground line-through">{formatETB(listing.price)}</span>
                      <span className="text-base font-semibold text-orange-600 dark:text-orange-400">{formatETB(listing.deal_price!)}</span>
                    </span>
                  ) : (
                    <span className="text-base font-semibold text-foreground">{formatETB(listing.price)}</span>
                  )}
                  <span className="capitalize">{listing.property_type} &middot; {listing.purpose}</span>
                  <span className="inline-flex items-center gap-1.5">
                    <MapPin className="h-3.5 w-3.5 shrink-0" />
                    {listing.sub_city.city.name} &rarr; {listing.sub_city.name}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <CalendarDays className="h-3.5 w-3.5 shrink-0" />
                    Listed {formatDate(listing.created_at)}
                  </span>
                </div>
              </div>
            </div>

            {/* Primary actions */}
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {listing.status === 'pending_verification' && isAdmin && (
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
                    onClick={() => { setActionError(null); setRejectReason(''); setRejectOpen(true); }}
                  >
                    <XCircle className="h-3.5 w-3.5" /> Reject
                  </Button>
                </>
              )}

              {listing.status === 'active' && (
                <>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={isPending}
                    onClick={() => run('renew', () => renewListing(listing.id))}
                  >
                    {busy === 'renew' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <RefreshCw className="h-3.5 w-3.5" />}
                    Renew
                  </Button>
                  {isAdmin && (
                    listing.is_boosted ? (
                      <Button
                        variant="outline"
                        size="sm"
                        className="text-amber-600 hover:text-amber-600 hover:bg-amber-500/10 dark:text-amber-400 border-amber-500/20"
                        disabled={isPending}
                        onClick={() => run('unboost', () => unboostListing(listing.id))}
                      >
                        {busy === 'unboost' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <ZapOff className="h-3.5 w-3.5" />}
                        Unboost
                      </Button>
                    ) : (
                      <Button
                        variant="outline"
                        size="sm"
                        className="text-amber-600 hover:text-amber-600 hover:bg-amber-500/10 dark:text-amber-400 border-amber-500/20"
                        disabled={isPending}
                        onClick={() => run('boost', () => boostListing(listing.id))}
                      >
                        {busy === 'boost' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Zap className="h-3.5 w-3.5" />}
                        Boost
                      </Button>
                    )
                  )}
                  {(actorRole === 'subcity_admin' || actorRole === 'city_admin' || actorRole === 'super_admin') && (
                    <Link href={`/admin/listings/${listing.id}/close`}>
                      <Button variant="outline" size="sm" className="text-red-600 hover:text-red-600 hover:bg-red-500/10 dark:text-red-400 border-red-500/20">
                        <XOctagon className="h-3.5 w-3.5" /> Close Deal
                      </Button>
                    </Link>
                  )}
                  <Button
                    variant="outline"
                    size="sm"
                    className="text-muted-foreground"
                    disabled={isPending}
                    onClick={() => run('close', () => closeListing(listing.id))}
                  >
                    {busy === 'close' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <XCircle className="h-3.5 w-3.5" />}
                    Close
                  </Button>
                </>
              )}

              {/* A reserved / under-offer listing closes on its accepted offer; the close
                  page itself checks the viewer is the designated closer. */}
              {(listing.status === 'under_offer' || listing.status === 'reserved') &&
                (actorRole === 'subcity_admin' || actorRole === 'city_admin' || actorRole === 'super_admin') && (
                  <Link href={`/admin/listings/${listing.id}/close`}>
                    <Button variant="outline" size="sm" className="text-red-600 hover:text-red-600 hover:bg-red-500/10 dark:text-red-400 border-red-500/20">
                      <XOctagon className="h-3.5 w-3.5" /> Close Deal
                    </Button>
                  </Link>
                )}

              {listing.status === 'closed' && (
                <Button
                  variant="outline"
                  size="sm"
                  className="text-emerald-600 hover:text-emerald-600 hover:bg-emerald-500/10 dark:text-emerald-400 border-emerald-500/20"
                  disabled={isPending}
                  onClick={() => run('reopen', () => reopenListing(listing.id))}
                >
                  {busy === 'reopen' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle className="h-3.5 w-3.5" />}
                  Activate
                </Button>
              )}

              {/* §6 reserved TTL — one-time on-behalf extension (admins only;
                  brokers are excluded from this oversight lever). */}
              {listing.status === 'reserved' && isAdmin && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={isPending || listing.reservation_extension_used}
                  title={listing.reservation_extension_used ? 'This reservation has already been extended once.' : undefined}
                  onClick={() => { setActionError(null); setExtendConsent(''); setExtendRef(''); setExtendOpen(true); }}
                >
                  <Clock className="h-3.5 w-3.5" />
                  {listing.reservation_extension_used ? 'Extension used' : 'Extend reservation'}
                </Button>
              )}

              <Link href={`/admin/listings/${listing.id}/edit`}>
                <Button variant="outline" size="sm">
                  <Pencil className="h-3.5 w-3.5" /> Edit
                </Button>
              </Link>

              {canDelete && (
                <Button
                  variant="outline"
                  size="sm"
                  className="text-red-600 hover:text-red-600 hover:bg-red-500/10 dark:text-red-400 border-red-500/20"
                  onClick={() => { setActionError(null); setDeleteOpen(true); }}
                >
                  <Trash2 className="h-3.5 w-3.5" /> Delete
                </Button>
              )}
            </div>
          </div>
          {actionError && <p className="text-xs text-destructive mt-3">{actionError}</p>}
          {listing.rejection_reason && listing.status === 'draft' && (
            <div className="mt-4 rounded-lg border border-amber-500/20 bg-amber-500/10 p-3 text-sm text-amber-600 dark:text-amber-400">
              <span className="font-medium">Last rejection reason:</span> {listing.rejection_reason}
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        {/* Left column */}
        <div className="xl:col-span-1 space-y-6">
          {/* Photos */}
          <Card className="shadow-none">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium text-muted-foreground">Photos</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {listing.media.length === 0 ? (
                <div className="text-center py-6 text-muted-foreground text-sm">No photos uploaded yet.</div>
              ) : (
                <div className="grid grid-cols-3 gap-2">
                  {listing.media.slice(0, 6).map((m) => (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img
                      key={m.id}
                      src={listingMediaUrl(m)}
                      alt=""
                      className={cn(
                        'aspect-square rounded-lg object-cover ring-1 ring-border',
                        m.is_primary && 'ring-2 ring-primary'
                      )}
                    />
                  ))}
                </div>
              )}
              <Link href={`/admin/listings/${listing.id}/media`}>
                <Button variant="outline" size="sm" className="w-full">
                  <ImageIcon className="h-3.5 w-3.5" /> Manage photos ({listing.media.length})
                </Button>
              </Link>
            </CardContent>
          </Card>

          {/* Property details */}
          <Card className="shadow-none">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium text-muted-foreground">Property Details</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="grid grid-cols-2 gap-3 text-sm">
                {isResidential && (
                  <>
                    <div className="flex items-center gap-2 text-muted-foreground">
                      <Bed className="h-3.5 w-3.5 shrink-0" /> {listing.property_metadata?.bedrooms ?? 0} bed
                    </div>
                    <div className="flex items-center gap-2 text-muted-foreground">
                      <Bath className="h-3.5 w-3.5 shrink-0" /> {listing.property_metadata?.bathrooms ?? 0} bath
                    </div>
                    {!!listing.property_metadata?.kitchens && (
                      <div className="flex items-center gap-2 text-muted-foreground">
                        <ChefHat className="h-3.5 w-3.5 shrink-0" /> {listing.property_metadata.kitchens} kitchen
                      </div>
                    )}
                  </>
                )}
                <div className="flex items-center gap-2 text-muted-foreground">
                  <Ruler className="h-3.5 w-3.5 shrink-0" /> {listing.property_metadata?.area_sqm ?? '—'} sqm
                </div>
                <div className="flex items-center gap-2 text-muted-foreground">
                  <Layers className="h-3.5 w-3.5 shrink-0" /> Floor {listing.property_metadata?.floor_count ?? 0}
                </div>
              </div>

              <div className="text-sm text-muted-foreground">
                <span className="font-medium text-foreground">Construction:</span>{' '}
                {CONSTRUCTION_STATUS_LABELS[listing.construction_status] ?? listing.construction_status}
              </div>
              {listing.property_metadata?.woreda && (
                <div className="text-sm text-muted-foreground">
                  <span className="font-medium text-foreground">Woreda:</span> {listing.property_metadata.woreda}
                </div>
              )}
              {listing.property_metadata?.karta_id && (
                <div className="text-sm text-muted-foreground">
                  <span className="font-medium text-foreground">Karta ID:</span> {listing.property_metadata.karta_id}
                </div>
              )}

              <div className="flex flex-wrap gap-1.5">
                {listing.is_negotiable && (
                  <Badge variant="outline" className="font-medium bg-indigo-500/10 text-indigo-600 border-indigo-500/20 dark:text-indigo-400">
                    <Tag className="h-3 w-3" /> Negotiable
                  </Badge>
                )}
                {!listing.is_single_unit && (
                  <Badge variant="outline" className="font-medium bg-sky-500/10 text-sky-600 border-sky-500/20 dark:text-sky-400">
                    <Layers3 className="h-3 w-3" /> Multi-unit
                  </Badge>
                )}
              </div>

              {listing.property_metadata && (
                <div className="flex flex-wrap gap-1.5 pt-1">
                  {AMENITY_LABELS.filter((a) => listing.property_metadata![a.key]).map((a) => (
                    <Badge key={a.key} variant="outline" className="text-xs font-normal text-muted-foreground">
                      {a.label}
                    </Badge>
                  ))}
                  {Object.entries(listing.property_metadata.utilities_status ?? {})
                    .filter(([, on]) => on)
                    .map(([key]) => (
                      <Badge key={key} variant="outline" className="text-xs font-normal text-muted-foreground">
                        {UTILITY_LABELS[key] ?? key}
                      </Badge>
                    ))}
                </div>
              )}

              {NEARBY_PLACE_GROUPS.some((g) => (listing.property_metadata?.[g.key]?.length ?? 0) > 0) && (
                <div className="space-y-2 pt-1 border-t border-border/60">
                  {NEARBY_PLACE_GROUPS.map((g) => {
                    const places = listing.property_metadata?.[g.key] ?? [];
                    if (places.length === 0) return null;
                    return (
                      <div key={g.key} className="text-sm text-muted-foreground">
                        <span className="font-medium text-foreground">{g.label}:</span> {places.join(', ')}
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Video */}
          {video && video.status !== 'failed' && (
            <Card className="shadow-none">
              <CardHeader className="pb-3">
                <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-1.5">
                  <Video className="h-3.5 w-3.5" /> Walkthrough Video
                </CardTitle>
              </CardHeader>
              <CardContent>
                {video.status === 'pending' ? (
                  <p className="text-sm text-muted-foreground">Verifying upload…</p>
                ) : (
                  <video src={resolveMediaUrl(video.storage_url) ?? undefined} controls className="w-full rounded-lg bg-black" />
                )}
              </CardContent>
            </Card>
          )}

          {/* Attribution */}
          <Card className="shadow-none">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium text-muted-foreground">Attribution</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div>
                <p className="text-xs text-muted-foreground">Source</p>
                <p className="text-foreground">{SOURCE_LABELS[listing.listing_source] ?? listing.listing_source}</p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Owner</p>
                <p className="text-foreground flex items-center gap-1.5">
                  {listing.owner.full_name}
                  <span className="text-xs text-muted-foreground inline-flex items-center gap-1">
                    <Phone className="h-3 w-3" /> {listing.owner.phone_number}
                  </span>
                </p>
              </div>
              {listing.local_broker && (
                <div>
                  <p className="text-xs text-muted-foreground">Broker</p>
                  <p className="text-foreground">{listing.local_broker.profile.full_name}</p>
                </div>
              )}
              {listing.sourcing_admin && (
                <div>
                  <p className="text-xs text-muted-foreground">Sourced by</p>
                  <p className="text-foreground">{listing.sourcing_admin.profile.full_name}</p>
                </div>
              )}
            </CardContent>
          </Card>

          {/* Map visibility */}
          <Card className="shadow-none">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium text-muted-foreground">Map Location</CardTitle>
              <CardDescription className="text-xs">Anti-leakage guard — exact pin vs. area-only.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              {listing.lat && listing.lng ? (
                <p className="text-xs text-muted-foreground font-mono">{listing.lat}, {listing.lng}</p>
              ) : (
                <p className="text-xs text-muted-foreground">No coordinates set.</p>
              )}
              {canToggleMap ? (
                <div className="flex items-center justify-between">
                  <span className="text-sm text-foreground">{mapOn ? 'Exact location shown' : 'Area only'}</span>
                  <Switch checked={mapOn} disabled={busy === 'map'} onCheckedChange={handleMapToggle} />
                </div>
              ) : (
                <Badge variant="outline" className={cn('font-medium', mapOn ? 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20 dark:text-emerald-400' : 'bg-zinc-500/10 text-muted-foreground border-zinc-500/20')}>
                  {mapOn ? 'Exact location shown' : 'Area only'}
                </Badge>
              )}
            </CardContent>
          </Card>
        </div>

        {/* Right column */}
        <div className="xl:col-span-2 space-y-6">
          {/* Description */}
          <Card className="shadow-none">
            <CardHeader>
              <CardTitle className="text-base font-medium text-foreground">Description</CardTitle>
            </CardHeader>
            <CardContent>
              {listing.description ? (
                <div
                  className="text-sm text-foreground leading-relaxed [&_p]:mb-3 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_strong]:font-semibold"
                  dangerouslySetInnerHTML={{ __html: listing.description }}
                />
              ) : (
                <p className="text-sm text-muted-foreground">No description provided.</p>
              )}
            </CardContent>
          </Card>

          {/* Activity summary */}
          <Card className="shadow-none">
            <CardHeader>
              <CardTitle className="text-base font-medium text-foreground">Activity Summary</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                <div className="rounded-lg border border-border bg-muted/30 p-4">
                  <Users className="h-4 w-4 text-muted-foreground mb-2" />
                  <p className="text-xl font-bold text-foreground">{listing._count.requirement_listings}</p>
                  <p className="text-xs text-muted-foreground">Requirements interested</p>
                </div>
                <div className="rounded-lg border border-border bg-muted/30 p-4">
                  <MessageSquare className="h-4 w-4 text-muted-foreground mb-2" />
                  <p className="text-xl font-bold text-foreground">{listing._count.contact_attempts}</p>
                  <p className="text-xs text-muted-foreground">Contact attempts</p>
                </div>
                <div className="rounded-lg border border-border bg-muted/30 p-4">
                  <CalendarDays className="h-4 w-4 text-muted-foreground mb-2" />
                  <p className="text-xl font-bold text-foreground">{listing._count.showing_requests}</p>
                  <p className="text-xs text-muted-foreground">Showings</p>
                </div>
                <div className="rounded-lg border border-border bg-muted/30 p-4">
                  <Heart className="h-4 w-4 text-muted-foreground mb-2" />
                  <p className="text-xl font-bold text-foreground">{listing._count.user_favorites}</p>
                  <p className="text-xs text-muted-foreground">Favorites</p>
                </div>
              </div>

              {listing.is_boosted && activeBoost?.expires_at && (
                <p className="mt-4 text-xs text-muted-foreground">
                  Boost active until {formatDate(activeBoost.expires_at)}.
                </p>
              )}
              {listing.expires_at && listing.status === 'active' && (
                <p className="mt-1 text-xs text-muted-foreground">
                  Listing expires {formatDate(listing.expires_at)} ({daysUntil(listing.expires_at)})
                  {listing.last_renewed_at && ` — last renewed ${formatDate(listing.last_renewed_at)}`}.
                </p>
              )}
            </CardContent>
          </Card>

          {/* Transaction */}
          {listing.transaction && (
            <Card className="shadow-none">
              <CardHeader>
                <CardTitle className="text-base font-medium text-foreground">Closed Deal</CardTitle>
              </CardHeader>
              <CardContent className="flex items-center justify-between">
                <div>
                  <p className="text-xs text-muted-foreground">Closing price</p>
                  <p className="text-lg font-semibold text-foreground">{formatETB(listing.transaction.closing_price)}</p>
                </div>
                <p className="text-sm text-muted-foreground">{formatDate(listing.transaction.closed_at)}</p>
              </CardContent>
            </Card>
          )}

          {/* Documents link */}
          <Card className="shadow-none">
            <CardContent className="flex items-center justify-between py-4">
              <div className="flex items-center gap-2 text-sm text-foreground">
                <FileText className="h-4 w-4 text-muted-foreground" /> Legal documents
              </div>
              <Link href={`/admin/listings/${listing.id}/documents`}>
                <Button variant="outline" size="sm">
                  Open <ExternalLink className="h-3.5 w-3.5" />
                </Button>
              </Link>
            </CardContent>
          </Card>

          {/* Audit Trail */}
          <Card className="shadow-none">
            <CardHeader>
              <CardTitle className="text-base font-medium text-foreground">Audit Trail</CardTitle>
              <CardDescription>Last 20 actions on this listing.</CardDescription>
            </CardHeader>
            <CardContent>
              {listing.auditLogs.length === 0 ? (
                <div className="text-center py-8 text-muted-foreground text-sm">No audit activity recorded yet.</div>
              ) : (
                <div className="relative">
                  <div className="absolute left-3.5 top-0 bottom-0 w-px bg-border" />
                  <div className="space-y-5">
                    {listing.auditLogs.map((log) => (
                      <div key={log.id} className="flex gap-4 relative">
                        <div
                          className={cn(
                            'h-7 w-7 rounded-full ring-1 ring-border flex items-center justify-center shrink-0 z-10',
                            AUDIT_TONE[log.action] ?? 'bg-muted text-muted-foreground'
                          )}
                        >
                          <Clock className="h-3 w-3" />
                        </div>
                        <div className="flex-1 pb-1">
                          <span className="text-sm font-medium text-foreground">
                            {AUDIT_ACTION_LABELS[log.action] ?? log.action}
                          </span>
                          {log.note && <p className="text-xs text-muted-foreground mt-0.5">{log.note}</p>}
                          <p className="text-xs text-muted-foreground/70 mt-1">{formatDate(log.created_at)}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Reject dialog */}
      <Dialog open={rejectOpen} onOpenChange={setRejectOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-destructive">Reject listing</DialogTitle>
            <DialogDescription>
              This returns the listing to draft so <strong className="text-foreground">{listing.owner.full_name}</strong> can
              correct and resubmit it. A reason is required and shown to them.
            </DialogDescription>
          </DialogHeader>
          <Textarea
            value={rejectReason}
            onChange={(e) => setRejectReason(e.target.value)}
            placeholder="Reason for rejection…"
            rows={3}
          />
          {actionError && <p className="text-sm text-destructive">{actionError}</p>}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRejectOpen(false)}>Cancel</Button>
            <Button variant="destructive" onClick={handleReject} disabled={isPending}>
              {busy === 'reject' && <Loader2 className="h-4 w-4 animate-spin" />}
              Reject
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Delete dialog */}
      <Dialog open={deleteOpen} onOpenChange={setDeleteOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-destructive">Delete listing</DialogTitle>
            <DialogDescription>
              Are you sure you want to delete <strong className="text-foreground">{listing.title}</strong>?
            </DialogDescription>
          </DialogHeader>
          <div className="rounded-lg border border-amber-500/20 bg-amber-500/10 p-3 text-sm text-amber-600 dark:text-amber-400">
            If this listing has any shortlists, inquiries, showings, offers, a transaction, a lease, or an ownership-verification
            submission, it is <span className="font-medium">closed and archived</span> (soft-deleted) instead of
            permanently removed. Otherwise it&apos;s deleted outright and its photos are removed from storage.
          </div>
          {actionError && <p className="text-sm text-destructive">{actionError}</p>}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setDeleteOpen(false)} disabled={busy === 'delete'}>Cancel</Button>
            <Button variant="destructive" onClick={handleDelete} disabled={busy === 'delete'}>
              {busy === 'delete' && <Loader2 className="h-4 w-4 animate-spin" />}
              Delete listing
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Extend reservation dialog (§6/§11 — on-behalf, verbal consent required) */}
      <Dialog open={extendOpen} onOpenChange={setExtendOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Extend reservation</DialogTitle>
            <DialogDescription>
              Pushes the 72h reservation deadline out by another 72h — a one-time lever.
              {listing.reserved_deadline_at && (
                <> Current deadline: <strong className="text-foreground">{formatDate(listing.reserved_deadline_at)}</strong>.</>
              )}
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-muted-foreground">Verbal-consent note <span className="text-destructive">*</span></label>
              <Textarea
                value={extendConsent}
                onChange={(e) => setExtendConsent(e.target.value)}
                placeholder="e.g. Called the reserving tenant; they agreed to extend and continue toward signing."
                rows={3}
              />
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-muted-foreground">Call reference (optional)</label>
              <Input value={extendRef} onChange={(e) => setExtendRef(e.target.value)} placeholder="Call log / ticket ref" />
            </div>
          </div>
          {actionError && <p className="text-sm text-destructive">{actionError}</p>}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setExtendOpen(false)} disabled={busy === 'extend'}>Cancel</Button>
            <Button onClick={handleExtend} disabled={busy === 'extend'}>
              {busy === 'extend' && <Loader2 className="h-4 w-4 animate-spin" />}
              Extend 72h
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
