'use client';

import { useState, useTransition } from 'react';
import {
  recordAdvisorAction,
  type OfferAdvisorActionView,
  type OfferAdvisorActionType,
  type AdvisorOfferListerTask,
} from '@Gezalink/api';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { Badge } from '@/components/ui/badge';
import { PhoneCall, Bell, StickyNote, Loader2, Ghost, AlertTriangle } from 'lucide-react';

/**
 * The staff track on the advisor offer detail page (Phase 4 —
 * docs/advisor/sep_25_implementationplan.md §2.10, §4 Phase 4): the
 * OfferAdvisorAction log rendered inline (never inside the OfferEvent/terms
 * timeline — the two are kept visually distinct on purpose), plus the write
 * actions themselves, right here on the page so a ghosted offer can be
 * chased without navigating anywhere else. Structurally the same actions as
 * OfferAdvisorActions.tsx (the queue-row dialog version); this is the
 * always-visible, non-dialog sibling for the detail page.
 */

const ACTION_LABEL: Record<OfferAdvisorActionType, string> = {
  owner_outreach_logged: 'Logged outreach to owner',
  owner_nudged: 'Nudged the owner',
  note: 'Internal note',
};

const ACTION_ICON: Record<OfferAdvisorActionType, typeof PhoneCall> = {
  owner_outreach_logged: PhoneCall,
  owner_nudged: Bell,
  note: StickyNote,
};

function timeAgo(iso: string): string {
  const mins = Math.floor((Date.now() - new Date(iso).getTime()) / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const h = Math.floor(mins / 60);
  if (h < 24) return `${h}h ago`;
  return `${Math.floor(h / 24)}d ago`;
}

function fmt(iso: string) {
  return new Date(iso).toLocaleString();
}

export function OfferOutreachPanel({
  offerId,
  status,
  ghostAt,
  listerTask,
  initialActions,
  canAct,
}: {
  offerId: string;
  status: string;
  ghostAt: string | null;
  listerTask: AdvisorOfferListerTask | null;
  initialActions: OfferAdvisorActionView[];
  /** Read-only oversight (city_admin/subcity_admin) sees the log but cannot act. */
  canAct: boolean;
}) {
  const [actions, setActions] = useState(initialActions);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [saving, startSave] = useTransition();

  const active = status === 'awaiting_owner' || status === 'awaiting_tenant' || status === 'ghost';
  const ownersTurn = status === 'awaiting_owner';

  const record = (type: OfferAdvisorActionType) =>
    startSave(async () => {
      setError(null);
      const res = await recordAdvisorAction({ offerId, type, note: note.trim() || undefined });
      if (res.error) { setError(res.error.message); return; }
      if (res.data) setActions((prev) => [res.data as OfferAdvisorActionView, ...prev]);
      setNote('');
    });

  return (
    <div className="space-y-4">
      {(ghostAt || listerTask) && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-4 space-y-2">
          <div className="flex items-center gap-2 text-amber-700 dark:text-amber-400 font-medium text-sm">
            <Ghost className="h-4 w-4" /> Chase state
          </div>
          {ghostAt && (
            <p className="text-sm text-muted-foreground">
              Ghosted since {fmt(ghostAt)} — the platform is chasing the awaited party; log outreach below to keep the record current.
            </p>
          )}
          {listerTask && (
            <div className="flex flex-wrap items-center gap-2 text-sm">
              <Badge variant={listerTask.overdue ? 'destructive' : 'outline'} className="gap-1">
                <AlertTriangle className="h-3 w-3" /> Lister chase {listerTask.overdue ? 'overdue' : 'open'}
              </Badge>
              <span className="text-muted-foreground">
                {listerTask.attempt_count} attempt{listerTask.attempt_count === 1 ? '' : 's'} · SLA due {fmt(listerTask.sla_due_at)}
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
            placeholder="Optional internal note (staff-only, never shown to the tenant or owner)…"
            maxLength={500}
            rows={3}
            disabled={!active}
          />
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" disabled={saving || !active} onClick={() => record('owner_outreach_logged')}>
              <PhoneCall className="h-4 w-4" /> Log outreach
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={saving || !ownersTurn}
              title={ownersTurn ? undefined : "It's not the owner's turn — nothing to nudge them about."}
              onClick={() => record('owner_nudged')}
            >
              <Bell className="h-4 w-4" /> Nudge owner
            </Button>
            <Button variant="outline" size="sm" disabled={saving || !active || !note.trim()} onClick={() => record('note')}>
              <StickyNote className="h-4 w-4" /> Add note
            </Button>
            {saving ? <Loader2 className="h-4 w-4 animate-spin self-center text-muted-foreground" /> : null}
          </div>
          {!active && (
            <p className="text-xs text-muted-foreground">This offer is no longer active — no further advisor action is possible.</p>
          )}
          {error ? <p className="text-sm text-destructive">{error}</p> : null}
        </div>
      )}

      <div>
        <h3 className="text-xs font-medium text-muted-foreground mb-2 uppercase tracking-wide">Staff activity</h3>
        {actions.length > 0 ? (
          <ul className="space-y-3">
            {actions.map((a) => {
              const Icon = ACTION_ICON[a.type];
              return (
                <li key={a.id} className="flex gap-2 text-sm">
                  <Icon className="h-4 w-4 mt-0.5 shrink-0 text-muted-foreground" />
                  <div className="min-w-0">
                    <div className="flex items-baseline gap-2 flex-wrap">
                      <span className="font-medium">{ACTION_LABEL[a.type]}</span>
                      <span className="text-xs text-muted-foreground">{timeAgo(a.created_at)}</span>
                    </div>
                    {a.note ? <p className="text-muted-foreground break-words">{a.note}</p> : null}
                    {a.advisor_name ? <p className="text-xs text-muted-foreground">by {a.advisor_name}</p> : null}
                  </div>
                </li>
              );
            })}
          </ul>
        ) : (
          <p className="text-sm text-muted-foreground">No advisor activity yet.</p>
        )}
      </div>
    </div>
  );
}
