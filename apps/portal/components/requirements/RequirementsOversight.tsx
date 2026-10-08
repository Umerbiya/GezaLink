'use client';

import { useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { bulkReassignRequirements } from '@Gezalink/api/actions/oversight';
import type { BulkReassignResult, OversightRow, ScopeAdvisor } from '@Gezalink/api/domain/oversight';
import { OVERSIGHT_STATUS_FILTERS, OVERSIGHT_STATUS_LABELS } from '@Gezalink/api/domain/oversight-filters';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { REQUIREMENT_STATUS_LABEL, describeError, relativeAge, summarizeRequirement } from '@/components/intake/intake-meta';
import { describeOutcome, oversightQuery } from './oversight-meta';
import { AlertTriangle, Inbox, Loader2, UserCog } from 'lucide-react';

/**
 * The management list at `/admin/requirements` (stage-3.md Phase 3.6): every
 * requirement in the viewer's scope, with an advisor filter, an age filter and a
 * "needs reassignment" view, plus bulk reassign.
 *
 * Filters live in the **URL**, not in component state: the server page re-runs the
 * scoped read for them, so what is on screen is always the server's answer and a
 * filtered view is a link. This component only writes the query string.
 *
 * Bulk reassign sends one note and the advisor each row was *read* with
 * (`expectedAdvisorId`), so a row someone else moved in the meantime fails with
 * `assignment_conflict` instead of being overwritten. It reports per-row outcomes;
 * a partial success is shown as one, with the rows that did not move left selected.
 */

export interface OversightFilterValues {
  status: string;
  cityId: string;
  subCityId: string;
  advisorId: string;
  minAgeDays: number | null;
  needsReassignment: boolean;
}

/** "3h ago" — kept out of the component body because it reads the clock. */
function ago(d: Date | string): string {
  return `${relativeAge(Math.max(0, Math.round((Date.now() - new Date(d).getTime()) / 60_000)))} ago`;
}

const ALL = '';

const selectCls = 'h-9 rounded-md border border-border bg-card px-2 text-sm text-foreground';

export function RequirementsOversight({
  rows,
  truncated,
  filters,
  advisors,
  cities,
  subCities,
  canBulk,
  intakeView,
}: {
  rows: OversightRow[];
  truncated: boolean;
  filters: OversightFilterValues;
  advisors: ScopeAdvisor[];
  cities: { id: string; name: string }[];
  subCities: { id: string; name: string; city: string }[];
  /** The viewer holds `requirement.reassign` unconditionally (admins), so the bulk bar is offered. */
  canBulk: boolean;
  /** Intake sees `new` + `qualifying` only; the status filter would be a lie. */
  intakeView: boolean;
}) {
  const router = useRouter();
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState(false);
  const [target, setTarget] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [result, setResult] = useState<BulkReassignResult | null>(null);
  const [pending, startTransition] = useTransition();

  const go = (patch: Partial<OversightFilterValues>) => {
    const next = { ...filters, ...patch };
    router.push(
      `/admin/requirements${oversightQuery({
        status: next.status,
        cityId: next.cityId,
        subCityId: next.subCityId,
        advisorId: next.advisorId,
        minAgeDays: next.minAgeDays,
        needsReassignment: next.needsReassignment,
      })}`,
    );
    setSelected(new Set());
  };

  // Closed requirements cannot be reassigned (`requirement_closed`), so they are not selectable.
  const selectable = useMemo(() => rows.filter((r) => r.status !== 'fulfilled' && r.status !== 'cancelled' && r.status !== 'expired'), [rows]);
  const allSelected = selectable.length > 0 && selectable.every((r) => selected.has(r.id));
  const toggle = (id: string) =>
    setSelected((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const eligible = advisors.filter((a) => a.eligible);
  const rowById = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);

  const submit = () => {
    if (!target) { setError('Choose the advisor to hand them to.'); return; }
    if (!note.trim()) { setError('Say why these requirements are moving.'); return; }
    setError(null);
    startTransition(async () => {
      const res = await bulkReassignRequirements(
        [...selected].map((id) => ({ requirementId: id, expectedAdvisorId: rowById.get(id)?.advisor?.id ?? null })),
        target,
        note.trim(),
      );
      if (res.error) { setError(describeError(res.error)); return; }
      setResult(res.data);
      // Keep only what failed selected, so a retry is one click.
      setSelected(new Set(res.data.outcomes.filter((o) => !o.ok).map((o) => o.requirementId)));
      if (res.data.failed === 0) {
        setOpen(false);
        setNote('');
        setTarget('');
      }
      router.refresh();
    });
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        {!intakeView && (
          <select aria-label="Status" value={filters.status} onChange={(e) => go({ status: e.target.value })} className={selectCls}>
            {OVERSIGHT_STATUS_FILTERS.map((s) => (
              <option key={s} value={s}>{OVERSIGHT_STATUS_LABELS[s]}</option>
            ))}
          </select>
        )}
        {cities.length > 1 && (
          <select aria-label="City" value={filters.cityId} onChange={(e) => go({ cityId: e.target.value })} className={selectCls}>
            <option value={ALL}>All cities</option>
            {cities.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        )}
        {subCities.length > 1 && (
          <select aria-label="Sub-city" value={filters.subCityId} onChange={(e) => go({ subCityId: e.target.value })} className={selectCls}>
            <option value={ALL}>All sub-cities</option>
            {subCities.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.city}</option>)}
          </select>
        )}
        {advisors.length > 0 && (
          <select aria-label="Advisor" value={filters.advisorId} onChange={(e) => go({ advisorId: e.target.value })} className={selectCls}>
            <option value={ALL}>Any advisor</option>
            {advisors.map((a) => (
              <option key={a.id} value={a.id}>
                {a.fullName ?? 'Advisor'}{a.assignmentStatus !== 'active' ? ` (${a.assignmentStatus})` : ''} · {a.liveRequirements} live
              </option>
            ))}
          </select>
        )}
        <select
          aria-label="Age"
          value={filters.minAgeDays ? String(filters.minAgeDays) : ''}
          onChange={(e) => go({ minAgeDays: e.target.value ? Number(e.target.value) : null })}
          className={selectCls}
        >
          <option value="">Any age</option>
          {[3, 7, 14, 30].map((d) => <option key={d} value={d}>Older than {d} days</option>)}
        </select>
        {!intakeView && (
          <Button
            type="button"
            size="sm"
            variant={filters.needsReassignment ? 'default' : 'outline'}
            onClick={() => go({ needsReassignment: !filters.needsReassignment })}
          >
            <AlertTriangle className="mr-1.5 h-3.5 w-3.5" /> Needs reassignment
          </Button>
        )}
      </div>

      {canBulk && selected.size > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/30 bg-primary/5 px-4 py-2.5">
          <span className="text-sm text-foreground">{selected.size} selected</span>
          <div className="flex gap-2">
            <Button variant="ghost" size="sm" onClick={() => setSelected(new Set())}>Clear</Button>
            <Button size="sm" onClick={() => { setOpen(true); setError(null); setResult(null); }}>
              <UserCog className="mr-1.5 h-3.5 w-3.5" /> Reassign…
            </Button>
          </div>
        </div>
      )}

      {result && result.failed > 0 && !open && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 px-4 py-2.5 text-sm text-amber-700 dark:text-amber-400">
          Moved {result.moved}; {result.failed} did not move and stay selected.
        </div>
      )}

      {rows.length === 0 ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border py-16 text-center">
          <Inbox className="h-8 w-8 text-muted-foreground" />
          <p className="text-sm font-medium text-foreground">Nothing matches</p>
          <p className="text-xs text-muted-foreground">Try widening the filters.</p>
        </div>
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-muted/30 text-left text-xs font-medium text-muted-foreground">
                {canBulk && (
                  <th className="w-10 px-3 py-2.5">
                    <input
                      type="checkbox"
                      aria-label="Select all"
                      checked={allSelected}
                      onChange={() => setSelected(allSelected ? new Set() : new Set(selectable.map((r) => r.id)))}
                    />
                  </th>
                )}
                <th className="px-4 py-2.5">Customer</th>
                <th className="px-4 py-2.5">Wants</th>
                <th className="px-4 py-2.5">Status</th>
                <th className="px-4 py-2.5">Advisor</th>
                <th className="px-4 py-2.5">In play</th>
                <th className="px-4 py-2.5">Age</th>
                <th className="px-4 py-2.5">Last activity</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const closed = !selectable.includes(r);
                return (
                  <tr key={r.id} className="border-b border-border/60 last:border-0 hover:bg-muted/30">
                    {canBulk && (
                      <td className="px-3 py-2.5">
                        <input
                          type="checkbox"
                          aria-label={`Select ${r.customer.name ?? 'requirement'}`}
                          disabled={closed}
                          checked={selected.has(r.id)}
                          onChange={() => toggle(r.id)}
                        />
                      </td>
                    )}
                    <td className="px-4 py-2.5">
                      <Link href={`/admin/requirements/${r.id}`} className="font-medium text-foreground hover:underline">
                        {r.customer.name ?? 'Unnamed customer'}
                      </Link>
                      <div className="text-xs text-muted-foreground">{r.subCity ? `${r.subCity} · ` : ''}{r.city}</div>
                    </td>
                    <td className="px-4 py-2.5 text-muted-foreground">{summarizeRequirement(r.criteria)}</td>
                    <td className="px-4 py-2.5"><Badge variant="outline">{REQUIREMENT_STATUS_LABEL[r.status] ?? r.status}</Badge></td>
                    <td className="px-4 py-2.5">
                      {r.advisor ? (
                        <div className="flex items-center gap-1.5">
                          <span className="text-foreground">{r.advisor.name ?? 'Advisor'}</span>
                          {r.needsReassignment && (
                            <Badge className="border-red-500/20 bg-red-500/10 text-red-600 dark:text-red-400">
                              {r.advisor.assignmentStatus && r.advisor.assignmentStatus !== 'active' ? r.advisor.assignmentStatus : 'inactive'}
                            </Badge>
                          )}
                        </div>
                      ) : (
                        <span className="text-xs text-muted-foreground">Not assigned</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-muted-foreground">
                      {r.liveShowings} showing{r.liveShowings === 1 ? '' : 's'} · {r.liveOffers} offer{r.liveOffers === 1 ? '' : 's'}
                    </td>
                    <td className="px-4 py-2.5 text-xs text-muted-foreground">{r.ageDays}d</td>
                    <td className="px-4 py-2.5 text-xs text-muted-foreground">
                      {ago(r.lastActivityAt)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {truncated && (
        <p className="text-xs text-muted-foreground">Showing the {rows.length} stalest matches. Narrow the filters to see the rest.</p>
      )}

      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="bg-background border-border text-foreground">
          <DialogHeader>
            <DialogTitle>Reassign {selected.size} requirement{selected.size === 1 ? '' : 's'}</DialogTitle>
            <DialogDescription>
              Each one is reassigned on its own, with the same checks as a single reassignment. The note is
              recorded in every requirement&rsquo;s history.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3 py-1">
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-muted-foreground">Advisor</label>
              <select value={target} onChange={(e) => setTarget(e.target.value)} className={`${selectCls} w-full`}>
                <option value="">Choose…</option>
                {eligible.map((a) => (
                  <option key={a.id} value={a.id}>{a.fullName ?? 'Advisor'} · {a.subCityName} · {a.liveRequirements} live</option>
                ))}
              </select>
              {eligible.length === 0 && <p className="text-xs text-muted-foreground">No active advisor is in your scope.</p>}
            </div>
            <div className="space-y-1.5">
              <label className="text-sm font-medium text-muted-foreground">Reason <span className="text-destructive">*</span></label>
              <Textarea value={note} onChange={(e) => setNote(e.target.value)} rows={3} className="bg-card border-border"
                placeholder="Why are these moving?" />
            </div>
            {error && <p className="text-sm text-destructive">{error}</p>}
            {result && result.failed > 0 && (
              <div className="space-y-1 rounded-md border border-amber-500/30 bg-amber-500/10 p-3 text-xs text-amber-700 dark:text-amber-400">
                <p className="font-medium">Moved {result.moved}, {result.failed} did not move:</p>
                <ul className="list-disc pl-4">
                  {result.outcomes.filter((o) => !o.ok).map((o) => (
                    <li key={o.requirementId}>{rowById.get(o.requirementId)?.customer.name ?? o.requirementId} — {describeOutcome(o.code)}</li>
                  ))}
                </ul>
              </div>
            )}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)} disabled={pending}>Close</Button>
            <Button onClick={submit} disabled={pending}>
              {pending ? <Loader2 className="mr-1.5 h-4 w-4 animate-spin" /> : null}
              {result && result.failed > 0 ? 'Retry the rest' : 'Reassign'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
