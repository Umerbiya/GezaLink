'use client';

import React, { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { approvePayout, rejectPayout, settlePayout } from '@kiraylink/api';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { MoreHorizontal, CheckCircle, XCircle, Building, AlertTriangle } from 'lucide-react';

const STATUS_COLORS: Record<string, string> = {
  pending: 'bg-amber-500/10 text-amber-400 border-amber-500/20',
  approved: 'bg-indigo-500/10 text-indigo-400 border-indigo-500/20',
  rejected: 'bg-red-500/10 text-red-400 border-red-500/20',
  settled: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
};

export function PayoutsTable({ payouts, myId }: { payouts: any[], myId: string }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [statusFilter, setStatusFilter] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());

  // Settlement Dialog State
  const [settleOpen, setSettleOpen] = useState(false);
  const [activePayoutId, setActivePayoutId] = useState<string | null>(null);
  const [bankRef, setBankRef] = useState('');

  // Rejection Dialog State
  const [rejectOpen, setRejectOpen] = useState(false);
  const [rejectPayoutId, setRejectPayoutId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('');

  const updateFilter = (value: string | null) => {
    setStatusFilter(value ?? '');
    const params = new URLSearchParams(window.location.search);
    if (value && value !== '__all__') params.set('status', value);
    else params.delete('status');
    router.push(`/dashboard/payouts?${params.toString()}`);
  };

  const toggleSelect = (id: string) => {
    const newSet = new Set(selectedIds);
    if (newSet.has(id)) newSet.delete(id);
    else newSet.add(id);
    setSelectedIds(newSet);
  };

  const toggleAll = () => {
    if (selectedIds.size === payouts.filter(p => p.status === 'pending' && p.payee_id !== myId).length) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(payouts.filter(p => p.status === 'pending' && p.payee_id !== myId).map(p => p.id)));
    }
  };

  const handleBulkApprove = () => {
    if (selectedIds.size === 0) return;
    startTransition(async () => {
      const res = await approvePayout(Array.from(selectedIds));
      if (res?.error) alert(res.error);
      else setSelectedIds(new Set());
    });
  };

  const handleApprove = (id: string) => {
    startTransition(async () => {
      const res = await approvePayout(id);
      if (res?.error) alert(res.error);
    });
  };

  const openRejectDialog = (id: string) => {
    setRejectPayoutId(id);
    setRejectReason('');
    setRejectOpen(true);
  };

  const submitRejection = () => {
    if (!rejectPayoutId || !rejectReason.trim()) return;
    startTransition(async () => {
      const res = await rejectPayout(rejectPayoutId, rejectReason.trim());
      if (res?.error) alert(res.error.message);
      else {
        setRejectOpen(false);
        setRejectPayoutId(null);
        setRejectReason('');
        router.refresh();
      }
    });
  };

  const submitSettlement = () => {
    if (!activePayoutId || !bankRef) return;
    startTransition(async () => {
      const res = await settlePayout(activePayoutId, bankRef);
      if (res?.error) {
        alert(res.error);
      } else {
        setSettleOpen(false);
        setActivePayoutId(null);
        setBankRef('');
      }
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-100">Payout Management</h1>
          <p className="text-sm text-zinc-400">Review, approve, and settle commission disbursements.</p>
        </div>
        <div className="flex items-center gap-3">
          {selectedIds.size > 0 && (
            <Button onClick={handleBulkApprove} disabled={isPending} className="bg-indigo-600 hover:bg-indigo-700 text-white">
              <CheckCircle className="h-4 w-4 mr-2" />
              Approve Selected ({selectedIds.size})
            </Button>
          )}
          <Select value={statusFilter} onValueChange={(val: any) => updateFilter(val)}>
            <SelectTrigger className="w-48 bg-zinc-900 border-zinc-800 text-zinc-100">
              <SelectValue placeholder="Filter by status" />
            </SelectTrigger>
            <SelectContent className="bg-zinc-900 border-zinc-800 text-zinc-100">
              <SelectItem value="__all__">All Payouts</SelectItem>
              <SelectItem value="pending">Pending Approval</SelectItem>
              <SelectItem value="approved">Approved (Unpaid)</SelectItem>
              <SelectItem value="settled">Settled</SelectItem>
              <SelectItem value="rejected">Rejected</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      <Card className="bg-zinc-900 border-zinc-800 shadow-none">
        <CardContent className="p-0">
          <Table>
            <TableHeader className="border-zinc-800">
              <TableRow className="border-zinc-800 hover:bg-transparent">
                <TableHead className="w-12 pl-6">
                  <input type="checkbox"
                    checked={payouts.filter(p => p.status === 'pending' && p.payee_id !== myId).length > 0 && selectedIds.size === payouts.filter(p => p.status === 'pending' && p.payee_id !== myId).length}
                    onChange={toggleAll}
                    disabled={payouts.filter(p => p.status === 'pending' && p.payee_id !== myId).length === 0}
                    className="border-zinc-700 w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 bg-zinc-900"
                  />
                </TableHead>
                <TableHead className="text-zinc-400">Payee</TableHead>
                <TableHead className="text-zinc-400">Amount</TableHead>
                <TableHead className="text-zinc-400">Transaction</TableHead>
                <TableHead className="text-zinc-400">Status</TableHead>
                <TableHead className="text-zinc-400">Bank Ref</TableHead>
                <TableHead className="text-zinc-400 text-right pr-6">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {payouts.length === 0 ? (
                <TableRow className="border-zinc-800">
                  <TableCell colSpan={7} className="text-center py-12 text-zinc-500">
                    No payouts found.
                  </TableCell>
                </TableRow>
              ) : (
                payouts.map((payout) => {
                  const canApprove = payout.status === 'pending' && payout.payee_id !== myId;
                  const canSettle = payout.status === 'approved';

                  return (
                    <TableRow key={payout.id} className="border-zinc-800 hover:bg-zinc-800/40 group">
                      <TableCell className="pl-6">
                        <input type="checkbox"
                          checked={selectedIds.has(payout.id)}
                          onChange={() => toggleSelect(payout.id)}
                          disabled={!canApprove}
                          className="border-zinc-700 w-4 h-4 rounded text-indigo-600 focus:ring-indigo-500 bg-zinc-900 disabled:opacity-50"
                        />
                      </TableCell>
                      <TableCell>
                        <div className="text-sm font-medium text-zinc-200">{payout.payee.full_name}</div>
                        <div className="text-xs text-zinc-500 capitalize">{payout.payout_type.replace('_', ' ')}</div>
                      </TableCell>
                      <TableCell>
                        <span className="text-sm font-medium text-zinc-200">
                          {Number(payout.amount).toLocaleString('en-US', { minimumFractionDigits: 2 })} ETB
                        </span>
                      </TableCell>
                      <TableCell>
                        <Link href={`/dashboard/transactions/${payout.transaction_id}`} className="text-sm text-indigo-400 hover:underline font-mono">
                          {payout.transaction_id.split('-')[0]}
                        </Link>
                      </TableCell>
                      <TableCell>
                        <Badge variant="outline" className={`capitalize ${STATUS_COLORS[payout.status]}`}>
                          {payout.status}
                        </Badge>
                      </TableCell>
                      <TableCell>
                        {payout.bank_reference_id ? (
                          <span className="text-xs text-zinc-400 font-mono flex items-center gap-1">
                            <Building className="h-3 w-3" /> {payout.bank_reference_id}
                          </span>
                        ) : (
                          <span className="text-zinc-600 text-xs">—</span>
                        )}
                      </TableCell>
                      <TableCell className="text-right pr-6">
                        <DropdownMenu>
                          <DropdownMenuTrigger className="inline-flex h-8 w-8 items-center justify-center rounded-md hover:bg-zinc-800 text-zinc-400 focus:outline-none">
                            <MoreHorizontal className="h-4 w-4" />
                          </DropdownMenuTrigger>
                          <DropdownMenuContent align="end" className="bg-zinc-950 border-zinc-800 text-zinc-100">
                            <DropdownMenuLabel>Actions</DropdownMenuLabel>
                            <DropdownMenuSeparator className="bg-zinc-800" />
                            
                            {canApprove && (
                              <>
                                <DropdownMenuItem onClick={() => handleApprove(payout.id)} className="focus:bg-indigo-500/20 focus:text-indigo-400 cursor-pointer">
                                  <CheckCircle className="mr-2 h-4 w-4" /> Approve Payout
                                </DropdownMenuItem>
                                <DropdownMenuItem onClick={() => openRejectDialog(payout.id)} className="focus:bg-red-500/20 focus:text-red-400 cursor-pointer">
                                  <XCircle className="mr-2 h-4 w-4" /> Reject
                                </DropdownMenuItem>
                              </>
                            )}

                            {canSettle && (
                              <DropdownMenuItem 
                                onClick={() => { setActivePayoutId(payout.id); setSettleOpen(true); }} 
                                className="focus:bg-emerald-500/20 focus:text-emerald-400 cursor-pointer"
                              >
                                <Building className="mr-2 h-4 w-4" /> Mark as Settled
                              </DropdownMenuItem>
                            )}
                            
                            {payout.status === 'pending' && payout.payee_id === myId && (
                              <DropdownMenuItem disabled className="text-zinc-500">
                                Cannot approve own payout
                              </DropdownMenuItem>
                            )}
                          </DropdownMenuContent>
                        </DropdownMenu>
                      </TableCell>
                    </TableRow>
                  );
                })
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {/* Settle Payout Dialog */}
      <Dialog open={settleOpen} onOpenChange={setSettleOpen}>
        <DialogContent className="bg-zinc-900 border-zinc-800 text-zinc-100">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <Building className="h-5 w-5 text-emerald-400" /> Settle Payout
            </DialogTitle>
            <DialogDescription className="text-zinc-400">
              Record the manual bank transfer for this payout. A <strong className="text-zinc-200">payout_debit</strong> ledger entry will be created. <strong className="text-zinc-200">This is irreversible.</strong>
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="flex items-start gap-2 rounded border border-amber-500/20 bg-amber-500/10 p-3">
              <AlertTriangle className="h-4 w-4 text-amber-400 mt-0.5 shrink-0" />
              <p className="text-sm text-amber-300">Only mark as settled after you have physically transferred the funds to the payee&#39;s bank account.</p>
            </div>
            <div className="space-y-2">
              <label className="text-sm font-medium text-zinc-300">Bank Reference ID / Tx Hash</label>
              <Input
                value={bankRef}
                onChange={(e) => setBankRef(e.target.value)}
                placeholder="e.g. FT1234567890"
                className="bg-zinc-950 border-zinc-800 text-zinc-100 font-mono"
                autoFocus
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setSettleOpen(false)} className="text-zinc-400 hover:text-white">Cancel</Button>
            <Button onClick={submitSettlement} disabled={isPending || !bankRef.trim()} className="bg-emerald-600 hover:bg-emerald-700 text-white">
              {isPending ? 'Processing…' : 'Confirm Settlement'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Reject Payout Dialog */}
      <Dialog open={rejectOpen} onOpenChange={setRejectOpen}>
        <DialogContent className="bg-zinc-900 border-zinc-800 text-zinc-100">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-400">
              <XCircle className="h-5 w-5" /> Reject Payout
            </DialogTitle>
            <DialogDescription className="text-zinc-400">
              A rejection reason is required and will be logged in the Audit Log. The payee will be notified.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            <div className="space-y-2">
              <label className="text-sm font-medium text-zinc-300">Rejection Reason <span className="text-red-400">*</span></label>
              <Input
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="e.g. Broker has active compliance flag"
                className="bg-zinc-950 border-zinc-800 text-zinc-100"
                autoFocus
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setRejectOpen(false)} className="text-zinc-400 hover:text-white">Cancel</Button>
            <Button onClick={submitRejection} disabled={isPending || !rejectReason.trim()} className="bg-red-600 hover:bg-red-700 text-white">
              {isPending ? 'Processing…' : 'Reject Payout'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
