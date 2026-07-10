'use client';

import React from 'react';
import Link from 'next/link';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ArrowLeft, ArrowUpRight, ArrowDownRight, RefreshCcw, Lock } from 'lucide-react';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';

export function TransactionLedger({ transaction, ledgerEntries }: { transaction: any, ledgerEntries: any[] }) {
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
      <div className="flex items-center gap-4">
        <Link href="/dashboard/listings">
          <Button variant="ghost" size="icon" className="text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-4 w-4" />
          </Button>
        </Link>
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Transaction Ledger</h1>
          <p className="text-sm text-muted-foreground">Immutable financial record for deal #{transaction.id.split('-')[0]}</p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <Card className="bg-card border-border shadow-none col-span-1 md:col-span-3">
          <CardHeader className="border-b border-border pb-4">
            <div className="flex justify-between items-center">
              <CardTitle className="text-lg font-medium text-foreground">Ledger Entries</CardTitle>
              <Badge variant="outline" className="bg-indigo-500/10 text-indigo-400 border-indigo-500/20">
                Closed At: {new Date(transaction.closed_at).toLocaleDateString()}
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
    </div>
  );
}

// Removed inline Button
