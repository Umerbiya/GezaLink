'use client';

import React, { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { getIntakeInbox } from '@Gezalink/api/actions/intake';
import type { IntakeInboxRow, IntakeSubCity } from '@Gezalink/api/domain/intake-queues';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import {
  Table, TableBody, TableCell, TableHead, TableHeader, TableRow,
} from '@/components/ui/table';
import {
  DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuLabel,
  DropdownMenuSeparator, DropdownMenuCheckboxItem,
} from '@/components/ui/dropdown-menu';
import { Building2, ChevronDown, ChevronRight, Inbox, Loader2, MapPin, PhoneCall, Target, UserX, X, Repeat } from 'lucide-react';
import {
  CHANNEL_LABEL, PROPERTY_TYPE_OPTIONS, SLA_CLASSES, SLA_LABEL, REQUIREMENT_STATUS_LABEL,
  describeError, filtersForView, relativeAge, type InboxView,
} from './intake-meta';

/**
 * The intake inbox (stage-3.md Phase 3.2): everything waiting on intake in one
 * SLA-ordered list. Two kinds of row — an open inquiry, and a requirement still
 * in `new`/`qualifying` — where the old unified inbox merged five queues.
 *
 * The ordering is the server's (`getIntakeInbox`: breached first, then warned,
 * inquiries ahead of requirements at equal urgency, oldest first). This
 * component never re-sorts, because a client sort over one page of a paged list
 * would put a row on page 1 that the server ranks on page 3.
 *
 * The dashboard tile the agent arrived from fixes the `view`; the channel,
 * sub-city and type narrowers here layer on top of it. Selecting nothing means
 * no narrowing, never "match nothing" — the server treats an empty array that
 * way, so clearing a filter can't silently empty the queue.
 */

const CHANNEL_FILTERS = Object.entries(CHANNEL_LABEL);

function toggle<T>(list: T[], value: T): T[] {
  return list.includes(value) ? list.filter((v) => v !== value) : [...list, value];
}

export function IntakeInbox({
  initialRows,
  initialNextCursor,
  initialTotal,
  subCities,
  view,
}: {
  initialRows: IntakeInboxRow[];
  initialNextCursor: string | null;
  initialTotal: number;
  subCities: IntakeSubCity[];
  view: InboxView;
}) {
  const router = useRouter();
  const [rows, setRows] = useState(initialRows);
  const [nextCursor, setNextCursor] = useState(initialNextCursor);
  const [total, setTotal] = useState(initialTotal);
  const [channels, setChannels] = useState<string[]>([]);
  const [subCityIds, setSubCityIds] = useState<string[]>([]);
  const [propertyTypes, setPropertyTypes] = useState<string[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const narrowed = channels.length > 0 || subCityIds.length > 0 || propertyTypes.length > 0;

  const fetchPage = (next: { channels: string[]; subCityIds: string[]; propertyTypes: string[] }, cursor: string | null) => {
    setError(null);
    start(async () => {
      const base = filtersForView(view);
      const res = await getIntakeInbox({
        ...base,
        // A channel is a property of an inquiry; naming one means "the inquiries".
        ...(next.channels.length ? { kinds: ['inquiry'] as Array<'inquiry'> } : {}),
        channels: next.channels as never,
        subCityIds: next.subCityIds,
        propertyTypes: next.propertyTypes as never,
        cursor,
      });
      if (res.error || !res.data) { setError(describeError(res.error)); return; }
      setRows((prev) => (cursor ? [...prev, ...res.data.rows] : res.data.rows));
      setNextCursor(res.data.nextCursor);
      setTotal(res.data.total);
    });
  };

  const apply = (next: { channels: string[]; subCityIds: string[]; propertyTypes: string[] }) => {
    setChannels(next.channels);
    setSubCityIds(next.subCityIds);
    setPropertyTypes(next.propertyTypes);
    fetchPage(next, null);
  };

  const current = { channels, subCityIds, propertyTypes };

  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="outline" size="sm" disabled={pending} className="gap-1.5" />}>
            <PhoneCall className="h-3.5 w-3.5" />
            {channels.length === 0 ? 'All channels' : channels.length === 1 ? CHANNEL_LABEL[channels[0]] : `${channels.length} channels`}
            <ChevronDown className="h-3.5 w-3.5 opacity-60" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-48">
            <DropdownMenuLabel>Channel</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {CHANNEL_FILTERS.map(([value, label]) => (
              <DropdownMenuCheckboxItem key={value} checked={channels.includes(value)} onCheckedChange={() => apply({ ...current, channels: toggle(channels, value) })}>
                {label}
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>

        {/* An agent assigned to no city sees no sub-cities; an empty menu would
            read as "there are none", so the control simply isn't there. */}
        {subCities.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger render={<Button variant="outline" size="sm" disabled={pending} className="gap-1.5" />}>
              <MapPin className="h-3.5 w-3.5" />
              {subCityIds.length === 0 ? 'All sub-cities' : subCityIds.length === 1 ? subCities.find((s) => s.id === subCityIds[0])?.name ?? '1 sub-city' : `${subCityIds.length} sub-cities`}
              <ChevronDown className="h-3.5 w-3.5 opacity-60" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="max-h-80 w-56 overflow-y-auto">
              <DropdownMenuLabel>Sub-city</DropdownMenuLabel>
              <DropdownMenuSeparator />
              {subCities.map((s) => (
                <DropdownMenuCheckboxItem key={s.id} checked={subCityIds.includes(s.id)} onCheckedChange={() => apply({ ...current, subCityIds: toggle(subCityIds, s.id) })}>
                  <span className="truncate">{s.name}</span>
                  <span className="ml-auto pl-2 text-xs text-muted-foreground">{s.city}</span>
                </DropdownMenuCheckboxItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}

        <DropdownMenu>
          <DropdownMenuTrigger render={<Button variant="outline" size="sm" disabled={pending} className="gap-1.5" />}>
            <Building2 className="h-3.5 w-3.5" />
            {propertyTypes.length === 0 ? 'All property types' : propertyTypes.length === 1 ? PROPERTY_TYPE_OPTIONS.find((t) => t.value === propertyTypes[0])?.label ?? '1 type' : `${propertyTypes.length} types`}
            <ChevronDown className="h-3.5 w-3.5 opacity-60" />
          </DropdownMenuTrigger>
          <DropdownMenuContent align="start" className="w-48">
            <DropdownMenuLabel>Property type</DropdownMenuLabel>
            <DropdownMenuSeparator />
            {PROPERTY_TYPE_OPTIONS.map((t) => (
              <DropdownMenuCheckboxItem key={t.value} checked={propertyTypes.includes(t.value)} onCheckedChange={() => apply({ ...current, propertyTypes: toggle(propertyTypes, t.value) })}>
                {t.label}
              </DropdownMenuCheckboxItem>
            ))}
          </DropdownMenuContent>
        </DropdownMenu>

        {narrowed && (
          <Button variant="ghost" size="sm" disabled={pending} onClick={() => apply({ channels: [], subCityIds: [], propertyTypes: [] })} className="text-muted-foreground">
            <X className="h-3.5 w-3.5" /> Clear filters
          </Button>
        )}

        <span className="ml-auto text-xs text-muted-foreground">
          {pending ? <Loader2 className="inline h-3.5 w-3.5 animate-spin" /> : `${total} waiting`}
        </span>
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}

      {rows.length === 0 ? (
        <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed border-border py-14 text-center">
          <Inbox className="h-6 w-6 text-muted-foreground" />
          <p className="text-sm font-medium text-foreground">{narrowed || view !== 'all' ? 'Nothing matches that view.' : 'The inbox is clear.'}</p>
          <p className="text-xs text-muted-foreground">New contacts and unqualified requirements appear here as they come in.</p>
        </div>
      ) : (
        <div className="rounded-xl border border-border bg-card">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-28">SLA</TableHead>
                <TableHead>Who</TableHead>
                <TableHead>What</TableHead>
                <TableHead className="w-20 text-right">Age</TableHead>
                <TableHead className="w-10" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow
                  key={`${r.kind}:${r.id}`}
                  className="cursor-pointer"
                  onClick={() => router.push(r.href)}
                >
                  <TableCell>
                    <Badge variant="outline" className={SLA_CLASSES[r.sla]}>{SLA_LABEL[r.sla]}</Badge>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="font-medium text-foreground">
                        {r.customerName ?? 'Unknown caller'}
                      </span>
                      {r.returning && (
                        <Badge variant="outline" className="gap-1 border-sky-500/20 bg-sky-500/10 text-sky-600 dark:text-sky-400">
                          <Repeat className="h-3 w-3" /> Returning customer
                        </Badge>
                      )}
                    </div>
                    <p className="mt-0.5 font-mono text-xs text-muted-foreground">
                      {r.contact ?? 'No contact captured'}
                      {r.contactMasked && ' · masked'}
                    </p>
                  </TableCell>
                  <TableCell>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
                      {r.kind === 'inquiry' ? (
                        <span className="inline-flex items-center gap-1.5 text-foreground">
                          <PhoneCall className="h-3.5 w-3.5 text-muted-foreground" />
                          {r.channel ? CHANNEL_LABEL[r.channel] ?? r.channel : 'Inquiry'}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-foreground">
                          <Target className="h-3.5 w-3.5 text-muted-foreground" />
                          Requirement · {REQUIREMENT_STATUS_LABEL[r.status] ?? r.status}
                        </span>
                      )}
                      {r.awaitingAdvisor && (
                        <Badge variant="outline" className="gap-1 border-red-500/20 bg-red-500/10 text-red-600 dark:text-red-400">
                          <UserX className="h-3 w-3" /> No advisor available
                        </Badge>
                      )}
                    </div>
                    {r.listing && <p className="mt-0.5 truncate text-xs text-muted-foreground">About: {r.listing.title}</p>}
                  </TableCell>
                  <TableCell className="text-right text-sm tabular-nums text-muted-foreground">{relativeAge(r.ageMinutes)}</TableCell>
                  <TableCell>
                    <Link href={r.href} onClick={(e) => e.stopPropagation()} aria-label="Open" className="text-muted-foreground hover:text-foreground">
                      <ChevronRight className="h-4 w-4" />
                    </Link>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {nextCursor && (
        <div className="flex justify-center">
          <Button variant="outline" size="sm" disabled={pending} onClick={() => fetchPage(current, nextCursor)}>
            {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null} Load more
          </Button>
        </div>
      )}
    </div>
  );
}
