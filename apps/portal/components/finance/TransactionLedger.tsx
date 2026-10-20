'use client';

import React from 'react';
import Link from 'next/link';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { DealCorrectionPanel } from '@/components/finance/DealCorrectionPanel';
import { RaiseDisputeDialog } from '@/components/disputes/RaiseDisputeDialog';
import {
  ArrowLeft, ArrowUpRight, ArrowDownRight, RefreshCcw, Lock,
  FileSignature, ReceiptText, User,
} from 'lucide-react';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

function formatETB(value: string | number): string {
  return Number(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

const humanize = (s: string) => s.replace(/_/g, ' ');

const VERIFICATION_META: Record<string, { label: string; cls: string }> = {
  pending_financial_verification: { label: 'Pending Financial Verification', cls: 'bg-amber-500/10 text-amber-400 border-amber-500/20' },
  verified: { label: 'Verified', cls: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' },
  rejected: { label: 'Rejected', cls: 'bg-red-500/10 text-red-400 border-red-500/20' },
  correction_requested: { label: 'Needs correction', cls: 'bg-orange-500/10 text-orange-400 border-orange-500/20' },
  abandoned: { label: 'Abandoned', cls: 'bg-red-500/10 text-red-400 border-red-500/20' },
};

interface LedgerEntry {
  id: string;
  created_at: Date | string;
  entry_type: string;
  amount: string;
  running_balance: string;
  recipient: { full_name: string; role: string };
}

interface LedgerTransaction {
  id: string;
  closed_at: Date | string;
  closing_price: string;
  total_commission: string | null;
  contract_type: string | null;
  payment_channel: string | null;
  verification_status: string;
  correction_reason?: string | null;
  abandon_reason?: string | null;
  buyer_name: string | null;
  buyer_phone: string | null;
  seller_name: string | null;
  seller_phone: string | null;
  executed_by?: { full_name: string } | null;
  listing?: { title: string } | null;
  invoice?: { invoice_number: string } | null;
}

export function TransactionLedger({
  transaction,
  ledgerEntries,
  canRaiseDispute = false,
}: {
  transaction: LedgerTransaction;
  ledgerEntries: LedgerEntry[];
  /** City Admin, City Finance and Super Admin (the server re-checks the city). */
  canRaiseDispute?: boolean;
}) {
  const getEntryIcon = (type: string) => {
    switch (type) {
      case 'commission_credit': return <ArrowUpRight className="h-4 w-4 text-emerald-400" />;
      case 'payout_debit': return <ArrowDownRight className="h-4 w-4 text-amber-400" />;
      case 'adjustment': return <RefreshCcw className="h-4 w-4 text-indigo-400" />;
      default: return <Lock className="h-4 w-4 text-muted-foreground" />;
    }
  };

  const verification = VERIFICATION_META[transaction.verification_status] ?? null;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center gap-3">
        <Link href="/admin/listings">
          <Button variant="ghost" size="icon" className="text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-4 w-4" />
          </Button>
        </Link>
        <div className="flex-1 min-w-0">
          <h1 className="text-2xl font-bold tracking-tight text-foreground truncate">
            {transaction.listing?.title ?? 'Transaction'}
          </h1>
          <p className="text-sm text-muted-foreground">
            Deal #{transaction.id.split('-')[0]} · closed {new Date(transaction.closed_at).toLocaleDateString()}
            {transaction.executed_by?.full_name ? ` by ${transaction.executed_by.full_name}` : ''}
          </p>
        </div>
        <div className="flex items-center gap-2">
          {canRaiseDispute && <RaiseDisputeDialog subjectType="deal" subjectId={transaction.id} />}
          <Link href={`/admin/transactions/${transaction.id}/agreement`}>
            <Button variant="outline" size="sm">
              <FileSignature className="h-3.5 w-3.5" /> Legal Agreement
            </Button>
          </Link>
          <Link href={`/admin/transactions/${transaction.id}/invoice`}>
            <Button
              variant="outline"
              size="sm"
              disabled={!transaction.invoice}
              title={transaction.invoice ? undefined : 'Issued once City Finance verifies the deal'}
            >
              <ReceiptText className="h-3.5 w-3.5" />
              {transaction.invoice ? `Invoice ${transaction.invoice.invoice_number}` : 'Invoice (pending)'}
            </Button>
          </Link>
        </div>
      </div>

      <DealCorrectionPanel
        dealId={transaction.id}
        status={transaction.verification_status}
        correctionReason={transaction.correction_reason ?? null}
        abandonReason={transaction.abandon_reason ?? null}
      />

      {/* Deal summary */}
      <Card className="bg-card border-border shadow-none">
        <CardContent className="grid grid-cols-2 gap-4 pt-6 text-sm sm:grid-cols-3 lg:grid-cols-5">
          <div>
            <div className="text-xs text-muted-foreground">Closing Price</div>
            <div className="font-semibold text-foreground font-mono">ETB {formatETB(transaction.closing_price)}</div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">Total Commission</div>
            <div className="font-semibold text-indigo-400 font-mono">
              {transaction.total_commission ? `ETB ${formatETB(transaction.total_commission)}` : '—'}
            </div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">Contract</div>
            <div className="font-medium text-foreground capitalize">{transaction.contract_type ?? '—'}</div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">Payment</div>
            <div className="font-medium text-foreground capitalize">{humanize(transaction.payment_channel ?? '—')}</div>
          </div>
          <div>
            <div className="text-xs text-muted-foreground">Status</div>
            {verification ? (
              <Badge variant="outline" className={verification.cls}>{verification.label}</Badge>
            ) : (
              <span className="text-muted-foreground">—</span>
            )}
          </div>
          {(transaction.buyer_name || transaction.seller_name) && (
            <div className="col-span-full grid grid-cols-1 gap-2 border-t border-border pt-3 sm:grid-cols-2">
              <div className="flex items-center gap-2 text-muted-foreground">
                <User className="h-3.5 w-3.5" />
                <span className="text-xs">Buyer/Tenant:</span>
                <span className="text-sm font-medium text-foreground">{transaction.buyer_name ?? '—'}</span>
                <span className="text-xs font-mono">{transaction.buyer_phone ?? ''}</span>
              </div>
              <div className="flex items-center gap-2 text-muted-foreground">
                <User className="h-3.5 w-3.5" />
                <span className="text-xs">Seller/Owner:</span>
                <span className="text-sm font-medium text-foreground">{transaction.seller_name ?? '—'}</span>
                <span className="text-xs font-mono">{transaction.seller_phone ?? ''}</span>
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Card className="bg-card border-border shadow-none">
        <CardHeader className="border-b border-border pb-4">
          <div className="flex justify-between items-center">
            <CardTitle className="text-lg font-medium text-foreground">Ledger Entries</CardTitle>
            <Badge variant="outline" className="bg-indigo-500/10 text-indigo-400 border-indigo-500/20">
              Immutable Record
            </Badge>
          </div>
        </CardHeader>
        <CardContent className="p-0">
          <Table>
            <TableHeader className="border-border">
              <TableRow className="border-border hover:bg-transparent">
                <TableHead className="text-muted-foreground pl-6">Timestamp</TableHead>
                <TableHead className="text-muted-foreground">Party</TableHead>
                <TableHead className="text-muted-foreground">Entry Type</TableHead>
                <TableHead className="text-muted-foreground text-right">Amount (ETB)</TableHead>
                <TableHead className="text-muted-foreground text-right pr-6">Running Bal.</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {ledgerEntries.length === 0 ? (
                <TableRow className="border-border">
                  <TableCell colSpan={5} className="text-center py-12 text-muted-foreground">
                    No ledger entries found.
                  </TableCell>
                </TableRow>
              ) : (
                ledgerEntries.map((entry) => (
                  <TableRow key={entry.id} className="border-border hover:bg-muted/40">
                    <TableCell className="pl-6 text-sm text-muted-foreground">
                      {new Date(entry.created_at).toLocaleString()}
                    </TableCell>
                    <TableCell>
                      <div className="text-sm font-medium text-foreground">{entry.recipient.full_name}</div>
                      <div className="text-xs text-muted-foreground capitalize">{entry.recipient.role.replace('_', ' ')}</div>
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        {getEntryIcon(entry.entry_type)}
                        <span className="text-sm text-muted-foreground capitalize">{entry.entry_type.replace('_', ' ')}</span>
                      </div>
                    </TableCell>
                    <TableCell className="text-right text-sm font-medium">
                      <span className={Number(entry.amount) > 0 ? "text-emerald-400" : "text-amber-400"}>
                        {Number(entry.amount) > 0 ? '+' : ''}{formatETB(entry.amount)}
                      </span>
                    </TableCell>
                    <TableCell className="text-right pr-6 text-sm text-muted-foreground font-mono">
                      {formatETB(entry.running_balance)}
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>
    </div>
  );
}
