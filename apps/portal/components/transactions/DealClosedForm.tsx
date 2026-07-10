'use client';

import React, { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { closeListingDeal } from '@Gezalink/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { CalendarDays, AlertTriangle, Info } from 'lucide-react';

// Formats a decimal string as ETB with commas
function formatETB(value: string | number): string {
  return Number(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// Commission preview row
function CommissionRow({ label, share, amount }: { label: string; share: string | number; amount: string }) {
  return (
    <div className="flex items-center justify-between py-1.5 border-b border-border last:border-0">
      <div>
        <span className="text-sm text-muted-foreground">{label}</span>
        <span className="ml-2 text-xs text-muted-foreground">({Number(share).toFixed(2)}%)</span>
      </div>
      <span className="text-sm font-mono font-medium text-foreground">ETB {formatETB(amount)}</span>
    </div>
  );
}

interface CommissionSettingLike {
  broker_share_percentage: string | number;
  subcity_admin_share_percentage: string | number;
  city_admin_share_percentage: string | number;
  company_share_percentage: string | number;
}

function computePreview(closingPrice: string, setting: CommissionSettingLike | null) {
  if (!setting || !closingPrice || isNaN(Number(closingPrice)) || Number(closingPrice) <= 0) return null;
  try {
    const price = Number(closingPrice);
    // Use toFixed(10) arithmetic to reduce JS float noise for display only
    // Authoritative amounts are computed server-side with decimal.js
    const pct = (p: string | number) => Number(p);
    const toAmount = (share: number) => (price * share / 100).toFixed(2);
    const brokerShare = pct(setting.broker_share_percentage);
    const subcityShare = pct(setting.subcity_admin_share_percentage);
    const cityShare = pct(setting.city_admin_share_percentage);
    const companyShare = pct(setting.company_share_percentage);
    const total = Math.round((brokerShare + subcityShare + cityShare + companyShare) * 100) / 100;
    if (total !== 100) return null;
    return {
      broker: { share: setting.broker_share_percentage, amount: toAmount(brokerShare) },
      subcity_admin: { share: setting.subcity_admin_share_percentage, amount: toAmount(subcityShare) },
      city_admin: { share: setting.city_admin_share_percentage, amount: toAmount(cityShare) },
      company: { share: setting.company_share_percentage, amount: toAmount(companyShare) },
    };
  } catch {
    return null;
  }
}

export function DealClosedForm({
  listing,
  completedShowings,
  commissionSetting,
  hasBroker,
}: {
  listing: any;
  completedShowings: any[];
  commissionSetting?: CommissionSettingLike | null;
  hasBroker?: boolean;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  // Form state
  const [closingPrice, setClosingPrice] = useState(listing.price?.toString() ?? '');
  const [closedAt, setClosedAt] = useState(new Date().toISOString().split('T')[0]);
  const [showingId, setShowingId] = useState('none');
  const [leaseStart, setLeaseStart] = useState('');
  const [leaseEnd, setLeaseEnd] = useState('');

  // Confirmation dialog
  const [open, setOpen] = useState(false);
  const [confirmTitle, setConfirmTitle] = useState('');
  const [error, setError] = useState<string | null>(null);

  const isRent = listing.purpose === 'rent';
  const isFormValid =
    closingPrice &&
    Number(closingPrice) > 0 &&
    closedAt &&
    (!isRent || (leaseStart && leaseEnd));
  const canConfirm = confirmTitle.trim() === listing.title.trim();

  const preview = computePreview(closingPrice, commissionSetting ?? null);
  const hasBrokerRow = hasBroker && preview && Number(preview.broker.amount) > 0;

  const handleSubmit = () => {
    if (!canConfirm) return;
    setError(null);
    startTransition(async () => {
      const res = await closeListingDeal({
        listingId: listing.id,
        // Pass as string — never parseFloat (spec §1)
        closingPrice: closingPrice.trim(),
        closedAt: new Date(closedAt),
        showingRequestId: showingId !== 'none' ? showingId : undefined,
        leaseStart: isRent && leaseStart ? new Date(leaseStart) : undefined,
        leaseEnd: isRent && leaseEnd ? new Date(leaseEnd) : undefined,
      });

      if (res?.error) {
        setError(res.error.message ?? 'An error occurred');
      } else {
        setOpen(false);
        router.push(`/dashboard/listings/${listing.id}/edit`);
        router.refresh();
      }
    });
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="space-y-2">
          <label className="text-sm font-medium text-muted-foreground">Closing Price (ETB)</label>
          <Input
            type="number"
            min="1"
            step="any"
            value={closingPrice}
            onChange={(e) => setClosingPrice(e.target.value)}
            className="bg-background border-border text-foreground"
            placeholder="e.g. 2500000"
          />
        </div>
        <div className="space-y-2">
          <label className="text-sm font-medium text-muted-foreground">Closing Date</label>
          <Input
            type="date"
            value={closedAt}
            onChange={(e) => setClosedAt(e.target.value)}
            className="bg-background border-border text-foreground"
          />
        </div>
      </div>

      <div className="space-y-2">
        <label className="text-sm font-medium text-muted-foreground">Attached Showing (Optional)</label>
        <Select value={showingId} onValueChange={(val) => setShowingId(val || 'none')}>
          <SelectTrigger className="bg-background border-border text-foreground">
            <SelectValue placeholder="Select a completed showing" />
          </SelectTrigger>
          <SelectContent className="bg-card border-border text-foreground">
            <SelectItem value="none">No showing attached</SelectItem>
            {completedShowings.map((s) => (
              <SelectItem key={s.id} value={s.id}>
                {s.client?.full_name ?? 'Client'} &mdash; {new Date(s.created_at).toLocaleDateString('en-US')}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {isRent && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-4 border-t border-border">
          <div className="space-y-2">
            <label className="text-sm font-medium text-muted-foreground flex items-center gap-1.5">
              <CalendarDays className="h-4 w-4" /> Lease Start Date
            </label>
            <Input
              type="date"
              value={leaseStart}
              onChange={(e) => setLeaseStart(e.target.value)}
              className="bg-background border-border text-foreground"
            />
          </div>
          <div className="space-y-2">
            <label className="text-sm font-medium text-muted-foreground flex items-center gap-1.5">
              <CalendarDays className="h-4 w-4" /> Lease End Date
            </label>
            <Input
              type="date"
              value={leaseEnd}
              onChange={(e) => setLeaseEnd(e.target.value)}
              className="bg-background border-border text-foreground"
            />
          </div>
        </div>
      )}

      {/* Commission preview — live-updated as price changes */}
      {preview && (
        <div className="rounded-lg border border-border bg-black/60 p-4">
          <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3 flex items-center gap-1.5">
            <Info className="h-3.5 w-3.5" /> Commission Breakdown Preview
          </p>
          {hasBrokerRow && (
            <CommissionRow label="Broker" share={preview.broker.share} amount={preview.broker.amount} />
          )}
          <CommissionRow label="SubCity Admin" share={preview.subcity_admin.share} amount={preview.subcity_admin.amount} />
          <CommissionRow label="City Admin" share={preview.city_admin.share} amount={preview.city_admin.amount} />
          <CommissionRow label="Company" share={preview.company.share} amount={preview.company.amount} />
        </div>
      )}

      {!commissionSetting && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 flex items-start gap-2">
          <AlertTriangle className="h-4 w-4 text-amber-400 mt-0.5 shrink-0" />
          <p className="text-sm text-amber-300">
            No commission setting found for this listing source ({listing.listing_source}). The deal cannot be closed until a Super Admin configures the commission split.
          </p>
        </div>
      )}

      <div className="pt-4 flex justify-end">
        <Button
          disabled={!isFormValid || !commissionSetting}
          onClick={() => setOpen(true)}
          className="bg-indigo-600 hover:bg-indigo-700 text-white"
        >
          Proceed to Close
        </Button>
      </div>

      {/* Irreversible confirmation dialog */}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="bg-card border-border text-foreground max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-400">
              <AlertTriangle className="h-5 w-5" /> Irreversible Action
            </DialogTitle>
            <DialogDescription className="text-muted-foreground">
              Closing this deal will lock the listing, generate the financial ledger, and queue payout requests. <strong className="text-foreground">This cannot be undone.</strong>
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            {/* Commission breakdown in confirmation dialog */}
            {preview && (
              <div className="rounded-lg border border-border bg-black/60 p-3">
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-2">Commission to be generated</p>
                {hasBrokerRow && (
                  <CommissionRow label="Broker" share={preview.broker.share} amount={preview.broker.amount} />
                )}
                <CommissionRow label="SubCity Admin" share={preview.subcity_admin.share} amount={preview.subcity_admin.amount} />
                <CommissionRow label="City Admin" share={preview.city_admin.share} amount={preview.city_admin.amount} />
                <CommissionRow label="Company" share={preview.company.share} amount={preview.company.amount} />
              </div>
            )}

            <div className="bg-background p-3 rounded-lg text-sm font-medium text-muted-foreground select-none">
              {listing.title}
            </div>
            <div className="space-y-1.5">
              <label className="text-sm text-muted-foreground">Type the listing title to confirm:</label>
              <Input
                value={confirmTitle}
                onChange={(e) => setConfirmTitle(e.target.value)}
                placeholder={listing.title}
                className="bg-background border-border text-foreground"
                autoFocus
              />
            </div>
            {error && (
              <p className="text-sm text-red-400 bg-red-500/10 border border-red-500/20 rounded p-2">{error}</p>
            )}
          </div>

          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)} className="text-muted-foreground hover:text-foreground">
              Cancel
            </Button>
            <Button
              onClick={handleSubmit}
              disabled={isPending || !canConfirm}
              className="bg-red-600 hover:bg-red-700 text-white"
            >
              {isPending ? 'Processing...' : 'Confirm Closure'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
