'use client';

import React, { useState, useTransition } from 'react';
import { getCallCenterReport, type CallCenterReport } from '@Gezalink/api';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Filter, Loader2, Download } from 'lucide-react';

const ALL = '__all__';
const fmtMinutes = (m: number | null) => (m === null ? '—' : m >= 60 ? `${Math.round((m / 60) * 10) / 10}h` : `${m}m`);

export function CallCenterView({
  initialData,
  cities = [],
  isSuperAdmin = false,
}: {
  initialData: CallCenterReport;
  cities?: { id: string; name: string }[];
  isSuperAdmin?: boolean;
}) {
  const [report, setReport] = useState<CallCenterReport>(initialData);
  const [city, setCity] = useState(ALL);
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const apply = () => {
    setError(null);
    startTransition(async () => {
      const res = await getCallCenterReport({
        city_id: city === ALL ? undefined : city,
        date_from: from || undefined,
        date_to: to || undefined,
      });
      if (res.error) { setError(res.error.message); return; }
      if (res.data) setReport(res.data);
    });
  };

  const exportCsv = () => {
    const esc = (s: string) => `"${s.replace(/"/g, '""')}"`;
    const header = ['Agent', 'Converted', 'Avg minutes'].map(esc).join(',');
    const body = report.perAgent.map((a) => [esc(a.agentName), String(a.converted), String(a.avgMinutes ?? '')].join(',')).join('\n');
    const blob = new Blob([`${header}\n${body}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `Gezalink_call_center_${new Date().toISOString().split('T')[0]}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const { totals, findMe, callbacks, leads, closureReasons, advisorHandoffs, slaSnapshot, selfScoped } = report;
  const convRate = totals.received > 0 ? Math.round((totals.converted / totals.received) * 1000) / 10 : 0;
  const findMeMatchRate = findMe.received > 0 ? Math.round((findMe.matched / findMe.received) * 1000) / 10 : 0;
  const qualificationRate = leads.total > 0 ? Math.round((leads.qualified / leads.total) * 1000) / 10 : 0;
  const unreachableRate = totals.received > 0 ? Math.round((totals.unreachable / totals.received) * 1000) / 10 : 0;
  const cbResolved = callbacks.completed + callbacks.missed + callbacks.cancelled;
  const callbackCompletionRate = cbResolved > 0 ? Math.round((callbacks.completed / cbResolved) * 1000) / 10 : 0;

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Call center performance</h1>
        <p className="text-sm text-muted-foreground mt-1">
          {selfScoped
            ? 'Your own numbers — team comparisons are visible to City Admin and above.'
            : 'Every intake channel, qualification and SLA performance, with per-agent throughput.'}
        </p>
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

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        {[
          { label: 'Received', value: totals.received.toLocaleString() },
          { label: 'Converted', value: `${totals.converted.toLocaleString()} (${convRate}%)` },
          { label: 'Expired', value: totals.expired.toLocaleString() },
          { label: 'Unreachable', value: totals.unreachable.toLocaleString() },
          { label: 'Avg time-to-convert', value: fmtMinutes(report.avgTimeToConvertMinutes) },
        ].map((c) => (
          <Card key={c.label} className="bg-card border-border shadow-none">
            <CardHeader className="pb-2"><CardTitle className="text-sm font-medium text-muted-foreground">{c.label}</CardTitle></CardHeader>
            <CardContent><div className="text-2xl font-bold text-foreground">{c.value}</div></CardContent>
          </Card>
        ))}
      </div>

      {/* Phase 7 — every intake channel, not just ContactAttempt (§5 Phase 7 item 1). */}
      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-4">
        {[
          { label: 'Find-Me match rate', value: `${findMe.matched.toLocaleString()}/${findMe.received.toLocaleString()} (${findMeMatchRate}%)` },
          { label: 'Qualification rate', value: `${leads.qualified.toLocaleString()}/${leads.total.toLocaleString()} (${qualificationRate}%)` },
          { label: 'Unreachable rate', value: `${unreachableRate}%` },
          { label: 'Callback completion', value: `${callbacks.completed.toLocaleString()}/${cbResolved.toLocaleString()} (${callbackCompletionRate}%)` },
        ].map((c) => (
          <Card key={c.label} className="bg-card border-border shadow-none">
            <CardHeader className="pb-2"><CardTitle className="text-sm font-medium text-muted-foreground">{c.label}</CardTitle></CardHeader>
            <CardContent><div className="text-xl font-bold text-foreground">{c.value}</div></CardContent>
          </Card>
        ))}
      </div>

      {/* Phase 7 — one vocabulary (call-center-sla.ts) across every queue's
          current backlog, not a range figure. */}
      <Card className="bg-card border-border shadow-none">
        <CardHeader className="pb-2"><CardTitle className="text-base">SLA performance (current backlog)</CardTitle></CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader className="border-border">
              <TableRow className="border-border hover:bg-transparent">
                <TableHead className="text-muted-foreground pl-6">Queue</TableHead>
                <TableHead className="text-muted-foreground">Normal</TableHead>
                <TableHead className="text-muted-foreground">Warning</TableHead>
                <TableHead className="text-muted-foreground">Breached</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {slaSnapshot.map((s) => (
                <TableRow key={s.kind} className="border-border hover:bg-muted/40">
                  <TableCell className="pl-6 font-medium text-foreground">{SLA_KIND_LABEL[s.kind]}</TableCell>
                  <TableCell className="text-sm">{s.normal}</TableCell>
                  <TableCell className="text-sm">{s.warning}</TableCell>
                  <TableCell className={`text-sm ${s.breached > 0 ? 'text-red-500 font-medium' : ''}`}>{s.breached}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </CardContent>
      </Card>

      <div className="grid gap-4 lg:grid-cols-2">
        {/* Phase 7 — the "why did we lose them" mix LeadClosureReason was
            written for and no report read until now (§5 Phase 7 item 2). */}
        <Card className="bg-card border-border shadow-none">
          <CardHeader className="pb-2"><CardTitle className="text-base">Closure reasons</CardTitle></CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            <Table>
              <TableBody>
                {closureReasons.length === 0 ? (
                  <TableRow className="border-border">
                    <TableCell className="text-center py-8 text-muted-foreground">No closed leads in range.</TableCell>
                  </TableRow>
                ) : (
                  closureReasons.map((r) => (
                    <TableRow key={r.reason} className="border-border hover:bg-muted/40">
                      <TableCell className="pl-6 font-medium text-foreground">{r.reason.replace(/_/g, ' ')}</TableCell>
                      <TableCell className="text-sm text-right pr-6">{r.count}</TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>

        <Card className="bg-card border-border shadow-none">
          <CardHeader className="pb-2"><CardTitle className="text-base">Advisor handoffs</CardTitle></CardHeader>
          <CardContent className="p-0 overflow-x-auto">
            <Table>
              <TableBody>
                {advisorHandoffs.length === 0 ? (
                  <TableRow className="border-border">
                    <TableCell className="text-center py-8 text-muted-foreground">No handoffs in range.</TableCell>
                  </TableRow>
                ) : (
                  advisorHandoffs.map((a) => (
                    <TableRow key={a.advisorId} className="border-border hover:bg-muted/40">
                      <TableCell className="pl-6 font-medium text-foreground">{a.advisorName}</TableCell>
                      <TableCell className="text-sm text-right pr-6">{a.count}</TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>

      <div className="flex justify-end">
        <Button variant="outline" size="sm" onClick={exportCsv} disabled={report.perAgent.length === 0}>
          <Download className="h-4 w-4 mr-2" /> Export CSV
        </Button>
      </div>

      <Card className="bg-card border-border shadow-none">
        <CardHeader className="pb-2"><CardTitle className="text-base">{selfScoped ? 'Your throughput' : 'Per-agent throughput'}</CardTitle></CardHeader>
        <CardContent className="p-0 overflow-x-auto">
          <Table>
            <TableHeader className="border-border">
              <TableRow className="border-border hover:bg-transparent">
                <TableHead className="text-muted-foreground pl-6">Agent</TableHead>
                <TableHead className="text-muted-foreground">Converted</TableHead>
                <TableHead className="text-muted-foreground">Avg time-to-convert</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {report.perAgent.length === 0 ? (
                <TableRow className="border-border">
                  <TableCell colSpan={3} className="text-center py-12 text-muted-foreground">No conversions in range.</TableCell>
                </TableRow>
              ) : (
                report.perAgent.map((a) => (
                  <TableRow key={a.agentId} className="border-border hover:bg-muted/40">
                    <TableCell className="pl-6 font-medium text-foreground">{a.agentName}</TableCell>
                    <TableCell className="text-sm">{a.converted}</TableCell>
                    <TableCell className="text-sm">{fmtMinutes(a.avgMinutes)}</TableCell>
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

const SLA_KIND_LABEL: Record<string, string> = {
  attempts: 'Call Requests',
  findMe: 'Property Requests',
  offers: 'Offer Queue',
  listerChase: 'Lister Verification',
  callbacks: 'Callbacks',
};
