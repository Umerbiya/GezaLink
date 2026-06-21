'use client';

import React, { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { closeListingDeal } from '@kiraylink/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { CalendarDays, AlertTriangle } from 'lucide-react';

export function DealClosedForm({ listing, completedShowings }: { listing: any, completedShowings: any[] }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [closingPrice, setClosingPrice] = useState(listing.price.toString());
  const [closedAt, setClosedAt] = useState(new Date().toISOString().split('T')[0]);
  const [showingId, setShowingId] = useState<string>('none');
  const [leaseStart, setLeaseStart] = useState('');
  const [leaseEnd, setLeaseEnd] = useState('');
  const [confirmTitle, setConfirmTitle] = useState('');
  const [open, setOpen] = useState(false);

  const isRent = listing.purpose === 'rent';
  const isFormValid = closingPrice && closedAt && (!isRent || (leaseStart && leaseEnd));
  const canConfirm = confirmTitle === listing.title;

  const handleSubmit = () => {
    startTransition(async () => {
      const payload = {
        listingId: listing.id,
        closingPrice: parseFloat(closingPrice),
        closedAt: new Date(closedAt),
        showingRequestId: showingId !== 'none' ? showingId : undefined,
        leaseStart: isRent && leaseStart ? new Date(leaseStart) : undefined,
        leaseEnd: isRent && leaseEnd ? new Date(leaseEnd) : undefined,
      };

      const res = await closeListingDeal(payload);
      if (res?.error) {
        alert(res.error);
      } else {
        setOpen(false);
        router.push(`/dashboard/listings/${listing.id}/edit`);
      }
    });
  };

  return (
    <div className="space-y-6">
      <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
        <div className="space-y-2">
           <label className="text-zinc-300">Closing Price (ETB)</label>
          <Input 
            type="number" 
            value={closingPrice} 
            onChange={(e) => setClosingPrice(e.target.value)} 
            className="bg-zinc-950 border-zinc-800 text-zinc-100" 
          />
        </div>

        <div className="space-y-2">
           <label className="text-zinc-300">Closing Date</label>
          <Input 
            type="date" 
            value={closedAt} 
            onChange={(e) => setClosedAt(e.target.value)} 
            className="bg-zinc-950 border-zinc-800 text-zinc-100" 
          />
        </div>
      </div>

      <div className="space-y-2">
         <label className="text-zinc-300">Attached Showing (Optional)</label>
        <Select value={showingId} onValueChange={(val: any) => setShowingId(val || 'none')}>
          <SelectTrigger className="bg-zinc-950 border-zinc-800 text-zinc-100">
            <SelectValue placeholder="Select a completed showing" />
          </SelectTrigger>
          <SelectContent className="bg-zinc-900 border-zinc-800 text-zinc-100">
            <SelectItem value="none">No showing attached</SelectItem>
            {completedShowings.map(s => (
              <SelectItem key={s.id} value={s.id}>
                {s.client.full_name} ({new Date(s.created_at).toLocaleDateString()})
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {isRent && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-6 pt-4 border-t border-zinc-800">
          <div className="space-y-2">
             <label className="text-zinc-300 flex items-center gap-1.5"><CalendarDays className="h-4 w-4" /> Lease Start Date</label>
            <Input 
              type="date" 
              value={leaseStart} 
              onChange={(e) => setLeaseStart(e.target.value)} 
              className="bg-zinc-950 border-zinc-800 text-zinc-100" 
            />
          </div>
          <div className="space-y-2">
             <label className="text-zinc-300 flex items-center gap-1.5"><CalendarDays className="h-4 w-4" /> Lease End Date</label>
            <Input 
              type="date" 
              value={leaseEnd} 
              onChange={(e) => setLeaseEnd(e.target.value)} 
              className="bg-zinc-950 border-zinc-800 text-zinc-100" 
            />
          </div>
        </div>
      )}

      <div className="pt-6 flex justify-end">
        <Dialog open={open} onOpenChange={setOpen}>
          <DialogTrigger render={<Button disabled={!isFormValid} className="bg-indigo-600 hover:bg-indigo-700 text-white" />}>
            Proceed to Close
          </DialogTrigger>
          <DialogContent className="bg-zinc-900 border-zinc-800 text-zinc-100">
            <DialogHeader>
              <DialogTitle className="flex items-center gap-2 text-red-400">
                <AlertTriangle className="h-5 w-5" /> Irreversible Action
              </DialogTitle>
              <DialogDescription className="text-zinc-400">
                Closing a deal will lock the listing, generate the financial ledger, and queue payouts. This action cannot be undone.
              </DialogDescription>
            </DialogHeader>
            <div className="space-y-4 py-4">
              <div className="bg-zinc-950 p-3 rounded-lg text-sm font-medium text-zinc-300 select-none">
                {listing.title}
              </div>
              <div className="space-y-2">
                 <label>Type the listing title to confirm</label>
                <Input 
                  value={confirmTitle}
                  onChange={(e) => setConfirmTitle(e.target.value)}
                  placeholder={listing.title}
                  className="bg-zinc-950 border-zinc-800 text-zinc-100"
                />
              </div>
            </div>
            <DialogFooter>
              <Button variant="ghost" onClick={() => setOpen(false)} className="text-zinc-400 hover:text-white">Cancel</Button>
              <Button onClick={handleSubmit} disabled={isPending || !canConfirm} className="bg-red-600 hover:bg-red-700 text-white">
                {isPending ? 'Processing...' : 'Confirm Closure'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </div>
  );
}
