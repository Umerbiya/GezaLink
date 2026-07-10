'use client';

import React, { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { approveListing, rejectListing, type ListingListItem } from '@Gezalink/api';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
  CheckCircle, XCircle, Building2, User, MapPin, ExternalLink, AlertTriangle,
} from 'lucide-react';

function formatETB(price: string) {
  return new Intl.NumberFormat('en-ET', {
    style: 'currency', currency: 'ETB', maximumFractionDigits: 0,
  }).format(Number(price));
}

const SOURCE_LABELS: Record<string, string> = {
  subcity_admin_sourced: 'SubCity Admin',
  standard_broker_sourced: 'Standard Broker',
  premium_broker_sourced: 'Premium Broker',
  owner_self_listed: 'Direct Owner',
};

// ── Reject dialog (inline per card) ────────────────────────────────────────────

function RejectDialog({
  onConfirm, onCancel, isPending,
}: {
  onConfirm: (reason: string) => void;
  onCancel: () => void;
  isPending: boolean;
}) {
  const [reason, setReason] = useState('');
  return (
    <div className="mt-1 rounded-lg border border-red-500/20 bg-red-500/5 p-3 space-y-2.5">
      <p className="text-xs font-medium text-red-300 flex items-center gap-1.5">
        <AlertTriangle className="h-3.5 w-3.5" /> Reason for rejection
      </p>
      <Textarea
        value={reason}
        onChange={(e) => setReason(e.target.value)}
        placeholder="Tell the owner what to fix before resubmitting…"
        className="bg-background border-border text-foreground text-sm resize-none min-h-[64px]"
        autoFocus
      />
      <div className="flex gap-2 justify-end">
        <Button variant="ghost" size="sm" onClick={onCancel} disabled={isPending} className="text-muted-foreground hover:text-foreground">
          Cancel
        </Button>
        <Button size="sm" onClick={() => reason.trim() && onConfirm(reason.trim())}
          disabled={isPending || !reason.trim()} className="bg-red-600 hover:bg-red-700 text-white">
          {isPending ? 'Rejecting…' : 'Confirm Reject'}
        </Button>
      </div>
    </div>
  );
}

// ── Card ────────────────────────────────────────────────────────────────────────

function ApprovalCard({ listing, onDone }: { listing: ListingListItem; onDone: (id: string) => void }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [rejecting, setRejecting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const submitter = listing.local_broker?.profile.full_name ?? 'Direct Owner';

  const approve = () => {
    setError(null);
    startTransition(async () => {
      const res = await approveListing(listing.id);
      if (res?.error) setError(res.error.message ?? 'Approval failed.');
      else { onDone(listing.id); router.refresh(); }
    });
  };

  const reject = (reason: string) => {
    setError(null);
    startTransition(async () => {
      const res = await rejectListing(listing.id, reason);
      if (res?.error) { setError(res.error.message ?? 'Rejection failed.'); setRejecting(false); }
      else { onDone(listing.id); router.refresh(); }
    });
  };

  return (
    <div className="rounded-xl border border-border bg-card p-4 flex flex-col gap-3">
      <div className="flex items-start gap-3">
        <div className="h-10 w-10 rounded-lg bg-muted flex items-center justify-center text-indigo-400 shrink-0">
          <Building2 className="h-5 w-5" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-semibold text-foreground truncate">{listing.title}</p>
          <p className="text-xs text-muted-foreground mt-0.5 capitalize">
            {listing.property_type} · {listing.purpose === 'rent' ? 'For Rent' : 'For Sale'}
          </p>
        </div>
        <span className="text-sm font-semibold text-emerald-400 shrink-0">{formatETB(listing.price)}</span>
      </div>

      <div className="grid grid-cols-2 gap-2 text-xs">
        <div className="flex items-center gap-1.5 text-muted-foreground min-w-0">
          <User className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
          <span className="truncate">{submitter}</span>
        </div>
        <div className="flex items-center gap-1.5 text-muted-foreground min-w-0 justify-end">
          <MapPin className="h-3.5 w-3.5 text-muted-foreground shrink-0" />
          <span className="truncate">{listing.sub_city.name}</span>
        </div>
      </div>

      <div className="flex items-center justify-between text-xs">
        <span className="text-muted-foreground">{SOURCE_LABELS[listing.listing_source] ?? listing.listing_source}</span>
        <Link href={`/dashboard/listings/${listing.id}/edit`}
          className="inline-flex items-center gap-1 text-indigo-400 hover:text-indigo-300">
          <ExternalLink className="h-3.5 w-3.5" /> Review details
        </Link>
      </div>

      {error && (
        <div className="rounded border border-red-500/20 bg-red-500/10 p-2 text-xs text-red-300 flex items-start gap-1.5">
          <AlertTriangle className="h-3.5 w-3.5 mt-0.5 shrink-0" /> {error}
        </div>
      )}

      {rejecting ? (
        <RejectDialog onConfirm={reject} onCancel={() => setRejecting(false)} isPending={isPending} />
      ) : (
        <div className="flex gap-2 pt-1">
          <Button size="sm" onClick={approve} disabled={isPending}
            className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white h-8 text-xs">
            <CheckCircle className="h-3.5 w-3.5 mr-1.5" /> {isPending ? 'Processing…' : 'Approve'}
          </Button>
          <Button size="sm" variant="outline" onClick={() => { setError(null); setRejecting(true); }} disabled={isPending}
            className="flex-1 border-red-700/50 text-red-400 hover:bg-red-500/10 hover:text-red-300 h-8 text-xs">
            <XCircle className="h-3.5 w-3.5 mr-1.5" /> Reject
          </Button>
        </div>
      )}
    </div>
  );
}

// ── Panel ───────────────────────────────────────────────────────────────────────

export function ApprovalQueuePanel({ listings }: { listings: ListingListItem[] }) {
  const [queue, setQueue] = useState<ListingListItem[]>(listings);
  const remove = (id: string) => setQueue((prev) => prev.filter((l) => l.id !== id));

  if (queue.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-24 text-center border border-border rounded-xl bg-card/40">
        <CheckCircle className="h-12 w-12 text-emerald-500/40 mb-4" />
        <p className="text-lg font-medium text-muted-foreground">All caught up</p>
        <p className="text-sm text-muted-foreground mt-1">No listings are waiting for review.</p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
      {queue.map((listing) => (
        <ApprovalCard key={listing.id} listing={listing} onDone={remove} />
      ))}
    </div>
  );
}
