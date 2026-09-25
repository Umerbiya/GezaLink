'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { LeadStatusBadge, LEAD_STATUS_LABELS, slaState } from '@/components/leads/lead-meta';
import { formatDateShort } from '@/components/users/user-meta';
import { formatETB } from '@/lib/utils';
import { Search, SearchX, Inbox } from 'lucide-react';

/**
 * The advisor's own case list (Phase 2 — docs/advisor/sep_25_implementationplan.md
 * §2.2, §4 Phase 2 step 3). Same getLeads() action and rows as /admin/leads —
 * that page is read-only oversight (plan §0); this one is the worklist, so its
 * columns lead with what the advisor acts on next rather than admin metadata.
 */

interface AdvisorCaseRow {
  id: string;
  prospect_name: string;
  prospect_contact: string;
  status: string;
  desired_move_in_date: string | Date | null;
  sla_due_at: string | Date | null;
  sla_breached: boolean;
  created_at: string | Date;
  customer_case_count?: number;
  listing: { title: string; price: string; sub_city: { name: string } };
}

// Every status an owned case can actually be in — owning_advisor_id is only
// stamped at qualification, so `new`/`unlocked`/`contacted` never appear here.
const FILTERABLE_STATUSES = [
  'qualified', 'availability_confirmed', 'showing_scheduled', 'negotiating', 'converted', 'archived',
];

export function AdvisorCasesTable({ leads }: { leads: AdvisorCaseRow[] }) {
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('__all__');

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return leads.filter((l) => {
      if (status !== '__all__' && l.status !== status) return false;
      if (!q) return true;
      return (
        l.prospect_name.toLowerCase().includes(q) ||
        l.prospect_contact.toLowerCase().includes(q) ||
        l.listing.title.toLowerCase().includes(q)
      );
    });
  }, [leads, search, status]);

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search customer or property…"
            className="pl-8 bg-card border-border"
          />
        </div>
        <Select value={status} onValueChange={(v: string | null) => v && setStatus(v)}>
          <SelectTrigger className="w-full sm:w-56 bg-card border-border">
            <SelectValue placeholder="All statuses" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">All statuses</SelectItem>
            {FILTERABLE_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>{LEAD_STATUS_LABELS[s] ?? s}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border py-16 text-center">
          {leads.length === 0 ? (
            <>
              <Inbox className="h-8 w-8 text-muted-foreground" />
              <p className="text-sm font-medium text-foreground">No cases yet</p>
              <p className="text-xs text-muted-foreground">Cases land here the moment intake qualifies one to you.</p>
            </>
          ) : (
            <>
              <SearchX className="h-8 w-8 text-muted-foreground" />
              <p className="text-sm font-medium text-foreground">No matches</p>
              <p className="text-xs text-muted-foreground">Try a different search or status.</p>
            </>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/30 text-left text-xs font-medium text-muted-foreground">
                <th className="px-4 py-2.5">Customer</th>
                <th className="px-4 py-2.5">Property</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Move-in</th>
                <th className="px-4 py-2.5">SLA</th>
                <th className="px-4 py-2.5">Received</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((lead) => {
                const sla = slaState(lead);
                return (
                  <tr key={lead.id} className="border-b border-border last:border-0 hover:bg-muted/30">
                    <td className="px-0 py-0">
                      <Link href={`/admin/advisor/cases/${lead.id}`} className="flex flex-col gap-0.5 px-4 py-3">
                        <span className="font-medium text-foreground flex items-center gap-1.5">
                          {lead.prospect_name}
                          {(lead.customer_case_count ?? 0) > 1 && (
                            <Badge variant="outline" className="font-normal text-[10px] px-1.5 py-0">
                              {lead.customer_case_count} cases
                            </Badge>
                          )}
                        </span>
                        <span className="text-xs text-muted-foreground">{lead.prospect_contact}</span>
                      </Link>
                    </td>
                    <td className="px-4 py-3">
                      <Link href={`/admin/advisor/cases/${lead.id}`} className="block">
                        <span className="text-foreground">{lead.listing.title}</span>
                        <span className="block text-xs text-muted-foreground">
                          {lead.listing.sub_city.name} · {formatETB(lead.listing.price)}
                        </span>
                      </Link>
                    </td>
                    <td className="px-4 py-3"><LeadStatusBadge status={lead.status} /></td>
                    <td className="px-4 py-3 text-muted-foreground">
                      {lead.desired_move_in_date ? formatDateShort(lead.desired_move_in_date) : '—'}
                    </td>
                    <td className="px-4 py-3">
                      {['converted', 'archived'].includes(lead.status) ? (
                        <span className="text-muted-foreground">—</span>
                      ) : (
                        <span className={sla.tone}>{sla.label}</span>
                      )}
                    </td>
                    <td className="px-4 py-3 text-muted-foreground">{formatDateShort(lead.created_at)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
