'use client';

import React, { useState, useTransition } from 'react';
import { Eye, Flag, Image as ImageIcon, Loader2, ShieldAlert } from 'lucide-react';
import { readReportedConversationAction } from '@Gezalink/api/modules/engagement/actions';
import type { ReportedMessage } from '@Gezalink/api/modules/engagement';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { chronological, conversationErrorMessage, senderLabels } from '@/lib/reports';
import { cn } from '@/lib/utils';

type Loaded = { items: ReportedMessage[] };

/**
 * The thread of a reported conversation. Nothing loads until the moderator clicks: the read is written to the audit log
 * (`conversation_read_by_staff`), so it must be a decision, never a page view. The reported messages are highlighted; senders
 * are "Person 1", "Person 2": the read returns ids only, no name, phone or email.
 */
export function ConversationReportDetail({ conversationId }: { conversationId: string }) {
  const [isPending, startTransition] = useTransition();
  const [thread, setThread] = useState<Loaded | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = () => {
    setError(null);
    startTransition(async () => {
      const res = await readReportedConversationAction({ conversation_id: conversationId });
      if (res.error || !res.data) setError(conversationErrorMessage(res.error));
      else setThread({ items: res.data.items });
    });
  };

  if (!thread) {
    return (
      <div className="space-y-2 rounded-lg border border-dashed border-border bg-muted/30 p-3">
        <p className="flex items-center gap-2 text-sm text-muted-foreground">
          <ShieldAlert className="h-4 w-4 shrink-0 text-amber-500" aria-hidden />
          Viewing this conversation is recorded in the audit log.
        </p>
        {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
        <Button size="sm" variant="outline" disabled={isPending} onClick={load}>
          {isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Eye className="h-3.5 w-3.5" />}
          {error ? 'Try again' : 'Read conversation'}
        </Button>
      </div>
    );
  }

  const messages = chronological(thread.items);
  const labels = senderLabels(messages);
  return (
    <div className="space-y-2" aria-label="Reported conversation">
      <p className="text-xs text-muted-foreground">
        Read recorded in the audit log. {messages.length} message{messages.length === 1 ? '' : 's'}; reported ones are marked.
      </p>
      {messages.length === 0 ? <p className="text-sm text-muted-foreground">This thread has no messages.</p> : null}
      <ul className="max-h-96 space-y-2 overflow-y-auto rounded-lg border border-border bg-background p-3">
        {messages.map((m) => (
          <li
            key={m.id}
            data-reported={m.reported ? 'true' : undefined}
            className={cn(
              'rounded-lg border px-3 py-2 text-sm',
              m.reported ? 'border-amber-500/50 bg-amber-500/10' : 'border-border bg-card',
            )}
          >
            <div className="mb-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
              <span className="font-medium text-foreground">{m.sender_id ? (labels.get(m.sender_id) ?? 'Person') : 'System'}</span>
              <span>{new Date(m.created_at).toLocaleString('en-GB')}</span>
              {m.reported ? (
                <Badge variant="outline" className="border-amber-500/40 bg-amber-500/15 text-amber-700 dark:text-amber-300">
                  <Flag className="mr-1 h-3 w-3" aria-hidden /> Reported
                </Badge>
              ) : null}
              {m.deleted ? <Badge variant="outline">Deleted by sender</Badge> : null}
            </div>
            {m.body ? <p className="whitespace-pre-wrap break-words text-foreground">{m.body}</p> : null}
            {!m.body && m.attachments.length === 0 ? (
              <p className="text-xs italic text-muted-foreground">{m.system_code ? `System notice: ${m.system_code.replace(/_/g, ' ')}` : 'No text.'}</p>
            ) : null}
            {m.attachments.map((a) =>
              a.url ? (
                <a
                  key={a.key}
                  href={a.url}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="mt-1 inline-flex items-center gap-1.5 text-xs text-indigo-500 hover:underline"
                >
                  <ImageIcon className="h-3.5 w-3.5" aria-hidden /> Open image (link expires in 10 minutes)
                </a>
              ) : (
                <p key={a.key} className="mt-1 text-xs italic text-muted-foreground">Image unavailable.</p>
              ),
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
