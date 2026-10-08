'use client';

import { useState, useTransition } from 'react';
import { getRequirementsFunnelReport } from '@Gezalink/api/actions/oversight';
import type { RequirementFunnel } from '@Gezalink/api/domain/requirement-reports';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { describeError } from '@/components/intake/intake-meta';
import { ReportRangeFilter } from './ReportRangeFilter';
import { conversionTone, humanize } from './report-meta';

/**
 */
export function RequirementsFunnelView({
  initialData,
  cities = [],
  isSuperAdmin = false,
}: {
  initialData: RequirementFunnel;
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
      const res = await getRequirementsFunnelReport({ cityId: city || null, dateFrom: from || null, dateTo: to || null });
      if (res.error) { setError(describeError(res.error)); return; }
      setReport(res.data);
    });
  };

  const max = Math.max(1, report.steps[0]?.count ?? 1);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-foreground">Requirements funnel</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Of the requirements created in the range, how far each one got — from first contact to a fulfilled deal.
        </p>
      </div>

      <ReportRangeFilter
        cities={cities} showCity={isSuperAdmin} city={city} from={from} to={to}
        onCity={setCity} onFrom={setFrom} onTo={setTo} onApply={apply} pending={pending} error={error}
      />

      <Card className="bg-card border-border shadow-none">
        <CardContent className="space-y-4 p-6">
          {report.steps.map((s, i) => (
            <div key={s.key} className="space-y-1">
              <div className="flex items-center justify-between text-sm">
                <span className="font-medium text-foreground">{s.label}</span>
                <span className="text-muted-foreground">
                  {s.count.toLocaleString()}
                  {s.conversionFromPrev !== null && (
                    <span className={`ml-2 ${conversionTone(s.conversionFromPrev)}`}>{s.conversionFromPrev}%</span>
                  )}
                  <span className="ml-2 text-xs">· {s.shareOfCohort}% of all</span>
                </span>
              </div>
              <div className="h-6 overflow-hidden rounded bg-muted">
                <div className="h-full rounded bg-indigo-500 transition-all"
                  style={{ width: `${Math.max(2, (s.count / max) * 100)}%`, opacity: 1 - i * 0.09 }} />
              </div>
            </div>
          ))}
        </CardContent>
      </Card>

      <div className="grid gap-4 md:grid-cols-2">
        <Card className="bg-card border-border shadow-none">
          <CardHeader className="pb-2"><CardTitle className="text-sm font-medium text-muted-foreground">Still open</CardTitle></CardHeader>
          <CardContent><div className="text-2xl font-bold text-foreground">{report.stillOpen.toLocaleString()}</div></CardContent>
        </Card>
        <Card className="bg-card border-border shadow-none">
          <CardHeader className="pb-2"><CardTitle className="text-sm font-medium text-muted-foreground">Where the rest left</CardTitle></CardHeader>
          <CardContent className="space-y-1.5">
            {report.exits.length === 0 ? (
              <p className="text-sm text-muted-foreground">Nothing was cancelled or expired.</p>
            ) : (
              report.exits.map((e) => (
                <div key={`${e.status}:${e.reason ?? ''}`} className="flex items-center justify-between text-sm">
                  <span className="capitalize text-muted-foreground">
                    {e.status}{e.reason ? ` — ${humanize(e.reason)}` : ''}
                  </span>
                  <span className="font-medium text-foreground">{e.count.toLocaleString()}</span>
                </div>
              ))
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
