'use client';

import React, { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { approveListing, rejectListing, type ListingListItem } from '@Gezalink/api';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
  CheckCircle,
  XCircle,
  Building2,
  User,
  ShieldCheck,
  ShieldX,
  Clock,
  AlertTriangle,
  ExternalLink,
} from 'lucide-react';

// ── Helpers ───────────────────────────────────────────────────────────────────

function formatETB(price: string) {
  return Number(price).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

const SOURCE_LABELS: Record<string, string> = {
  subcity_admin_sourced: 'SubCity Admin Sourced',
  standard_broker_sourced: 'Standard Broker',
  premium_broker_sourced: 'Premium Broker',
  owner_self_listed: 'Direct Owner',
};

const TIER_COLORS: Record<string, string> = {
  standard: 'bg-zinc-500/10 text-zinc-400 border-zinc-500/20',
  verified: 'bg-indigo-500/10 text-indigo-400 border-indigo-500/20',
  premium: 'bg-purple-500/10 text-purple-400 border-purple-500/20',
};

const OWNERSHIP_BADGE: Record<string, { label: string; icon: React.ReactNode; className: string }> = {
  verified: {
    label: 'Verified',
    icon: <ShieldCheck className="h-3 w-3" />,
    className: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
  },
  pending: {
    label: 'Pending',
    icon: <Clock className="h-3 w-3" />,
    className: 'bg-amber-500/10 text-amber-400 border-amber-500/20',
  },
  unverified: {
    label: 'Unverified',
    icon: <ShieldX className="h-3 w-3" />,
    className: 'bg-red-500/10 text-red-400 border-red-500/20',
  },
};

// ── Per-card notification helper ───────────────────────────────────────────────
// Called client-side after approveListing / rejectListing resolves successfully.
// Both server actions already write a notificationLog row server-side (rejectListing
// via §Fix2; approveListing via the existing AuditLog path). This helper is intentionally
// left empty — notification dispatch happens in the server action, not the client.

// ── Reject Dialog (inline per card) ───────────────────────────────────────────

function RejectDialog({
  listing,
  onConfirm,
  onCancel,
  isPending,
}: {
  listing: ListingListItem;
  onConfirm: (reason: string) => void;
  onCancel: () => void;
  isPending: boolean;
}) {
  const [reason, setReason] = useState('');

  return (
    <div className="mt-3 rounded-lg border border-red-500/20 bg-red-500/5 p-4 space-y-3">
      <p className="text-sm font-medium text-red-300 flex items-center gap-1.5">
        <AlertTriangle className="h-4 w-4" />
        Rejection reason required
      </p>
      <Textarea
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder="Describe why this listing is being returned to draft…"
        className="bg-zinc-950 border-zinc-800 text-zinc-100 text-sm resize-none min-h-[72px]"
        autoFocus
      />
      <div className="flex gap-2 justify-end">
        <Button
          variant="ghost"
          size="sm"
          onClick={onCancel}
          disabled={isPending}
          className="text-zinc-400 hover:text-white"
        >
          Cancel
        </Button>
        <Button
          size="sm"
          onClick={() => reason.trim() && onConfirm(reason.trim())}
          disabled={isPending || !reason.trim()}
          className="bg-red-600 hover:bg-red-700 text-white"
        >
          {isPending ? 'Rejecting…' : 'Confirm Reject'}
        </Button>
      </div>
    </div>
  );
}

// ── Listing Card ───────────────────────────────────────────────────────────────

function ApprovalCard({ listing, onRemove }: { listing: ListingListItem; onRemove: (id: string) => void }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [showRejectDialog, setShowRejectDialog] = useState(false);
  const [cardError, setCardError] = useState<string | null>(null);

  const ownershipBadge = OWNERSHIP_BADGE[listing.ownership_verification_status] ?? OWNERSHIP_BADGE.unverified;

  const handleApprove = () => {
    setCardError(null);
    startTransition(async () => {
      const res = await approveListing(listing.id);
      if (res?.error) {
        const errObj = res.error as any;
        const code = errObj?.code ?? errObj;
        if (code === 'OWNERSHIP_NOT_VERIFIED') {
          setCardError('Tier 2 listing: ownership document must be verified before approving.');
        } else if (code === 'IDENTITY_NOT_VERIFIED') {
          setCardError('Tier 2 listing: owner identity must be verified before approving.');
        } else {
          setCardError(errObj?.message || (typeof errObj === 'string' ? errObj : 'Approval failed — try again.'));
        }
      } else {
        onRemove(listing.id);
        router.refresh();
      }
    });
  };

  const handleRejectConfirm = (reason: string) => {
    setCardError(null);
    startTransition(async () => {
      const res = await rejectListing(listing.id, reason);
      if (res?.error) {
        const errObj = res.error as any;
        setCardError(errObj?.message || (typeof errObj === 'string' ? errObj : 'Rejection failed — try again.'));
        setShowRejectDialog(false);
      } else {
        onRemove(listing.id);
        router.refresh();
      }
    });
  };

  return (
    <div className="rounded-xl border border-zinc-800 bg-zinc-900 p-5 flex flex-col gap-4">
      {/* Header */}
      <div className="flex items-start gap-3">
        <div className="h-10 w-10 rounded-lg bg-zinc-800 flex items-center justify-center text-indigo-400 shrink-0">
          <Building2 className="h-5 w-5" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-zinc-100 truncate">{listing.title}</p>
          <p className="text-xs text-zinc-500 mt-0.5 capitalize">
            {listing.property_type} · {listing.purpose === 'rent' ? 'For Rent' : 'For Sale'}
          </p>
        </div>
        <span className="text-sm font-mono font-bold text-emerald-400 shrink-0">
          ETB {formatETB(listing.price)}
        </span>
      </div>

      {/* Details grid */}
      <div className="grid grid-cols-2 gap-x-4 gap-y-2 text-xs">
        <div>
          <span className="text-zinc-500 block mb-1">Submitted by</span>
          <div className="flex items-center gap-1.5">
            <User className="h-3 w-3 text-zinc-500 shrink-0" />
            {listing.local_broker ? (
              <span className="text-zinc-300">
                {listing.local_broker.profile.full_name}
                <Badge
                  variant="outline"
                  className={`ml-1.5 capitalize text-[10px] px-1.5 py-0 ${TIER_COLORS[listing.local_broker.tier] ?? ''}`}
                >
                  {listing.local_broker.tier}
                </Badge>
              </span>
            ) : (
              <span className="text-zinc-300">Direct Owner</span>
            )}
          </div>
        </div>

        <div>
          <span className="text-zinc-500 block mb-1">Source</span>
          <span className="text-zinc-300">{SOURCE_LABELS[listing.listing_source] ?? listing.listing_source}</span>
        </div>

        <div>
          <span className="text-zinc-500 block mb-1">Subcity</span>
          <span className="text-zinc-300">{listing.sub_city.city.name} / {listing.sub_city.name}</span>
        </div>

        <div>
          <span className="text-zinc-500 block mb-1">Ownership doc</span>
          <Badge
            variant="outline"
            className={`text-[10px] flex items-center gap-1 w-fit ${ownershipBadge.className}`}
          >
            {ownershipBadge.icon}
            {ownershipBadge.label}
          </Badge>
        </div>
      </div>

      {/* Error */}
      {cardError && (
        <div className="rounded border border-red-500/20 bg-red-500/10 p-2.5 flex items-start gap-2">
          <AlertTriangle className="h-3.5 w-3.5 text-red-400 mt-0.5 shrink-0" />
          <p className="text-xs text-red-300">{cardError}</p>
        </div>
      )}

      {/* Reject dialog — inline on the card */}
      {showRejectDialog && (
        <RejectDialog
          listing={listing}
          onConfirm={handleRejectConfirm}
          onCancel={() => setShowRejectDialog(false)}
          isPending={isPending}
        />
      )}

      {/* Review link — inspect photos, location & full details before deciding */}
      {!showRejectDialog && (
        <Link
          href={`/dashboard/listings/${listing.id}/edit`}
          className="inline-flex items-center gap-1.5 text-xs text-indigo-400 hover:text-indigo-300 w-fit"
        >
          <ExternalLink className="h-3.5 w-3.5" />
          Review full details
        </Link>
      )}

      {/* Actions */}
      {!showRejectDialog && (
        <div className="flex gap-2">
          <Button
            size="sm"
            onClick={handleApprove}
            disabled={isPending}
            className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white h-8 text-xs"
          >
            <CheckCircle className="h-3.5 w-3.5 mr-1.5" />
            {isPending ? 'Processing…' : 'Approve'}
          </Button>
          <Button
            size="sm"
            variant="outline"
            onClick={() => { setCardError(null); setShowRejectDialog(true); }}
            disabled={isPending}
            className="flex-1 border-red-700/50 text-red-400 hover:bg-red-500/10 hover:text-red-300 h-8 text-xs"
          >
            <XCircle className="h-3.5 w-3.5 mr-1.5" />
            Reject
          </Button>
        </div>
      )}
    </div>
  );
}

// ── Main Panel ─────────────────────────────────────────────────────────────────

export function ApprovalQueuePanel({ listings }: { listings: ListingListItem[] }) {
  const [queue, setQueue] = useState<ListingListItem[]>(listings);

  const handleRemove = (id: string) => {
    setQueue((prev) => prev.filter((l) => l.id !== id));
  };

  if (queue.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-24 text-center border border-zinc-800 rounded-xl bg-zinc-900/40">
        <CheckCircle className="h-12 w-12 text-emerald-500/40 mb-4" />
        <p className="text-lg font-medium text-zinc-300">No listings pending review</p>
        <p className="text-sm text-zinc-500 mt-1">
          All submissions have been processed. New listings will appear here automatically.
        </p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
      {queue.map((listing) => (
        <ApprovalCard key={listing.id} listing={listing} onRemove={handleRemove} />
      ))}
    </div>
  );
}
