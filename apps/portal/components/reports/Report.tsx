'use client';

import React, { useState, useTransition } from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Filter, X, Loader2 } from 'lucide-react';
import { ReportTable, type ReportColumn } from './ReportTable';

const ALL = '__all__';

export interface FilterDef {
  key: string;
  label: string;
  type: 'select' | 'text' | 'date';
  options?: { value: string; label: string }[];
}

export interface ReportPage<T> {
  data: T[] | null;
  nextCursor: string | null;
  error: { message: string } | null;
}

// The specific server actions have precise param types; the generic runner passes
// a flat filter map, so the action is typed loosely here and wrapped per page.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type ReportAction<T> = (filters: any) => Promise<ReportPage<T>>;

export function Report<T extends object>({
  title,
  description,
  columns,
  filters,
  action,
  initialRows,
  initialNextCursor,
  filename,
}: {
  title: string;
  description?: string;
  columns: ReportColumn<T>[];
  filters: FilterDef[];
  action: ReportAction<T>;
  initialRows: T[];
  initialNextCursor: string | null;
  filename: string;
}) {
  const [rows, setRows] = useState<T[]>(initialRows);
  const [cursor, setCursor] = useState<string | null>(initialNextCursor);
  const [values, setValues] = useState<Record<string, string>>(
    Object.fromEntries(filters.map((f) => [f.key, f.type === 'select' ? ALL : ''])),
  );
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const apiFilters = (cursor?: string) => {
    const out: Record<string, string | undefined> = { cursor };
    for (const f of filters) {
      const v = values[f.key];
      out[f.key] = v && v !== ALL && v !== '' ? v : undefined;
    }
    return out;
  };

  const run = (append: boolean, c?: string) =>
    startTransition(async () => {
      const res = await action(apiFilters(c));
      if (res.error) { setError(res.error.message); return; }
      setError(null);
      setRows((prev) => (append ? [...prev, ...(res.data ?? [])] : res.data ?? []));
      setCursor(res.nextCursor);
    });

  const reset = () => {
    setValues(Object.fromEntries(filters.map((f) => [f.key, f.type === 'select' ? ALL : ''])));
    setError(null);
    startTransition(async () => {
      const res = await action({ cursor: undefined });
      if (res.error) { setError(res.error.message); return; }
      setRows(res.data ?? []);
      setCursor(res.nextCursor);
    });
  };

  const setField = (k: string, v: string) => setValues((s) => ({ ...s, [k]: v }));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">{title}</h1>
        {description && <p className="text-sm text-muted-foreground mt-1">{description}</p>}
      </div>

      {filters.length > 0 && (
        <Card className="bg-card border-border shadow-none">
          <CardContent className="p-4">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {filters.map((f) => (
                <div key={f.key} className="space-y-1">
                  <label className="text-xs font-medium text-muted-foreground">{f.label}</label>
                  {f.type === 'select' ? (
                    <Select value={values[f.key]} onValueChange={(v) => setField(f.key, v ?? ALL)}>
                      <SelectTrigger className="bg-background border-border"><SelectValue /></SelectTrigger>
                      <SelectContent>
                        <SelectItem value={ALL}>All</SelectItem>
                        {f.options?.map((o) => <SelectItem key={o.value} value={o.value}>{o.label}</SelectItem>)}
                      </SelectContent>
                    </Select>
                  ) : (
                    <Input
                      type={f.type === 'date' ? 'date' : 'text'}
                      value={values[f.key]}
                      onChange={(e) => setField(f.key, e.target.value)}
                      className="bg-background border-border"
                    />
                  )}
                </div>
              ))}
              <div className="flex items-end gap-2">
                <Button onClick={() => run(false)} disabled={pending} className="bg-indigo-600 hover:bg-indigo-700 text-white flex-1">
                  {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <><Filter className="h-4 w-4 mr-1" /> Apply</>}
                </Button>
                <Button variant="ghost" onClick={reset} disabled={pending} className="text-muted-foreground"><X className="h-4 w-4" /></Button>
              </div>
            </div>
            {error && <p className="mt-2 text-sm text-red-400">{error}</p>}
          </CardContent>
        </Card>
      )}

      <ReportTable
        columns={columns}
        rows={rows}
        hasMore={!!cursor}
        loading={pending}
        onLoadMore={() => cursor && run(true, cursor)}
        filename={filename}
      />
    </div>
  );
}
