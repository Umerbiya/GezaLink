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
      default: return <Lock className="h-4 w-4 text-zinc-500" />;
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <Link href="/dashboard/listings">
          <Button variant="ghost" size="icon" className="text-zinc-400 hover:text-white">
            <ArrowLeft className="h-4 w-4" />
          </Button>
        </Link>
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-100">Transaction Ledger</h1>
          <p className="text-sm text-zinc-400">Immutable financial record for deal #{transaction.id.split('-')[0]}</p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <Card className="bg-zinc-900 border-zinc-800 shadow-none col-span-1 md:col-span-3">
          <CardHeader className="border-b border-zinc-800 pb-4">
            <div className="flex justify-between items-center">
              <CardTitle className="text-lg font-medium text-zinc-100">Ledger Entries</CardTitle>
              <Badge variant="outline" className="bg-indigo-500/10 text-indigo-400 border-indigo-500/20">
                Closed At: {new Date(transaction.closed_at).toLocaleDateString()}
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            <Table>
              <TableHeader className="border-zinc-800">
                <TableRow className="border-zinc-800 hover:bg-transparent">
                  <TableHead className="text-zinc-400 pl-6">Timestamp</TableHead>
                  <TableHead className="text-zinc-400">Party</TableHead>
                  <TableHead className="text-zinc-400">Entry Type</TableHead>
                  <TableHead className="text-zinc-400 text-right">Amount (ETB)</TableHead>
                  <TableHead className="text-zinc-400 text-right pr-6">Running Bal.</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {ledgerEntries.length === 0 ? (
                  <TableRow className="border-zinc-800">
                    <TableCell colSpan={5} className="text-center py-12 text-zinc-500">
                      No ledger entries found.
                    </TableCell>
                  </TableRow>
                ) : (
                  ledgerEntries.map((entry) => (
                    <TableRow key={entry.id} className="border-zinc-800 hover:bg-zinc-800/40">
                      <TableCell className="pl-6 text-sm text-zinc-300">
                        {new Date(entry.created_at).toLocaleString()}
                      </TableCell>
                      <TableCell>
                        <div className="text-sm font-medium text-zinc-200">{entry.recipient.full_name}</div>
                        <div className="text-xs text-zinc-500 capitalize">{entry.recipient.role.replace('_', ' ')}</div>
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center gap-2">
                          {getEntryIcon(entry.entry_type)}
                          <span className="text-sm text-zinc-300 capitalize">{entry.entry_type.replace('_', ' ')}</span>
                        </div>
                      </TableCell>
                      <TableCell className="text-right text-sm font-medium">
                        <span className={Number(entry.amount) > 0 ? "text-emerald-400" : "text-amber-400"}>
                          {Number(entry.amount) > 0 ? '+' : ''}{Number(entry.amount).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                        </span>
                      </TableCell>
                      <TableCell className="text-right pr-6 text-sm text-zinc-400 font-mono">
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
