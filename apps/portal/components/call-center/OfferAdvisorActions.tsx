'use client';

import { useState, useTransition } from 'react';
import {
  getOfferAdvisorActions,
  recordAdvisorAction,
  type OfferAdvisorActionView,
  type OfferAdvisorActionType,
} from '@Gezalink/api';
import { Button } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import {
  Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog';
import { PhoneCall, Bell, StickyNote, Loader2, History } from 'lucide-react';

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

/**
 * Advisor action affordances on one managed offer (P3 — "advisor nudges, owner
 * decides"). Never touches the offer's terms/status; it logs outreach, nudges the
 * owner (only while it's their turn), and records internal notes, then shows the
 * append-only log. The action set is disabled once the offer leaves an active
 * `awaiting_*` state.
 */
export function OfferAdvisorActions({ offerId, status }: { offerId: string; status: string }) {
  const [open, setOpen] = useState(false);
  const [actions, setActions] = useState<OfferAdvisorActionView[] | null>(null);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, startLoad] = useTransition();
  const [saving, startSave] = useTransition();

  const active = status === 'awaiting_owner' || status === 'awaiting_tenant' || status === 'ghost';
  const ownersTurn = status === 'awaiting_owner';

  const load = () =>
    startLoad(async () => {
      const res = await getOfferAdvisorActions(offerId);
      if (res.error) { setError(res.error.message); return; }
      setActions(res.data ?? []);
    });

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    setError(null);
    if (next && actions === null) load();
  };

  const record = (type: OfferAdvisorActionType) =>
    startSave(async () => {
      setError(null);
      const res = await recordAdvisorAction({ offerId, type, note: note.trim() || undefined });
      if (res.error) { setError(res.error.message); return; }
      setActions((prev) => (res.data ? [res.data, ...(prev ?? [])] : prev));
      setNote('');
    });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogTrigger
        render={<Button variant="outline" size="sm" onClick={(e) => e.stopPropagation()} />}
      >
        Advise
      </DialogTrigger>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Advise on this offer</DialogTitle>
          <DialogDescription>
            Chase the owner and keep a record. You represent the buyer — the owner still decides the terms.
          </DialogDescription>
        </DialogHeader>

        {active ? (
          <div className="space-y-3">
            <Textarea
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Optional internal note (staff-only, never shown to the tenant or owner)…"
              maxLength={500}
              rows={3}
            />
            <div className="flex flex-wrap gap-2">
              <Button variant="outline" size="sm" disabled={saving} onClick={() => record('owner_outreach_logged')}>
                <PhoneCall className="h-4 w-4" /> Log outreach
              </Button>
              <Button
                variant="outline"
                size="sm"
                disabled={saving || !ownersTurn}
                title={ownersTurn ? undefined : "It's the buyer's turn — nothing to nudge the owner about."}
                onClick={() => record('owner_nudged')}
              >
                <Bell className="h-4 w-4" /> Nudge owner
              </Button>
              <Button variant="outline" size="sm" disabled={saving || !note.trim()} onClick={() => record('note')}>
                <StickyNote className="h-4 w-4" /> Add note
              </Button>
              {saving ? <Loader2 className="h-4 w-4 animate-spin self-center text-muted-foreground" /> : null}
            </div>
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">
            This offer is no longer active — no further advisor action is possible. The log below is read-only.
          </p>
        )}

        {error ? <p className="text-sm text-destructive">{error}</p> : null}

        <div className="border-t pt-3">
          <div className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground mb-2">
            <History className="h-3.5 w-3.5" /> Activity
          </div>
          {loading ? (
            <div className="flex justify-center py-4"><Loader2 className="h-4 w-4 animate-spin text-muted-foreground" /></div>
          ) : actions && actions.length > 0 ? (
            <ul className="space-y-2 max-h-56 overflow-y-auto">
              {actions.map((a) => {
                const Icon = ACTION_ICON[a.type];
                return (
                  <li key={a.id} className="flex gap-2 text-sm">
                    <Icon className="h-4 w-4 mt-0.5 shrink-0 text-muted-foreground" />
                    <div className="min-w-0">
                      <div className="flex items-baseline gap-2">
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
            <p className="text-sm text-muted-foreground py-2">No advisor activity yet.</p>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
