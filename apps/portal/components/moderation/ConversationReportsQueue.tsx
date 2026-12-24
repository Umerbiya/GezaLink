'use client';

import { ListingRefText } from '@/components/listing-ref-text';
import React, { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { CalendarDays, CheckCircle2, EyeOff, Flag, Loader2, MessageSquareWarning } from 'lucide-react';
import { resolveReportedConversationAction } from '@Gezalink/api/modules/engagement/actions';
import type { ReportedConversation } from '@Gezalink/api/modules/engagement';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Textarea } from '@/components/ui/textarea';
import { conversationErrorMessage, messageReasonLabel, oldestFirst, REPORT_KINDS, reportKindHref, type ReportKindKey } from '@/lib/reports';
import { cn } from '@/lib/utils';
import { ConversationReportDetail } from './ConversationReportDetail';

/** The "Listing reports | Chat messages" switch above both queues. `chatCount` is null when the chat queue could not be counted. */
export function ReportKindNav({ kind, chatCount }: { kind: ReportKindKey; chatCount: number | null }) {
  return (
    <nav aria-label="Report type" className="flex items-center gap-2">
      {REPORT_KINDS.map((k) => {
        const active = k.key === kind;
        return (
          <Link
            key={k.key}
            href={reportKindHref(k.key)}
            aria-current={active ? 'page' : undefined}
            className={cn(
              'inline-flex items-center gap-2 rounded-lg border px-3 py-1.5 text-sm font-medium transition-colors',
              active ? 'border-indigo-500/40 bg-indigo-500/10 text-indigo-600 dark:text-indigo-300' : 'border-border text-muted-foreground hover:bg-muted hover:text-foreground',
            )}
          >
            {k.label}
            {k.key === 'chat' && chatCount !== null ? (
              <span className={cn('rounded-full px-1.5 py-0.5 text-xs tabular-nums', chatCount > 0 ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300' : 'bg-muted text-muted-foreground')}>
                {chatCount}
              </span>
            ) : null}
          </Link>
        );
      })}
    </nav>
  );
}

export function ConversationReportsQueue({ items }: { items: ReportedConversation[] }) {
  const sorted = oldestFirst(items);
  return (
    <div className="space-y-6">
      <div>
        <h1 className="flex items-center gap-2 text-2xl font-bold tracking-tight text-foreground">
          <MessageSquareWarning className="h-6 w-6 text-amber-500" /> Reported chat messages
        </h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Threads with at least one open report, oldest first. You can read a thread only while a report on it is open, and every read is
          recorded in the audit log.
        </p>
      </div>

      {sorted.length === 0 ? (
        <Card className="border-border bg-card shadow-none">
          <CardContent className="py-16 text-center">
            <Flag className="mx-auto mb-3 h-8 w-8 text-muted-foreground/50" aria-hidden />
            <p className="text-sm font-medium text-foreground">No reported conversations</p>
            <p className="mx-auto mt-1 max-w-sm text-sm text-muted-foreground">
              When a member reports a message, its thread appears here until the report is resolved or dismissed.
            </p>
          </CardContent>
        </Card>
      ) : (
        <ul className="space-y-3">
          {sorted.map((c) => (
            <li key={c.conversation_id}>
              <ConversationCard item={c} />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function ConversationCard({ item }: { item: ReportedConversation }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [busy, setBusy] = useState<'resolved' | 'dismissed' | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);

  const resolve = (outcome: 'resolved' | 'dismissed') => {
    setError(null);
    setBusy(outcome);
    startTransition(async () => {
      const res = await resolveReportedConversationAction({ conversation_id: item.conversation_id, outcome, note: note.trim() || null });
      setBusy(null);
      if (res.error) setError(conversationErrorMessage(res.error));
      else router.refresh();
    });
  };

  return (
    <Card className="border-border bg-card shadow-none">
      <CardContent className="space-y-3 p-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs text-muted-foreground">About the listing</p>
            <Link href={`/admin/moderation/listings/${item.listing_id}`} className="text-sm font-medium text-foreground hover:text-indigo-500 hover:underline">
              {item.listing_title}
            </Link>
            <ListingRefText value={item.listing_reference} className="block" />
          </div>
          <Badge variant="outline" className="whitespace-nowrap border-amber-500/30 bg-amber-500/10 text-amber-700 dark:text-amber-300">
            Open
          </Badge>
        </div>

        <div className="flex flex-wrap gap-1.5">
          {item.reasons.map((r) => (
            <Badge key={r} variant="outline" className="border-border bg-muted/50 text-muted-foreground">
              {messageReasonLabel(r)}
            </Badge>
          ))}
        </div>

        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-muted-foreground">
          <span>
            {item.open_reports} open report{item.open_reports === 1 ? '' : 's'}
          </span>
          <span className="inline-flex items-center gap-1.5">
            <CalendarDays className="h-3.5 w-3.5" aria-hidden /> First {new Date(item.first_reported_at).toLocaleString('en-GB')}
          </span>
          <span>Newest {new Date(item.last_reported_at).toLocaleString('en-GB')}</span>
        </p>

        <ConversationReportDetail conversationId={item.conversation_id} />

        <Textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={2}
          maxLength={1000}
          placeholder="Note for the record (optional)"
          aria-label="Resolution note"
          className="resize-none"
        />
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}

        <div className="flex flex-wrap items-center gap-2 border-t border-border pt-3">
          <Button size="sm" variant="outline" disabled={isPending} onClick={() => resolve('resolved')} title="Closes every open report on this thread: it was acted on">
            {busy === 'resolved' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
            Resolve
          </Button>
          <Button size="sm" variant="outline" disabled={isPending} onClick={() => resolve('dismissed')} title="Closes every open report on this thread: nothing was wrong">
            {busy === 'dismissed' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <EyeOff className="h-3.5 w-3.5" />}
            Dismiss
          </Button>
          <p className="text-xs text-muted-foreground">Closing the reports ends your access to the thread.</p>
        </div>
      </CardContent>
    </Card>
  );
}
