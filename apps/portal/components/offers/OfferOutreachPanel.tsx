'use client';

import { useState, useTransition } from 'react';
import type { AppError } from '@Gezalink/api';
import { logActivity, nudgePropertySide } from '@Gezalink/api/actions/advisor';
import type { OfferDetail } from '@Gezalink/api/domain/offers';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { describeError } from '@/components/intake/intake-meta';
import { PhoneCall, Bell, StickyNote, Loader2, Ghost, AlertTriangle } from 'lucide-react';
import { isLiveOffer } from './offer-meta';

/**
 * The staff track on the offer detail page: the `Activity` log for this offer,
 * rendered inline and apart from the negotiation thread, plus the write actions
 * themselves so a ghosted offer can be chased without leaving the page.
 *
 * Three actions, all through the Stage 2 advisor actions (the permission matrix
 * is the gate, this component only decides what to *offer*):
 *  - **Log outreach** — an `owner_outreach` activity: "I rang the owner".
 *  - **Nudge property side** — a notification to the responder plus an
 *    `owner_outreach` activity, refused when it is not their turn or inside the
 *    cooldown (`not_your_turn`, `rate_limited`).
 *  - **Add note** — a staff-only `note`.
 *
 * An advisor never speaks *for* the property side (D4); that is why there is no
 * "respond for the owner" here.
 */

type ActivityRow = OfferDetail['activities'][number];

const TYPE_LABEL: Record<string, string> = {
  owner_outreach: 'Outreach to the property side',
  note: 'Internal note',
  call: 'Call',
  message: 'Message',
  legacy_event: 'Earlier activity',
};

const TYPE_ICON: Record<string, typeof PhoneCall> = {
  owner_outreach: PhoneCall,
  note: StickyNote,
  call: PhoneCall,
  message: PhoneCall,
};

function timeAgo(d: Date | string): string {
  const mins = Math.floor((Date.now() - new Date(d).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const h = Math.floor(mins / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

function fmt(d: Date | string) {
  return new Date(d).toLocaleString();
}

export function OfferOutreachPanel({
  offerId,
  requirementId,
  state,
  awaiting,
  ghostAt,
  listerTask,
  initialActivities,
  canAct,
}: {
  offerId: string;
  requirementId: string | null;
  state: string;
  awaiting: OfferDetail['awaiting'];
  ghostAt: Date | string | null;
  listerTask: OfferDetail['listerTask'];
  initialActivities: ActivityRow[];
  /** Only the requirement's advisor writes here; oversight reads. The server decides regardless. */
  canAct: boolean;
}) {
  const [activities, setActivities] = useState(initialActivities);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, startSave] = useTransition();

  const live = isLiveOffer(state);
  const propertyTurn = awaiting === 'property';

  const prepend = (row: {
    id: string; type: string; direction: string | null; disposition: string | null; body: string | null;
    actor: { full_name: string | null } | null; createdAt: Date;
  }) => setActivities((prev) => [
    { id: row.id, type: row.type, direction: row.direction, disposition: row.disposition, body: row.body,
      actorName: row.actor?.full_name ?? null, createdAt: row.createdAt },
    ...prev,
  ]);

  const run = (fn: () => Promise<{ error: AppError | null }>) =>
    startSave(async () => {
      setError(null);
      const res = await fn();
      if (res.error) { setError(describeOfferError(res.error)); return; }
      setNote('');
    });

  const logOutreach = () => run(async () => {
    const res = await logActivity({ type: 'owner_outreach', direction: 'outbound', offerId, requirementId, body: note.trim() });
    if (res.data) prepend(res.data);
    return res;
  });
  const addNote = () => run(async () => {
    const res = await logActivity({ type: 'note', offerId, requirementId, body: note.trim() });
    if (res.data) prepend(res.data);
    return res;
  });
  const nudge = () => run(async () => {
    const res = await nudgePropertySide(offerId, note.trim() || undefined);
    if (res.data) prepend(res.data.activity);
    return res;
  });

  return (
    <div className="space-y-4">
      {(ghostAt || listerTask) && (
        <div className="space-y-2 rounded-lg border border-amber-500/30 bg-amber-500/10 p-4">
          <div className="flex items-center gap-2 text-sm font-medium text-amber-700 dark:text-amber-400">
            <Ghost className="h-4 w-4" /> Chase state
          </div>
          {ghostAt && (
            <p className="text-sm text-muted-foreground">
              Gone quiet since {fmt(ghostAt)} — the platform is chasing the property side; log outreach below to keep the record current.
            </p>
          )}
          {listerTask && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Badge variant={listerTask.overdue ? 'destructive' : 'outline'} className="gap-1">
                <AlertTriangle className="h-3 w-3" /> Lister chase {listerTask.overdue ? 'overdue' : 'open'}
              </Badge>
              <span className="text-muted-foreground">
                {listerTask.attemptCount} attempt{listerTask.attemptCount === 1 ? '' : 's'} · SLA due {fmt(listerTask.slaDueAt)}
              </span>
            </div>
          )}
        </div>
      )}

      {canAct && (
        <div className="space-y-3">
          <Textarea
            value={note}
            onChange={(e) => setNote(e.target.value)}
            placeholder="Note (staff-only, never shown to the customer or the property side)…"
            maxLength={500}
            rows={3}
            disabled={!live}
          />
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" disabled={saving || !live || !note.trim()} onClick={logOutreach}>
              <PhoneCall className="h-4 w-4" /> Log outreach
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={saving || !live || !propertyTurn}
              title={propertyTurn ? undefined : "It's not the property side's turn — nothing to nudge them about."}
              onClick={nudge}
            >
              <Bell className="h-4 w-4" /> Nudge property side
            </Button>
            <Button variant="outline" size="sm" disabled={saving || !live || !note.trim()} onClick={addNote}>
              <StickyNote className="h-4 w-4" /> Add note
            </Button>
            {saving ? <Loader2 className="h-4 w-4 animate-spin self-center text-muted-foreground" /> : null}
          </div>
          {!live && <p className="text-xs text-muted-foreground">This offer is no longer a live negotiation, so there is nothing left to chase.</p>}
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
        </div>
      )}

      <div>
        <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">Staff activity</h3>
        {activities.length > 0 ? (
          <ul className="space-y-3">
            {activities.map((a) => {
              const Icon = TYPE_ICON[a.type] ?? StickyNote;
              return (
                <li key={a.id} className="flex gap-2 text-sm">
                  <Icon className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground" />
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-baseline gap-2">
                      <span className="font-medium">{TYPE_LABEL[a.type] ?? a.type}</span>
                      <span className="text-xs text-muted-foreground">{timeAgo(a.createdAt)}</span>
                    </div>
                    {a.body ? <p className="break-words text-muted-foreground">{a.body}</p> : null}
                    {a.actorName ? <p className="text-xs text-muted-foreground">by {a.actorName}</p> : null}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No staff activity on this offer yet.</p>
        )}
      </div>
    </div>
  );
}

/** The two refusals a nudge can hit have copy of their own; everything else is the shared map. */
function describeOfferError(error: AppError): string {
  if (error.message === 'not_your_turn') return "It isn't the property side's turn, so there is nothing to nudge them about.";
  if (error.message === 'rate_limited') return 'The property side was nudged a moment ago. Give them a little while before nudging again.';
  if (error.message === 'offer_closed') return 'This offer is closed.';
  if (error.message === 'note_required') return 'Write a short note first.';
  return describeError(error);
}
