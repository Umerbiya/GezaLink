'use client';

import React, { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { escalateCommission } from '@Gezalink/api';
import { formatETB } from '@Gezalink/core-sdk';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { AlertTriangle, Clock, ArrowUpCircle } from 'lucide-react';

interface Pending {
  id: string;
  transaction_id: string;
  amount: string;
  payout_type: string;
  status: string;
  age_days: number;
  bucket: '0-7' | '8-14' | '15-30' | '30+';
  escalated: boolean;
}

const BUCKETS: Pending['bucket'][] = ['0-7', '8-14', '15-30', '30+'];
const BUCKET_LABEL: Record<Pending['bucket'], string> = {
  '0-7': '0–7 days',
  '8-14': '8–14 days',
  '15-30': '15–30 days',
  '30+': '30+ days',
};
const BUCKET_CLASS: Record<Pending['bucket'], string> = {
  '0-7': 'text-emerald-400',
  '8-14': 'text-amber-400',
  '15-30': 'text-orange-400',
  '30+': 'text-red-400',
};

export function CommissionAging({ pending }: { pending: Pending[] }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [busyId, setBusyId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  if (pending.length === 0) {
    return (
      <Card className="bg-card border-border shadow-none">
        <CardHeader className="border-b border-border pb-4">
          <CardTitle className="text-lg font-medium text-foreground">Pending Commissions</CardTitle>
        </CardHeader>
        <CardContent className="pt-6">
          <p className="text-sm text-muted-foreground">No unpaid commissions — you&apos;re all settled up.</p>
        </CardContent>
      </Card>
    );
  }

  // Bucket totals (sum via string→number only for the summary chips; per-row uses formatETB on the string).
  const totalsByBucket = BUCKETS.map((b) => {
    const rows = pending.filter((p) => p.bucket === b);
    const total = rows.reduce((acc, r) => acc + Number(r.amount), 0);
    return { bucket: b, count: rows.length, total };
  });

  const escalate = (id: string) => {
    setError(null);
    setBusyId(id);
    startTransition(async () => {
      const res: any = await escalateCommission(id);
      setBusyId(null);
      if (res?.error) {
        setError(typeof res.error === 'string' ? res.error : res.error.message ?? 'Escalation failed');
        return;
      }
      router.refresh();
    });
  };

  return (
    <Card className="bg-card border-border shadow-none">
      <CardHeader className="border-b border-border pb-4">
        <div className="flex items-center gap-2">
          <Clock className="h-4 w-4 text-muted-foreground" />
          <CardTitle className="text-lg font-medium text-foreground">Pending Commissions — Aging</CardTitle>
        </div>
      </CardHeader>
      <CardContent className="pt-6 space-y-6">
        {/* Bucket summary */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {totalsByBucket.map((t) => (
            <div key={t.bucket} className="rounded border border-border bg-background p-3">
              <p className={`text-xs font-medium ${BUCKET_CLASS[t.bucket]}`}>{BUCKET_LABEL[t.bucket]}</p>
              <p className="text-sm font-semibold text-foreground mt-1">{formatETB(t.total.toFixed(2))}</p>
              <p className="text-[11px] text-muted-foreground">{t.count} commission{t.count === 1 ? '' : 's'}</p>
            </div>
          ))}
        </div>

        {error && <p className="text-sm text-red-400 bg-red-500/10 border border-red-500/20 rounded p-2">{error}</p>}

        {/* Rows */}
        <ul className="divide-y divide-border">
          {pending.map((p) => (
            <li key={p.id} className="flex items-center justify-between gap-3 py-3">
              <div className="min-w-0">
                <p className="text-sm text-foreground">
                  {formatETB(p.amount)}
                  <span className="text-muted-foreground"> · {p.payout_type.replace(/_/g, ' ')}</span>
                </p>
                <p className="text-xs text-muted-foreground flex items-center gap-2 mt-0.5">
                  <span className={BUCKET_CLASS[p.bucket]}>{p.age_days}d old</span>
                  <Link href={`/dashboard/transactions/${p.transaction_id}`} className="text-indigo-400 hover:underline">
                    view deal
                  </Link>
                </p>
              </div>
              {p.escalated ? (
                <Badge variant="outline" className="bg-amber-500/10 text-amber-400 border-amber-500/20 text-xs gap-1 shrink-0">
                  <AlertTriangle className="h-3 w-3" /> Escalated
                </Badge>
              ) : (
                <Button
                  onClick={() => escalate(p.id)}
                  disabled={isPending && busyId === p.id}
                  variant="outline"
                  size="sm"
                  className="border-orange-500/50 text-orange-500 hover:bg-orange-500/10 shrink-0"
                >
                  <ArrowUpCircle className="h-4 w-4 mr-1" /> Escalate
                </Button>
              )}
            </li>
          ))}
        </ul>
      </CardContent>
    </Card>
  );
}
