'use client';

import React, { useState, useTransition } from 'react';
import Link from 'next/link';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { resolveReservationConflict, type ReservationConflictRow } from '@Gezalink/api';
import { AlertTriangle } from 'lucide-react';

const STATUS_COLORS: Record<string, string> = {
  pending: 'border-amber-500/40 text-amber-500',
  resolved_first_wins: 'border-emerald-500/30 text-emerald-500',
  resolved_overridden: 'border-blue-500/30 text-blue-400',
};

function fmtDate(d: Date | string | null) {
  return d ? new Date(d).toLocaleString() : '—';
}

function ConflictRow({ c, onDone }: { c: ReservationConflictRow; onDone: () => void }) {
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | undefined>();
  const [pending, startTransition] = useTransition();

  const resolve = (resolution: 'first_wins' | 'overridden') => {
    if (!note.trim()) { setError('A resolution note is required.'); return; }
    setError(undefined);
    startTransition(async () => {
      const res = await resolveReservationConflict(c.id, resolution, note.trim());
      if (res.error) { setError(res.error as any); return; }
      onDone();
    });
  };

  const isPending = c.status === 'pending';

  return (
    <Card className="bg-card border-border shadow-none">
      <CardContent className="p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <Link href={`/admin/listings/${c.listing_id}`} className="text-sm font-medium text-foreground hover:underline truncate">
            {c.listing_title}
          </Link>
          <Badge variant="secondary" className={`shrink-0 ${STATUS_COLORS[c.status] ?? ''}`}>
            {c.status.replace(/_/g, ' ')}
          </Badge>
        </div>
        <div className="grid grid-cols-2 gap-3 text-sm">
          <div className="rounded-md border border-emerald-500/20 bg-emerald-500/5 p-2">
            <div className="text-xs text-muted-foreground">Reserve holder (first signed)</div>
            <div className="font-medium text-foreground">{c.winning.tenant_name ?? '—'}</div>
            <div className="text-xs text-muted-foreground">Signed {fmtDate(c.winning.signed_at)}</div>
          </div>
          <div className="rounded-md border border-amber-500/20 bg-amber-500/5 p-2">
            <div className="text-xs text-muted-foreground">Later signer (conflicting)</div>
            <div className="font-medium text-foreground">{c.losing.tenant_name ?? '—'}</div>
            <div className="text-xs text-muted-foreground">Signed {fmtDate(c.losing.signed_at)}</div>
          </div>
        </div>

        {isPending ? (
          <div className="space-y-2">
            <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="Resolution note (required)" className="bg-background border-border" />
            <div className="flex gap-2">
              <Button size="sm" disabled={pending} onClick={() => resolve('first_wins')} className="bg-emerald-600 hover:bg-emerald-700 text-white">
                Uphold first-wins
              </Button>
              <Button size="sm" variant="outline" disabled={pending} onClick={() => resolve('overridden')} className="border-blue-500/40 text-blue-400 hover:bg-blue-500/10">
                Override to later signer
              </Button>
            </div>
            {error ? <p className="text-xs text-destructive">{error}</p> : null}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            Resolved {fmtDate(c.resolved_at)}{c.resolution_note ? ` — ${c.resolution_note}` : ''}
          </p>
        )}
      </CardContent>
    </Card>
  );
}

export function ReservationConflictsPanel({ conflicts }: { conflicts: ReservationConflictRow[] }) {
  const [, startTransition] = useTransition();
  const refresh = () => startTransition(() => window.location.reload());

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
          <AlertTriangle className="h-6 w-6 text-amber-500" /> Reservation Conflicts
        </h1>
        <p className="text-sm text-muted-foreground mt-1">
          §6 tie-breaks: two tenants signed for the same single-unit listing. The earlier
          signer holds the reserve by default — uphold or override, with a note. Operational
          enforcement of who closes still runs through Agreement-Code ownership.
        </p>
      </div>
      {conflicts.length === 0 ? (
        <Card className="bg-card border-border shadow-none">
          <CardContent className="py-10 text-center text-muted-foreground">No pending reservation conflicts.</CardContent>
        </Card>
      ) : (
        conflicts.map((c) => <ConflictRow key={c.id} c={c} onDone={refresh} />)
      )}
    </div>
  );
}
