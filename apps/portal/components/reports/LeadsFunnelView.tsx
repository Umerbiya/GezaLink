'use client';

import React, { useState, useTransition } from 'react';
import { getLeadsFunnelReport, type FunnelStep } from '@Gezalink/api';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Filter, Loader2 } from 'lucide-react';

const ALL = '__all__';

export function LeadsFunnelView({
  initialData,
  cities = [],
  isSuperAdmin = false,
}: {
  initialData: FunnelStep[];
  cities?: { id: string; name: string }[];
  isSuperAdmin?: boolean;
}) {
  const [steps, setSteps] = useState<FunnelStep[]>(initialData);
  const [city, setCity] = useState(ALL);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const apply = () => {
    setError(null);
    startTransition(async () => {
      const res = await getLeadsFunnelReport({
        city_id: city === ALL ? undefined : city,
        date_from: from || undefined,
        date_to: to || undefined,
      });
      if (res.error) { setError(res.error.message); return; }
      setSteps(res.data ?? []);
    });
  };

  const max = Math.max(1, steps[0]?.count ?? 1);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Leads funnel</h1>
        <p className="text-sm text-muted-foreground mt-1">Conversion from contact attempt through to a verified deal.</p>
      </div>

      <Card className="bg-card border-border shadow-none">
        <CardContent className="p-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {isSuperAdmin && (
              <div className="space-y-1">
                <label className="text-xs font-medium text-muted-foreground">City</label>
                <Select value={city} onValueChange={(v) => setCity(v ?? ALL)}>
                  <SelectTrigger className="bg-background border-border"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>All cities</SelectItem>
                    {cities.map((c) => <SelectItem key={c.id} value={c.id}>{c.name}</SelectItem>)}
                  </SelectContent>
                </Select>
              </div>
            )}
            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">From</label>
              <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="bg-background border-border" />
            </div>
            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">To</label>
              <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="bg-background border-border" />
            </div>
            <div className="flex items-end">
              <Button onClick={apply} disabled={pending} className="bg-indigo-600 hover:bg-indigo-700 text-white w-full">
                {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <><Filter className="h-4 w-4 mr-1" /> Apply</>}
              </Button>
            </div>
          </div>
          {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
        </CardContent>
      </Card>

      <Card className="bg-card border-border shadow-none">
        <CardContent className="p-6 space-y-4">
          {steps.map((s, i) => (
            <div key={s.label} className="space-y-1">
              <div className="flex items-center justify-between text-sm">
                <span className="font-medium text-foreground">{s.label}</span>
                <span className="text-muted-foreground">
                  {s.count.toLocaleString()}
                  {s.conversionFromPrev !== null && (
                    <span className={`ml-2 ${s.conversionFromPrev >= 50 ? 'text-emerald-500' : s.conversionFromPrev >= 20 ? 'text-amber-500' : 'text-red-400'}`}>
                      {s.conversionFromPrev}%
                    </span>
                  )}
                </span>
              </div>
              <div className="h-6 overflow-hidden rounded bg-muted">
                <div
                  className="h-full rounded bg-indigo-500 transition-all"
                  style={{ width: `${Math.max(2, (s.count / max) * 100)}%`, opacity: 1 - i * 0.09 }}
                />
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}
