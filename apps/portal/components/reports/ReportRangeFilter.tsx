'use client';

import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Filter, Loader2 } from 'lucide-react';

/**
 * City (super_admin only) + date range + Apply, shared by the two workflow reports.
 * Plain `<select>` and controlled inputs: the parent owns the values and runs the
 * report on Apply, so the report never refetches on every keystroke.
 */
export function ReportRangeFilter({
  cities,
  showCity,
  city,
  from,
  to,
  onCity,
  onFrom,
  onTo,
  onApply,
  pending,
  error,
}: {
  cities: { id: string; name: string }[];
  showCity: boolean;
  city: string;
  from: string;
  to: string;
  onCity: (v: string) => void;
  onFrom: (v: string) => void;
  onTo: (v: string) => void;
  onApply: () => void;
  pending: boolean;
  error: string | null;
}) {
  return (
    <Card className="bg-card border-border shadow-none">
      <CardContent className="p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {showCity && (
            <div className="space-y-1">
              <label className="text-xs font-medium text-muted-foreground">City</label>
              <select value={city} onChange={(e) => onCity(e.target.value)}
                className="h-9 w-full rounded-md border border-border bg-background px-2 text-sm text-foreground">
                <option value="">All cities</option>
                {cities.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
              </select>
            </div>
          )}
          <div className="space-y-1">
            <label className="text-xs font-medium text-muted-foreground">From</label>
            <Input type="date" value={from} onChange={(e) => onFrom(e.target.value)} className="bg-background border-border" />
          </div>
          <div className="space-y-1">
            <label className="text-xs font-medium text-muted-foreground">To</label>
            <Input type="date" value={to} onChange={(e) => onTo(e.target.value)} className="bg-background border-border" />
          </div>
          <div className="flex items-end">
            <Button onClick={onApply} disabled={pending} className="w-full bg-indigo-600 text-white hover:bg-indigo-700">
              {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <><Filter className="mr-1 h-4 w-4" /> Apply</>}
            </Button>
          </div>
        </div>
        {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
      </CardContent>
    </Card>
  );
}
