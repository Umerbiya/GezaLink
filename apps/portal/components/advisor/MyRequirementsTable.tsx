'use client';

import { useCallback, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { MyRequirementRow } from '@Gezalink/api/domain/advisor-queues';
import { Input } from '@/components/ui/input';
import { Badge } from '@/components/ui/badge';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { useRealtimeTopics } from '@/hooks/use-realtime-topics';
import { REQUIREMENT_STATUS_LABEL, relativeAge, summarizeRequirement } from '@/components/intake/intake-meta';
import {
  REQUIREMENT_BUCKET_KEYS, TAB_FOR_NEXT_ACTION, bucketForNextAction, bucketTitle, describeLoad,
  requirementHref, type BucketKey,
} from './advisor-meta';
import { Inbox, SearchX, Search } from 'lucide-react';

/**
 *
 * Rows arrive already ranked by urgency (`getMyRequirements`), so the default
 * order is the order to work them in; filtering only narrows. "Next action" is
 * the derived one-liner from the domain, never stored here, and each row opens
 * the workspace tab that clears it.
 *
 * Realtime: the table refreshes on `requirements:<me>`, the topic
 * `apps/api/src/realtime/authorize.ts` admits only for the advisor themself. The
 * event carries no payload, so a refresh re-runs the server read.
 */

const STATUS_FILTERS = ['new', 'qualifying', 'active', 'paused'] as const;

const FLAG_CLASS: Record<string, string> = {
  offer_ghost: 'bg-red-500/10 text-red-600 border-red-500/20 dark:text-red-400',
  follow_up_due: 'bg-amber-500/10 text-amber-600 border-amber-500/20 dark:text-amber-400',
  monitoring: 'bg-muted text-muted-foreground border-transparent',
};

function ago(d: Date | string): string {
  return relativeAge(Math.max(0, Math.round((Date.now() - new Date(d).getTime()) / 60_000)));
}

export function MyRequirementsTable({
  requirements,
  advisorId,
  initialBucket,
}: {
  requirements: MyRequirementRow[];
  advisorId: string;
  initialBucket?: BucketKey | null;
}) {
  const router = useRouter();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('__all__');
  const [bucket, setBucket] = useState<string>(initialBucket ?? '__all__');

  useRealtimeTopics([`requirements:${advisorId}`], useCallback(() => router.refresh(), [router]));

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return requirements.filter((r) => {
      if (status !== '__all__' && r.status !== status) return false;
      if (bucket !== '__all__' && bucketForNextAction(r.nextAction) !== bucket) return false;
      if (!q) return true;
      return (
        (r.customerName ?? '').toLowerCase().includes(q) ||
        summarizeRequirement(r.criteria).toLowerCase().includes(q)
      );
    });
  }, [requirements, search, status, bucket]);

  return (
    <div className="space-y-4">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
        <div className="relative flex-1">
          <Search className="absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search customer or what they want…"
            className="border-border bg-card pl-8"
          />
        </div>
        <Select value={bucket} onValueChange={(v: string | null) => v && setBucket(v)}>
          <SelectTrigger className="w-full border-border bg-card sm:w-64">
            <SelectValue placeholder="Everything" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">Everything</SelectItem>
            {REQUIREMENT_BUCKET_KEYS.map((k) => (
              <SelectItem key={k} value={k}>{bucketTitle(k)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Select value={status} onValueChange={(v: string | null) => v && setStatus(v)}>
          <SelectTrigger className="w-full border-border bg-card sm:w-44">
            <SelectValue placeholder="All statuses" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="__all__">All statuses</SelectItem>
            {STATUS_FILTERS.map((s) => (
              <SelectItem key={s} value={s}>{REQUIREMENT_STATUS_LABEL[s]}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      {filtered.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border py-16 text-center">
          {requirements.length === 0 ? (
            <>
              <Inbox className="h-8 w-8 text-muted-foreground" />
              <p className="text-sm font-medium text-foreground">No requirements yet</p>
              <p className="text-xs text-muted-foreground">They land here the moment intake assigns one to you.</p>
            </>
          ) : (
            <>
              <SearchX className="h-8 w-8 text-muted-foreground" />
              <p className="text-sm font-medium text-foreground">No matches</p>
              <p className="text-xs text-muted-foreground">Try a different search or filter.</p>
            </>
          )}
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/30 text-left text-xs font-medium text-muted-foreground">
                <th className="px-4 py-2.5">Customer</th>
                <th className="px-4 py-2.5">Wants</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Next action</th>
                <th className="px-4 py-2.5">In play</th>
                <th className="px-4 py-2.5">Last activity</th>
              </tr>
            </thead>
            <tbody>
              {filtered.map((r) => {
                const href = requirementHref(r.id, TAB_FOR_NEXT_ACTION[r.nextAction]);
                return (
                  <tr key={r.id} className="border-b border-border last:border-0 hover:bg-muted/30">
                    <td className="px-0 py-0">
                      <Link href={href} className="flex flex-col gap-0.5 px-4 py-3">
                        <span className="font-medium text-foreground">{r.customerName ?? 'Unnamed customer'}</span>
                      </Link>
                    </td>
                    <td className="px-4 py-3 text-foreground">{summarizeRequirement(r.criteria)}</td>
                    <td className="px-4 py-3">
                      <Badge variant="outline" className="font-normal">
                        {REQUIREMENT_STATUS_LABEL[r.status] ?? r.status}
                      </Badge>
                    </td>
                    <td className="px-4 py-3">
                      <Badge variant="outline" className={`font-medium ${FLAG_CLASS[r.status === 'paused' ? 'monitoring' : r.nextAction] ?? FLAG_CLASS.monitoring}`}>
                        {r.status === 'paused' ? 'Paused' : r.nextActionLabel}
                      </Badge>
                    </td>
                    <td className="px-4 py-3 text-xs text-muted-foreground">{describeLoad(r)}</td>
                    <td className="px-4 py-3 text-muted-foreground">{ago(r.lastActivityAt)} ago</td>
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
