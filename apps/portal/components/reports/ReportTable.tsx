'use client';

import React from 'react';
import { Card, CardContent } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Download, Loader2 } from 'lucide-react';

export interface ReportColumn<T> {
  key: string;
  label: string;
  /** Cell renderer for the UI. Defaults to String(value). */
  render?: (row: T) => React.ReactNode;
  /** CSV cell value. Defaults to the raw value (Date → ISO, null → ''). */
  csv?: (row: T) => string;
  className?: string;
}

function defaultCell(row: object, key: string): string {
  const v = (row as Record<string, unknown>)[key];
  if (v === null || v === undefined) return '';
  if (v instanceof Date) return v.toISOString();
  return String(v);
}

export function ReportTable<T extends object>({
  columns,
  rows,
  hasMore,
  loading,
  onLoadMore,
  filename,
  empty = 'No records found.',
}: {
  columns: ReportColumn<T>[];
  rows: T[];
  hasMore: boolean;
  loading: boolean;
  onLoadMore: () => void;
  filename: string;
  empty?: string;
}) {
  const handleExport = () => {
    const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
    const header = columns.map((c) => esc(c.label)).join(',');
    const body = rows.map((r) => columns.map((c) => esc(c.csv ? c.csv(r) : defaultCell(r, c.key))).join(',')).join('\n');
    const csv = `${header}\n${body}`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `${filename}_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div className="space-y-4">
      <div className="flex justify-end">
        <Button variant="outline" size="sm" onClick={handleExport} disabled={rows.length === 0}>
          <Download className="h-4 w-4 mr-2" /> Export CSV
        </Button>
      </div>

      <Card className="bg-card border-border shadow-none">
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader className="border-border">
              <TableRow className="border-border hover:bg-transparent">
                {columns.map((c) => (
                  <TableHead key={c.key} className={`text-muted-foreground ${c.className ?? ''}`}>{c.label}</TableHead>
                ))}
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 ? (
                <TableRow className="border-border">
                  <TableCell colSpan={columns.length} className="text-center py-12 text-muted-foreground">{empty}</TableCell>
                </TableRow>
              ) : (
                rows.map((row, i) => (
                  <TableRow key={((row as { id?: string }).id) ?? i} className="border-border hover:bg-muted/40">
                    {columns.map((c) => (
                      <TableCell key={c.key} className={`text-sm ${c.className ?? ''}`}>
                        {c.render ? c.render(row) : defaultCell(row, c.key)}
                      </TableCell>
                    ))}
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      {hasMore && (
        <div className="flex justify-center">
          <Button variant="outline" onClick={onLoadMore} disabled={loading}>
            {loading ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null} Load more
          </Button>
        </div>
      )}
    </div>
  );
}
