'use client';

import { useState, useTransition } from 'react';
import { getIntakeReport } from '@Gezalink/api/actions/oversight';
import type { IntakeReport } from '@Gezalink/api/domain/requirement-reports';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { describeError } from '@/components/intake/intake-meta';
import { ReportRangeFilter } from './ReportRangeFilter';
import { fmtMinutes, fmtPct } from './report-meta';

/**
 */
export function IntakeReportView({
  initialData,
  cities = [],
  isSuperAdmin = false,
}: {
  initialData: IntakeReport;
  cities?: { id: string; name: string }[];
  isSuperAdmin?: boolean;
}) {
  const [report, setReport] = useState(initialData);
  const [city, setCity] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const apply = () => {
    setError(null);
    startTransition(async () => {
      const res = await getIntakeReport({ cityId: city || null, dateFrom: from || null, dateTo: to || null });
      if (res.error) { setError(describeError(res.error)); return; }
      setReport(res.data);
    });
  };

  const { totals, requirements, selfScoped, backlog } = report;
  const tiles: { label: string; value: string; hint?: string }[] = [
    { label: selfScoped ? 'Handled by you' : 'Received', value: (selfScoped ? totals.handled : totals.received).toLocaleString() },
    ...(selfScoped ? [] : [{ label: 'Handled by a person', value: totals.handled.toLocaleString(), hint: `${totals.systemClosed.toLocaleString()} closed by the system · ${totals.open.toLocaleString()} still open` }]),
    { label: 'Avg time to handle', value: fmtMinutes(report.avgHandleMinutes) },
    { label: 'Linked', value: totals.linked.toLocaleString() },
    { label: 'Unreachable rate', value: fmtPct(totals.unreachableRate), hint: `${totals.unreachable.toLocaleString()} unreachable · ${totals.spam.toLocaleString()} spam` },
    { label: 'Qualification rate', value: fmtPct(requirements.qualificationRate), hint: `${requirements.qualified.toLocaleString()} of ${requirements.created.toLocaleString()} requirements` },
  ];

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Intake performance</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          {selfScoped
            ? 'Your own numbers — team comparisons are visible to City Admin and above.'
            : 'Inquiries handled, how quickly, how they ended, and how many requirements were qualified.'}
        </p>
      </div>

      <ReportRangeFilter
        cities={cities} showCity={isSuperAdmin} city={city} from={from} to={to}
        onCity={setCity} onFrom={setFrom} onTo={setTo} onApply={apply} pending={pending} error={error}
      />

      <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
        {tiles.map((t) => (
          <Card key={t.label} className="bg-card border-border shadow-none">
            <CardHeader className="pb-2"><CardTitle className="text-sm font-medium text-muted-foreground">{t.label}</CardTitle></CardHeader>
            <CardContent>
              <div className="text-2xl font-bold text-foreground">{t.value}</div>
              {t.hint && <div className="mt-0.5 text-xs text-muted-foreground">{t.hint}</div>}
            </CardContent>
          </Card>
        ))}
      </div>

      {backlog && (
        <Card className="bg-card border-border shadow-none">
          <CardHeader className="pb-2"><CardTitle className="text-sm font-medium text-muted-foreground">Backlog right now</CardTitle></CardHeader>
          <CardContent className="grid gap-4 sm:grid-cols-3">
            <Stat label="Open inquiries" value={backlog.openInquiries} />
            <Stat label="Awaiting qualification" value={backlog.awaitingQualification} />
            <Stat label="Qualified, no advisor yet" value={backlog.awaitingAdvisor} />
          </CardContent>
        </Card>
      )}

      <Card className="bg-card border-border shadow-none">
        <CardHeader className="pb-2">
          <CardTitle className="text-sm font-medium text-muted-foreground">{selfScoped ? 'You' : 'Per agent'}</CardTitle>
        </CardHeader>
        <CardContent className="px-0">
          {report.perAgent.length === 0 ? (
            <p className="px-6 pb-2 text-sm text-muted-foreground">No activity in this range.</p>
          ) : (
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Agent</TableHead>
                  <TableHead className="text-right">Handled</TableHead>
                  <TableHead className="text-right">Linked</TableHead>
                  <TableHead className="text-right">Unreachable</TableHead>
                  <TableHead className="text-right">Unreachable %</TableHead>
                  <TableHead className="text-right">Avg handle</TableHead>
                  <TableHead className="text-right">Opened</TableHead>
                  <TableHead className="text-right">Qualified %</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {report.perAgent.map((a) => (
                  <TableRow key={a.agentId}>
                    <TableCell className="font-medium text-foreground">{a.agentName}</TableCell>
                    <TableCell className="text-right">{a.handled.toLocaleString()}</TableCell>
                    <TableCell className="text-right">{a.linked.toLocaleString()}</TableCell>
                    <TableCell className="text-right">{a.unreachable.toLocaleString()}</TableCell>
                    <TableCell className="text-right">{fmtPct(a.unreachableRate)}</TableCell>
                    <TableCell className="text-right">{fmtMinutes(a.avgHandleMinutes)}</TableCell>
                    <TableCell className="text-right">{a.opened.toLocaleString()}</TableCell>
                    <TableCell className="text-right">{fmtPct(a.qualificationRate)}</TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <div className="text-2xl font-bold text-foreground">{value.toLocaleString()}</div>
      <div className="text-xs text-muted-foreground">{label}</div>
    </div>
  );
}
