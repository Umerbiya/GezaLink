'use client';

import React from 'react';
import Link from 'next/link';
import { formatETB } from '@Gezalink/core-sdk';
import type { MyCommission } from '@Gezalink/api';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';

const humanize = (s: string) => s.replace(/_/g, ' ');

function statusBadge(status: string) {
  const map: Record<string, string> = {
    unpaid: 'text-amber-500',
    payment_submitted: 'text-blue-400',
    paid: 'text-emerald-500',
  };
  return <Badge variant="secondary" className={`capitalize ${map[status] ?? ''}`}>{humanize(status)}</Badge>;
}

/**
 * The acting Broker / SubCity Admin's real-time commission history (Stage 10–11):
 * property, invoice number, closing price, total commission, their amount, status,
 * and the payment method / reference / date once settled.
 */
export function MyCommissions({ commissions }: { commissions: MyCommission[] }) {
  return (
    <div className="space-y-4">
      <div>
        <h2 className="text-lg font-semibold tracking-tight text-foreground">Commissions by Deal</h2>
        <p className="text-sm text-muted-foreground">Your commission on every verified deal, with live payment status.</p>
      </div>

      <Card className="bg-card border-border shadow-none">
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader className="border-border">
              <TableRow className="border-border hover:bg-transparent">
                <TableHead className="text-muted-foreground pl-6">Property</TableHead>
                <TableHead className="text-muted-foreground">Invoice</TableHead>
                <TableHead className="text-muted-foreground text-right">Closing price</TableHead>
                <TableHead className="text-muted-foreground text-right">Total comm.</TableHead>
                <TableHead className="text-muted-foreground text-right">Your comm.</TableHead>
                <TableHead className="text-muted-foreground">Status</TableHead>
                <TableHead className="text-muted-foreground">Method</TableHead>
                <TableHead className="text-muted-foreground">Reference</TableHead>
                <TableHead className="text-muted-foreground pr-6">Paid on</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {commissions.length === 0 ? (
                <TableRow className="border-border">
                  <TableCell colSpan={9} className="text-center py-12 text-muted-foreground">No commissions yet.</TableCell>
                </TableRow>
              ) : (
                commissions.map((c) => (
                  <TableRow key={c.payout_id} className="border-border hover:bg-muted/40">
                    <TableCell className="pl-6 font-medium text-foreground">
                      <Link href={`/dashboard/transactions/${c.transaction_id}`} className="hover:underline">{c.listing_title}</Link>
                    </TableCell>
                    <TableCell className="text-xs font-mono text-muted-foreground">{c.invoice_number ?? '—'}</TableCell>
                    <TableCell className="text-right text-sm">{formatETB(c.closing_price)}</TableCell>
                    <TableCell className="text-right text-sm text-muted-foreground">{c.total_commission ? formatETB(c.total_commission) : '—'}</TableCell>
                    <TableCell className="text-right text-sm font-medium text-emerald-400">{formatETB(c.my_amount)}</TableCell>
                    <TableCell>{statusBadge(c.status)}</TableCell>
                    <TableCell className="text-sm capitalize text-muted-foreground">{c.payment_channel ? humanize(c.payment_channel) : '—'}</TableCell>
                    <TableCell className="text-xs font-mono text-muted-foreground">{c.payment_reference ?? '—'}</TableCell>
                    <TableCell className="pr-6 text-sm text-muted-foreground">{c.payment_date ? new Date(c.payment_date).toLocaleDateString() : '—'}</TableCell>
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
