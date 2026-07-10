'use client';

import React, { useState, useEffect, useTransition } from 'react';
import Link from 'next/link';
import { getPendingContactAttempts, matchContactAttemptByPhone, type ContactAttemptRow } from '@Gezalink/api';
import { formatETB } from '@Gezalink/core-sdk';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { PhoneCall, Search, Clock, MapPin, Loader2, ChevronRight } from 'lucide-react';

function countdown(expiresAt: Date): { label: string; urgent: boolean; expired: boolean } {
  const ms = new Date(expiresAt).getTime() - Date.now();
  if (ms <= 0) return { label: 'expired', urgent: true, expired: true };
  const mins = Math.floor(ms / 60000);
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return { label: h > 0 ? `${h}h ${m}m` : `${m}m`, urgent: mins < 30, expired: false };
}

export function ContactAttemptQueue({
  initialRows,
  initialNextCursor,
}: {
  initialRows: ContactAttemptRow[];
  initialNextCursor: string | null;
}) {
  const [rows, setRows] = useState<ContactAttemptRow[]>(initialRows);
  const [cursor, setCursor] = useState<string | null>(initialNextCursor);
  const [sort, setSort] = useState<'newest' | 'expiring'>('newest');
  const [phone, setPhone] = useState('');
  const [matchedId, setMatchedId] = useState<string | null>(null);
  const [matchMsg, setMatchMsg] = useState<string | null>(null);
  const [, forceTick] = useState(0);
  const [pending, startTransition] = useTransition();

  // Refresh countdown labels every 30s.
  useEffect(() => {
    const id = setInterval(() => forceTick((t) => t + 1), 30_000);
    return () => clearInterval(id);
  }, []);

  const load = (nextSort: 'newest' | 'expiring', append = false, c?: string) =>
    startTransition(async () => {
      const res = await getPendingContactAttempts({ sort: nextSort, cursor: c });
      if (res.error) return;
      setRows((prev) => (append ? [...prev, ...(res.data ?? [])] : res.data ?? []));
      setCursor(res.nextCursor);
    });

  const changeSort = (s: 'newest' | 'expiring') => { setSort(s); load(s); };

  const doMatch = () => {
    setMatchMsg(null);
    startTransition(async () => {
      const res = await matchContactAttemptByPhone(phone);
      if (res.error) { setMatchMsg(res.error.message); return; }
      if (res.data) { setMatchedId(res.data.id); setMatchMsg('Match found and highlighted below.'); }
      else { setMatchedId(null); setMatchMsg('No pending request matches that number.'); }
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
            <PhoneCall className="h-6 w-6 text-indigo-500" /> Pending Requests
          </h1>
          <p className="text-sm text-muted-foreground mt-1">Live &ldquo;Call GezaLink&rdquo; requests awaiting conversion.</p>
        </div>
        <div className="flex items-center gap-1 rounded-lg border border-border p-1">
          <button onClick={() => changeSort('newest')} className={`rounded px-3 py-1 text-xs ${sort === 'newest' ? 'bg-muted text-foreground' : 'text-muted-foreground'}`}>Newest</button>
          <button onClick={() => changeSort('expiring')} className={`rounded px-3 py-1 text-xs ${sort === 'expiring' ? 'bg-muted text-foreground' : 'text-muted-foreground'}`}>About to expire</button>
        </div>
      </div>

      {/* Match by phone */}
      <Card className="bg-card border-border shadow-none">
        <CardContent className="p-4 flex flex-col sm:flex-row gap-3 sm:items-end">
          <div className="flex-1 space-y-1">
            <label className="text-xs font-medium text-muted-foreground">Match by phone (while on a call)</label>
            <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="09XXXXXXXX or +251…" className="bg-background border-border" />
          </div>
          <Button onClick={doMatch} disabled={pending || !phone.trim()} variant="outline">
            <Search className="h-4 w-4 mr-2" /> Find
          </Button>
          {matchMsg && <span className="text-xs text-muted-foreground self-center">{matchMsg}</span>}
        </CardContent>
      </Card>

      <div className="space-y-3">
        {rows.length === 0 ? (
          <Card className="bg-card border-border shadow-none"><CardContent className="py-12 text-center text-muted-foreground">The queue is empty.</CardContent></Card>
        ) : (
          rows.map((r) => {
            const cd = countdown(r.expires_at);
            return (
              <Link key={r.id} href={`/dashboard/call-center/${r.id}`}>
                <Card className={`bg-card shadow-none transition-colors hover:border-indigo-500/40 ${matchedId === r.id ? 'border-indigo-500 ring-1 ring-indigo-500/40' : 'border-border'}`}>
                  <CardContent className="p-4 flex items-center gap-4">
                    {r.listing.thumbnail ? (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={r.listing.thumbnail} alt="" className="h-14 w-14 rounded-lg object-cover shrink-0" />
                    ) : (
                      <div className="h-14 w-14 rounded-lg bg-muted shrink-0" />
                    )}
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate font-medium text-foreground">{r.listing.title}</span>
                        {r.is_high_value && <Badge variant="secondary" className="text-amber-500 shrink-0">High-value</Badge>}
                      </div>
                      <div className="mt-0.5 flex items-center gap-3 text-xs text-muted-foreground">
                        <span className="flex items-center gap-1"><MapPin className="h-3 w-3" />{r.listing.city} · {r.listing.sub_city}</span>
                        <span>{formatETB(r.listing.price)}</span>
                        <span className="font-mono">#{r.tenant_tag}</span>
                      </div>
                    </div>
                    <div className={`flex items-center gap-1 text-sm shrink-0 ${cd.urgent ? 'text-red-400' : 'text-muted-foreground'}`}>
                      <Clock className="h-4 w-4" /> {cd.label}
                    </div>
                    <ChevronRight className="h-4 w-4 text-muted-foreground shrink-0" />
                  </CardContent>
                </Card>
              </Link>
            );
          })
        )}
      </div>

      {cursor && (
        <div className="flex justify-center">
          <Button variant="outline" onClick={() => load(sort, true, cursor)} disabled={pending}>
            {pending ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null} Load more
          </Button>
        </div>
      )}
    </div>
  );
}
