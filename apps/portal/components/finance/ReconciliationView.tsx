'use client';

import React, { useRef, useState, useTransition } from 'react';
import { reconcileBankStatement, type BankEntry, type ReconciliationResult } from '@Gezalink/api';
import { formatETB } from '@Gezalink/core-sdk';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Upload, ScanLine, Loader2 } from 'lucide-react';

/** Split a single CSV line, honouring simple double-quoted fields. */
function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = '';
  let inQ = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') {
      if (inQ && line[i + 1] === '"') { cur += '"'; i++; }
      else inQ = !inQ;
    } else if (c === ',' && !inQ) { out.push(cur); cur = ''; }
    else cur += c;
  }
  out.push(cur);
  return out.map((s) => s.trim());
}

/** Parse a bank CSV into {reference, amount, date} rows using header detection. */
function parseCsv(text: string): { entries: BankEntry[]; error?: string } {
  const lines = text.split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 2) return { entries: [], error: 'Provide a header row plus at least one data row.' };
  const header = splitCsvLine(lines[0]).map((h) => h.toLowerCase());
  const idxOf = (...keys: string[]) => header.findIndex((h) => keys.some((k) => h.includes(k)));
  const refI = idxOf('reference', 'ref', 'transaction id', 'txn');
  const amtI = idxOf('amount', 'credit', 'value');
  const dateI = idxOf('date');
  if (refI < 0 || amtI < 0) return { entries: [], error: 'CSV needs a reference column and an amount column.' };

  const entries: BankEntry[] = [];
  for (const line of lines.slice(1)) {
    const cols = splitCsvLine(line);
    const reference = cols[refI];
    const amount = cols[amtI];
    if (reference && amount) entries.push({ reference, amount, date: dateI >= 0 ? cols[dateI] : undefined });
  }
  return { entries };
}

export function ReconciliationView() {
  const [text, setText] = useState('');
  const [result, setResult] = useState<ReconciliationResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const fileRef = useRef<HTMLInputElement>(null);

  const onFile = (file: File) => {
    const reader = new FileReader();
    reader.onload = () => setText(String(reader.result ?? ''));
    reader.readAsText(file);
  };

  const run = () => {
    setError(null);
    const { entries, error: parseErr } = parseCsv(text);
    if (parseErr) { setError(parseErr); return; }
    if (entries.length === 0) { setError('No valid rows found.'); return; }
    startTransition(async () => {
      const res = await reconcileBankStatement(entries);
      if (res.error) { setError(res.error.message); return; }
      setResult(res.data);
    });
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2"><ScanLine className="h-6 w-6 text-indigo-500" /> Bank Reconciliation</h1>
        <p className="text-sm text-muted-foreground mt-1">Import a bank statement (CSV) and reconcile it against recorded commission payments.</p>
      </div>

      <Card className="bg-card border-border shadow-none">
        <CardContent className="p-4 space-y-3">
          <div className="flex items-center gap-2">
            <input ref={fileRef} type="file" accept=".csv,text/csv" className="hidden" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
            <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()}><Upload className="h-4 w-4 mr-2" /> Upload CSV</Button>
            <span className="text-xs text-muted-foreground">or paste below. Needs a <code>reference</code> and <code>amount</code> column.</span>
          </div>
          <Textarea value={text} onChange={(e) => setText(e.target.value)} rows={5} placeholder={'reference,amount,date\nTXN123,15000.00,2026-07-01'} className="bg-background border-border font-mono text-xs" />
          {error && <p className="text-sm text-red-400">{error}</p>}
          <Button onClick={run} disabled={pending || !text.trim()} className="bg-indigo-600 hover:bg-indigo-700 text-white">
            {pending ? <Loader2 className="h-4 w-4 animate-spin mr-2" /> : null} Reconcile
          </Button>
        </CardContent>
      </Card>

      {result && (
        <>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { label: 'Bank rows', value: String(result.summary.bank_count) },
              { label: 'Matched', value: String(result.summary.matched_count) },
              { label: 'Bank total', value: formatETB(result.summary.bank_total) },
              { label: 'Matched total', value: formatETB(result.summary.matched_total) },
            ].map((c) => (
              <Card key={c.label} className="bg-card border-border shadow-none">
                <CardHeader className="pb-2"><CardTitle className="text-sm font-medium text-muted-foreground">{c.label}</CardTitle></CardHeader>
                <CardContent><div className="text-xl font-bold text-foreground">{c.value}</div></CardContent>
              </Card>
            ))}
          </div>

          <Section title={`Amount mismatches (${result.amountMismatches.length})`} tone="amber">
            <SimpleTable head={['Reference', 'Recipient', 'Bank', 'System']} rows={result.amountMismatches.map((m) => [m.reference, m.recipient, formatETB(m.bank_amount), formatETB(m.system_amount)])} empty="None." />
          </Section>
          <Section title={`In bank, not in system (${result.unmatchedBank.length})`} tone="red">
            <SimpleTable head={['Reference', 'Amount']} rows={result.unmatchedBank.map((m) => [m.reference, formatETB(m.amount)])} empty="None." />
          </Section>
          <Section title={`In system, not in bank (${result.unmatchedSystem.length})`} tone="red">
            <SimpleTable head={['Reference', 'Recipient', 'Amount', 'Status']} rows={result.unmatchedSystem.map((m) => [m.reference, m.recipient, formatETB(m.amount), m.status])} empty="None." />
          </Section>
        </>
      )}
    </div>
  );
}

function Section({ title, children }: { title: string; tone?: string; children: React.ReactNode }) {
  return (
    <Card className="bg-card border-border shadow-none">
      <CardHeader className="pb-3"><CardTitle className="text-sm font-medium text-muted-foreground">{title}</CardTitle></CardHeader>
      <CardContent className="p-0 overflow-x-auto">{children}</CardContent>
    </Card>
  );
}

function SimpleTable({ head, rows, empty }: { head: string[]; rows: (string | number)[][]; empty: string }) {
  return (
    <Table>
      <TableHeader className="border-border">
        <TableRow className="border-border hover:bg-transparent">
          {head.map((h) => <TableHead key={h} className="text-muted-foreground pl-6 first:pl-6">{h}</TableHead>)}
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.length === 0 ? (
          <TableRow className="border-border"><TableCell colSpan={head.length} className="text-center py-8 text-muted-foreground">{empty}</TableCell></TableRow>
        ) : rows.map((r, i) => (
          <TableRow key={i} className="border-border hover:bg-muted/40">
            {r.map((c, j) => <TableCell key={j} className="pl-6 text-sm text-muted-foreground">{c}</TableCell>)}
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
