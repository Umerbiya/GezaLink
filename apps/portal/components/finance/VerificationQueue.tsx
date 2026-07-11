'use client';

import React, { useState, useTransition, useEffect } from 'react';
import Link from 'next/link';
import { createBrowserClient } from '@supabase/ssr';
import { getPendingVerifications, type VerificationRow } from '@Gezalink/api';
import { formatETB } from '@Gezalink/core-sdk';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ShieldCheck, Loader2 } from 'lucide-react';

function aging(hours: number) {
  const cls = hours < 24 ? 'text-emerald-500' : hours < 72 ? 'text-amber-500' : 'text-red-400';
  const label = hours < 24 ? `${hours}h` : `${Math.floor(hours / 24)}d`;
  return <span className={cls}>{label}</span>;
}

export function VerificationQueue({ initialRows, initialNextCursor }: { initialRows: VerificationRow[]; initialNextCursor: string | null }) {
  const [rows, setRows] = useState(initialRows);
  const [cursor, setCursor] = useState(initialNextCursor);
  const [pending, startTransition] = useTransition();

  const loadMore = () => {
    if (!cursor) return;
    startTransition(async () => {
      const res = await getPendingVerifications({ cursor });
      if (res.error) return;
      setRows((prev) => [...prev, ...(res.data ?? [])]);
      setCursor(res.nextCursor);
    });
  };

  // §6.2 / P14 — live queue: refresh the first page whenever a deal's
  // verification state changes (closed, verified, or rejected elsewhere).
  useEffect(() => {
    const supabase = createBrowserClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    );
    const channel = supabase
      .channel('finance_verifications')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'listing_transactions' }, async () => {
        const res = await getPendingVerifications();
        if (!res.error) {
          setRows(res.data ?? []);
          setCursor(res.nextCursor);
        }
      })
      .subscribe();
    return () => {
      supabase.removeChannel(channel);
    };
  }, []);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
          <ShieldCheck className="h-6 w-6 text-indigo-500" /> Pending Financial Verification
        </h1>
        <p className="text-sm text-muted-foreground mt-1">Deals awaiting payment verification (Stage 10).</p>
      </div>

      <Card className="bg-card border-border shadow-none">
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader className="border-border">
              <TableRow className="border-border hover:bg-transparent">
                <TableHead className="text-muted-foreground pl-6">Listing</TableHead>
                <TableHead className="text-muted-foreground">Closer</TableHead>
                <TableHead className="text-muted-foreground">Closing price</TableHead>
                <TableHead className="text-muted-foreground">Method / Ref</TableHead>
                <TableHead className="text-muted-foreground">Aging</TableHead>
                <TableHead className="text-muted-foreground text-right pr-6">Review</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 ? (
                <TableRow className="border-border">
                  <TableCell colSpan={6} className="text-center py-12 text-muted-foreground">Nothing awaiting verification.</TableCell>
                </TableRow>
              ) : (
                rows.map((r) => (
                  <TableRow key={r.id} className="border-border hover:bg-muted/40">
                    <TableCell className="pl-6 font-medium text-foreground">{r.listing}</TableCell>
                    <TableCell className="text-sm text-muted-foreground">{r.closer}</TableCell>
                    <TableCell className="text-sm">{formatETB(r.closing_price)}</TableCell>
                    <TableCell className="text-sm text-muted-foreground">
                      <span className="capitalize">{r.payment_channel?.replace(/_/g, ' ') ?? '—'}</span>
                      {r.payment_reference ? <span className="ml-1 font-mono text-xs">· {r.payment_reference}</span> : null}
                    </TableCell>
                    <TableCell className="text-sm">{aging(r.aging_hours)}</TableCell>
                    <TableCell className="text-right pr-6">
                      <Link href={`/dashboard/finance/verifications/${r.id}`} className="text-sm text-indigo-400 hover:underline">Review</Link>
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {cursor && (
        <div className="flex justify-center">
          <Button variant="outline" onClick={loadMore} disabled={pending}>
            {pending ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null} Load more
          </Button>
        </div>
      )}
    </div>
  );
}
