import React from 'react';
import Link from 'next/link';
import type { CustomerCaseSummary } from '@Gezalink/api';
import { describeClosure, type LeadClosureReason } from '@Gezalink/api/lead-closure';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Users, Building2, History, Search } from 'lucide-react';

const LANGUAGE_LABELS: Record<string, string> = { en: 'English', am: 'Amharic' };

/**
 * Condensed customer history for the intake workspace's left column (Phase 3
 * — docs/callcenter/sep_25_implementationplan.md §5 Phase 3 scope item 3:
 * "left = identity + prior leads/offers/attempts (getCustomerCaseSummary,
 * already written, currently only rendered on the 360 page)").
 *
 * A trimmed read of the SAME query CustomerCaseView renders full-page — no
 * second data source, no new table. Read-only, same posture as the 360: the
 * cases themselves are worked on their own screens, not from here.
 */
export function CustomerHistoryPanel({
  summary,
  excludeLeadId,
}: {
  summary: CustomerCaseSummary;
  /** The lead currently open, if any — excluded so "prior history" never lists itself. */
  excludeLeadId?: string;
}) {
  const leads = summary.leads.filter((l) => l.id !== excludeLeadId);
  const hasAnything =
    leads.length > 0 || summary.offers.length > 0 || summary.property_requests.length > 0;

  return (
    <Card className="bg-card border-border shadow-none">
      <CardHeader className="pb-3">
        <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
          <Users className="h-4 w-4" /> {summary.profile?.full_name ?? 'Guest customer'}
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        <Link
          href={`/admin/call-center/customers/${summary.identity_id}`}
          className="inline-flex items-center gap-1.5 text-xs font-medium text-primary hover:underline"
        >
          <History className="h-3.5 w-3.5" /> Full history
        </Link>

        {(summary.preferred_channel || summary.preferred_language) && (
          <p className="text-xs text-muted-foreground">
            {summary.preferred_channel && <>Prefers <span className="font-medium text-foreground capitalize">{summary.preferred_channel}</span></>}
            {summary.preferred_channel && summary.preferred_language && ' · '}
            {summary.preferred_language && (
              <>Speaks <span className="font-medium text-foreground">{LANGUAGE_LABELS[summary.preferred_language] ?? summary.preferred_language}</span></>
            )}
          </p>
        )}

        {!hasAnything ? (
          <p className="text-xs text-muted-foreground">No other activity on record.</p>
        ) : (
          <ul className="space-y-2">
            {leads.slice(0, 5).map((l) => (
              <li key={`lead-${l.id}`} className="rounded-md border border-border px-2.5 py-2">
                <p className="text-xs font-medium text-foreground truncate flex items-center gap-1.5">
                  <Building2 className="h-3 w-3 shrink-0 text-muted-foreground" /> {l.listing.title}
                </p>
                <p className="mt-0.5 text-[11px] text-muted-foreground">
                  {l.status.replace(/_/g, ' ')}
                  {l.closure_reason ? ` — ${describeClosure(l.closure_reason as LeadClosureReason, l.closure_note)}` : ''}
                </p>
              </li>
            ))}
            {summary.property_requests.slice(0, 3).map((r) => (
              <li key={`req-${r.id}`} className="rounded-md border border-border px-2.5 py-2">
                <p className="text-xs text-foreground truncate flex items-center gap-1.5">
                  <Search className="h-3 w-3 shrink-0 text-muted-foreground" /> {r.summary}
                </p>
                <Badge variant="outline" className="mt-1 text-[10px] font-medium">{r.status}</Badge>
              </li>
            ))}
          </ul>
        )}

        {summary.scope_limited && (
          <p className="text-[11px] text-amber-600 dark:text-amber-400">
            Partial view — some history is outside your assigned cities.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
