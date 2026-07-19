'use client';

import React from 'react';
import Link from 'next/link';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { ArrowUpRight, ArrowDownRight, RefreshCcw, Lock } from 'lucide-react';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

export function MyLedger({ ledgerEntries }: { ledgerEntries: any[] }) {
  const getEntryIcon = (type: string) => {
    switch (type) {
      case 'commission_credit': return <ArrowUpRight className="h-4 w-4 text-emerald-400" />;
      case 'payout_debit': return <ArrowDownRight className="h-4 w-4 text-amber-400" />;
      case 'adjustment': return <RefreshCcw className="h-4 w-4 text-indigo-400" />;
      default: return <Lock className="h-4 w-4 text-muted-foreground" />;
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-lg font-semibold tracking-tight text-foreground">Ledger Entries</h2>
        <p className="text-sm text-muted-foreground">Every commission credit, payout, and adjustment with your running balance.</p>
      </div>

      <Card className="bg-card border-border shadow-none">
        <CardContent className="p-0">
          <Table>
            <TableHeader className="border-border">
              <TableRow className="border-border hover:bg-transparent">
                <TableHead className="text-muted-foreground pl-6">Timestamp</TableHead>
                <TableHead className="text-muted-foreground">Recipient</TableHead>
                <TableHead className="text-muted-foreground">Transaction ID</TableHead>
                <TableHead className="text-muted-foreground">Entry Type</TableHead>
                <TableHead className="text-muted-foreground text-right">Amount (ETB)</TableHead>
                <TableHead className="text-muted-foreground text-right pr-6">Running Bal.</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {ledgerEntries.length === 0 ? (
                <TableRow className="border-border">
                  <TableCell colSpan={6} className="text-center py-12 text-muted-foreground">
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
                      <div className="text-sm font-medium text-foreground">{entry.recipient_name}</div>
                      <div className="text-xs text-muted-foreground capitalize">{entry.recipient_role.replace('_', ' ')}</div>
                    </TableCell>
                    <TableCell>
                      {entry.transaction_id ? (
                        <Link href={`/dashboard/transactions/${entry.transaction_id}`} className="text-indigo-400 hover:underline text-sm font-mono">
                          {entry.transaction_id.split('-')[0]}
                        </Link>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </TableCell>
                    <TableCell>
                      <div className="flex items-center gap-2">
                        {getEntryIcon(entry.entry_type)}
                        <span className="text-sm text-muted-foreground capitalize">{entry.entry_type.replace('_', ' ')}</span>
                      </div>
                      {entry.note && <div className="text-xs text-muted-foreground mt-0.5">{entry.note}</div>}
                    </TableCell>
                    <TableCell className="text-right text-sm font-medium">
                      <span className={Number(entry.amount) > 0 ? "text-emerald-400" : "text-amber-400"}>
                        {Number(entry.amount) > 0 ? '+' : ''}{Number(entry.amount).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                      </span>
                    </TableCell>
                    <TableCell className="text-right pr-6 text-sm text-muted-foreground font-mono">
                      {Number(entry.running_balance).toLocaleString('en-US', { minimumFractionDigits: 2 })}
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
