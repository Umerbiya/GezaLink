'use client';

import React, { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { settlePayout } from '@Gezalink/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { AlertTriangle, CheckCircle, CreditCard, User, Banknote } from 'lucide-react';

function formatETB(value: string | number) {
  return Number(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

const PAYOUT_TYPE_LABEL: Record<string, string> = {
  broker: 'Broker',
  subcity_admin: 'SubCity Admin',
  city_admin: 'City Admin',
  company: 'Company',
};

interface ApprovedPayout {
  id: string;
  payout_type: string;
  status: string;
  amount: string;
  payee: { full_name: string; role: string };
  transaction?: any;
}

function MarkPaidDialog({
  payout,
  onClose,
  onSuccess,
}: {
  payout: ApprovedPayout;
  onClose: () => void;
  onSuccess: () => void;
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [bankRef, setBankRef] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);

  const handleConfirm = () => {
    if (!bankRef.trim()) return;
    setError(null);
    startTransition(async () => {
      const res = await settlePayout(payout.id, bankRef.trim());
      if (res?.error) {
        setError(res.error.message ?? 'Settlement failed');
      } else {
        setDone(true);
        onSuccess();
        router.refresh();
        setTimeout(onClose, 1200);
      }
    });
  };

  return (
    <DialogContent className="bg-card border-border text-foreground max-w-sm">
      <DialogHeader>
        <DialogTitle className="flex items-center gap-2">
          <Banknote className="h-5 w-5 text-emerald-400" />
          Mark Payout as Paid
        </DialogTitle>
        <DialogDescription className="text-muted-foreground">
          Confirm that you have wired funds to this payee.
        </DialogDescription>
      </DialogHeader>

      <div className="space-y-4 py-2">
        <div className="rounded-lg border border-border bg-black/60 p-3 space-y-1.5">
          <div className="flex justify-between text-sm">
            <span className="text-muted-foreground">Payee</span>
            <span className="text-foreground">{payout.payee.full_name}</span>
          </div>
          <div className="flex justify-between text-sm">
            <span className="text-muted-foreground">Role</span>
            <span className="text-muted-foreground">{PAYOUT_TYPE_LABEL[payout.payout_type] ?? payout.payout_type}</span>
          </div>
          <div className="flex justify-between text-sm border-t border-border/60 pt-1.5 mt-1.5">
            <span className="text-muted-foreground">Amount</span>
            <span className="font-mono font-bold text-emerald-400">ETB {formatETB(payout.amount)}</span>
          </div>
        </div>

        <div className="space-y-1.5">
          <label className="text-sm font-medium text-muted-foreground">Outbound Bank Reference ID</label>
          <Input
            value={bankRef}
            onChange={(e) => setBankRef(e.target.value)}
            placeholder="e.g. FT0987654321"
            className="bg-background border-border text-foreground font-mono"
            autoFocus
          />
        </div>

        {error && (
          <div className="rounded border border-red-500/20 bg-red-500/10 p-3 flex items-start gap-2">
            <AlertTriangle className="h-4 w-4 text-red-400 mt-0.5 shrink-0" />
            <p className="text-sm text-red-300">{error}</p>
          </div>
        )}

        {done && (
          <div className="rounded border border-emerald-500/20 bg-emerald-500/10 p-3 flex items-center gap-2">
            <CheckCircle className="h-4 w-4 text-emerald-400" />
            <p className="text-sm text-emerald-300">Payout settled successfully.</p>
          </div>
        )}
      </div>

      <DialogFooter>
        <Button variant="ghost" onClick={onClose} disabled={isPending} className="text-muted-foreground hover:text-foreground">
          Cancel
        </Button>
        <Button
          onClick={handleConfirm}
          disabled={isPending || !bankRef.trim() || done}
          className="bg-emerald-600 hover:bg-emerald-700 text-white"
        >
          {isPending ? 'Processing…' : 'Confirm Payment'}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}

export function AwaitingPayoutsPanel({ payouts }: { payouts: ApprovedPayout[] }) {
  const [selectedPayout, setSelectedPayout] = useState<ApprovedPayout | null>(null);
  const [settledIds, setSettledIds] = useState<Set<string>>(new Set());

  if (payouts.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center py-20 text-center border border-border rounded-xl bg-card/40 mt-6">
        <CheckCircle className="h-12 w-12 text-emerald-500/40 mb-4" />
        <p className="text-lg font-medium text-muted-foreground">No pending payouts</p>
        <p className="text-sm text-muted-foreground mt-1">All approved commission payouts have been settled.</p>
      </div>
    );
  }

  return (
    <>
      <Card className="bg-card border-border shadow-none mt-6">
        <CardHeader className="border-b border-border">
          <CardTitle className="text-foreground flex items-center gap-2">
            <CreditCard className="h-5 w-5 text-emerald-400" />
            Awaiting Payout
          </CardTitle>
          <CardDescription className="text-muted-foreground">
            These payouts have been approved. Wire the funds to the respective payees and mark them as paid.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader className="border-border">
              <TableRow className="border-border hover:bg-transparent">
                <TableHead className="text-muted-foreground pl-6">Payee</TableHead>
                <TableHead className="text-muted-foreground">Role</TableHead>
                <TableHead className="text-muted-foreground">Amount</TableHead>
                <TableHead className="text-muted-foreground text-right pr-6">Action</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {payouts.map((payout) => {
                if (settledIds.has(payout.id)) return null;

                const isRetained = payout.payout_type === 'company' || payout.payout_type === 'city_admin';
                if (payout.status !== 'approved') return null;

                return (
                  <TableRow key={payout.id} className="border-border hover:bg-muted/40">
                    <TableCell className="pl-6">
                      <div className="flex items-center gap-2">
                        <User className="h-4 w-4 text-muted-foreground" />
                        <span className="text-sm font-medium text-foreground">{payout.payee.full_name}</span>
                      </div>
                    </TableCell>
                    <TableCell>
                      <Badge variant="outline" className="text-xs border-border text-muted-foreground">
                        {PAYOUT_TYPE_LABEL[payout.payout_type] ?? payout.payout_type}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <span className="font-mono text-sm text-foreground font-medium">
                        ETB {formatETB(payout.amount)}
                      </span>
                    </TableCell>
                    <TableCell className="text-right pr-6">
                      {isRetained ? (
                        <span className="text-xs text-muted-foreground italic">Retained by platform</span>
                      ) : (
                        <Button
                          size="sm"
                          onClick={() => setSelectedPayout(payout)}
                          className="bg-emerald-600 hover:bg-emerald-700 text-white text-xs h-7 px-3"
                        >
                          Mark Paid
                        </Button>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {selectedPayout && (
        <Dialog open={!!selectedPayout} onOpenChange={(open) => { if (!open) setSelectedPayout(null); }}>
          <MarkPaidDialog
            payout={selectedPayout}
            onClose={() => setSelectedPayout(null)}
            onSuccess={() => setSettledIds(prev => new Set(prev).add(selectedPayout.id))}
          />
        </Dialog>
      )}
    </>
  );
}
