'use client';

import { ListingRefText } from '@/components/listing-ref-text';
import { useState, useTransition } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { CalendarPlus, Loader2, MapPin } from 'lucide-react';
import { toast } from 'sonner';
import {
  cancelViewingAction,
  completeViewingAction,
  confirmViewingAction,
  declineViewingAction,
  markViewingNoShowAction,
  rescheduleViewingAction,
} from '@Gezalink/api/modules/engagement/actions';
import type { ViewingCore, ViewingView } from '@Gezalink/api/modules/engagement';
import { validateViewingSlots, VIEWING_LIMITS } from '@Gezalink/core-sdk/viewings';
import { Link } from '@/i18n/navigation';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button, buttonVariants } from '@/components/ui/button';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { formatSlot, mapsHref, slotsFromRows, VIEWING_STATUS_TONE, viewingErrorKey, type PickerRow } from '@/lib/viewings';
import { SlotPicker } from './slot-picker';

type Mode = 'confirm' | 'decline' | 'reschedule' | 'cancel' | null;
type Card = ViewingCore & Partial<Pick<ViewingView, 'listing' | 'counterpart'>>;
type Result = { data: { viewing: ViewingView } | null; error: { code?: string; message?: string } | null };

const TONE_VARIANT = { info: 'warning', success: 'success', neutral: 'muted', danger: 'deal' } as const;

/**
 * A viewing, as the person looking at it should see it (S5.3, spec `engagement.md` §3). Rendered from the LIVE viewing, so its state and the
 * buttons that apply are the server's (`viewing.can`), never worked out here: the side that did not propose the times confirms one of them,
 * the lister declines, proposes other times or records how it went, either side cancels.
 *
 * THE LOCATION: the exact pin and the lister's meeting note are in the data only once the viewing is confirmed (the server leaves them out
 * before that), so this card cannot show them early; until then it says when they will appear. "Add to calendar" is the `.ics` download.
 *
 * One component for "My viewings", the lister's list, the viewing's own page and (S5.6) the card inside a thread: `listing` and
 * `counterpart` are optional, and the header shows them when they are there.
 */
export function ViewingCard({ viewing: initial, onChange }: { viewing: Card; onChange?: (viewing: ViewingView) => void }) {
  const t = useTranslations('viewings');
  const locale = useLocale();
  const [v, setV] = useState<Card>(initial);
  const [mode, setMode] = useState<Mode>(null);
  const [pick, setPick] = useState('');
  const [note, setNote] = useState('');
  const [meeting, setMeeting] = useState('');
  const [rows, setRows] = useState<PickerRow[]>([{ date: '', time: '' }]);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const say = (key: string) => (t.has(key.replace(/^viewings\./, '') as never) ? t(key.replace(/^viewings\./, '') as never) : t('errors.generic'));
  // the moment the card was drawn: it decides which proposed times are still ahead, and it is fixed for one render pass
  const [now] = useState(() => Date.now());
  const future = v.slots.filter((s) => Date.parse(s.starts_at) > now);
  const open = v.status === 'requested' || v.status === 'rescheduled' || v.status === 'confirmed';
  const lister = v.my_role === 'lister';

  const finish = (res: Result, done: string) => {
    if (res.error || !res.data) return setProblem(say(viewingErrorKey(res.error)));
    setV(res.data.viewing);
    setMode(null);
    setNote('');
    setMeeting('');
    setPick('');
    toast.success(t(`done.${done}` as never));
    onChange?.(res.data.viewing);
  };

  const run = (fn: () => Promise<Result>, done: string) =>
    start(async () => {
      setProblem(null);
      finish(await fn(), done);
    });

  const sendReschedule = () => {
    const slots = slotsFromRows(rows);
    if (slots.length !== rows.length) return setProblem(say('viewings.errors.viewing_slots_invalid'));
    const bad = validateViewingSlots(slots, new Date());
    if (bad) return setProblem(say(`viewings.errors.${bad}`));
    run(() => rescheduleViewingAction({ id: v.id, slots, meeting_note: meeting.trim() || null, note: note.trim() || null }), 'rescheduled');
  };

  const turn = open && v.status !== 'confirmed' ? (v.awaiting_me ? t('turn.yours') : t('turn.theirs', { name: v.counterpart?.name ?? '' })) : null;
  const shown = v.status === 'confirmed' || v.status === 'completed';
  const calendar = v.status === 'confirmed' && v.confirmed_slot;

  return (
    <article className="rounded-2xl border border-border bg-card p-4 shadow-sm sm:p-5" aria-label={t('card.label', { status: t(`status.${v.status}` as never) })}>
      <header className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          {v.listing ? (
            <Link href={`/listings/${v.listing.id}`} className="block truncate text-sm font-semibold hover:underline">
              {v.listing.title}
            </Link>
          ) : null}
          <ListingRefText value={v.listing?.reference_number} />
          {v.counterpart ? <p className="text-xs text-muted-foreground">{t('card.withName', { name: v.counterpart.name })}</p> : null}
        </div>
        <Badge variant={TONE_VARIANT[VIEWING_STATUS_TONE[v.status]]}>{t(`status.${v.status}` as never)}</Badge>
      </header>

      {v.confirmed_slot ? (
        <p className="mt-3 text-xl font-bold tracking-tight">{formatSlot(v.confirmed_slot, locale)}</p>
      ) : open ? (
        <div className="mt-3">
          <p className="text-xs text-muted-foreground">{t(v.awaiting_me ? 'card.proposedByThem' : 'card.proposedByMe')}</p>
          <ul className="mt-1 space-y-1 text-sm font-medium">
            {v.slots.map((s) => (
              <li key={s.starts_at} className={cn(Date.parse(s.starts_at) <= now && 'text-muted-foreground line-through')}>{formatSlot(s, locale)}</li>
            ))}
          </ul>
        </div>
      ) : null}

      {v.seeker_note ? <p className="mt-3 whitespace-pre-line text-sm text-muted-foreground">{t('card.note', { note: v.seeker_note })}</p> : null}
      {v.decline_reason && v.status === 'declined' ? <p className="mt-2 text-sm text-muted-foreground">{t('card.reason', { reason: v.decline_reason })}</p> : null}
      {v.cancel_reason && v.status === 'cancelled' && !/^[a-z_]+$/.test(v.cancel_reason) ? (
        <p className="mt-2 text-sm text-muted-foreground">{t('card.reason', { reason: v.cancel_reason })}</p>
      ) : null}
      {v.cancel_reason === 'listing_unavailable' ? <p className="mt-2 text-sm text-muted-foreground">{t('card.listingGone')}</p> : null}
      {turn ? <p className="mt-2 text-xs"><span className={v.awaiting_me ? 'font-semibold text-foreground' : 'text-muted-foreground'}>{turn}</span></p> : null}

      {shown && v.location ? (
        <section className="mt-4 space-y-2 rounded-xl border border-border bg-muted/40 p-3" aria-label={t('location.title')}>
          <p className="flex items-center gap-2 text-sm font-semibold">
            <MapPin className="size-4" aria-hidden />
            {t('location.title')}
          </p>
          <p className="text-sm">{v.location.area}</p>
          <a className="text-sm font-medium underline-offset-2 hover:underline" href={mapsHref(v.location.lat, v.location.lng)} target="_blank" rel="noopener noreferrer">
            {t('location.open')}
          </a>
          {v.meeting_note ? <p className="whitespace-pre-line text-sm text-muted-foreground">{t('location.meetingNote', { note: v.meeting_note })}</p> : null}
        </section>
      ) : open && !lister ? (
        <p className="mt-3 text-xs text-muted-foreground">{t('location.hidden')}</p>
      ) : null}
      {lister && v.meeting_note && !shown && open ? <p className="mt-2 text-xs text-muted-foreground">{t('location.meetingNote', { note: v.meeting_note })}</p> : null}

      {calendar ? (
        <a className={cn(buttonVariants({ variant: 'outline', size: 'md' }), 'mt-3')} href={`/api/viewings/${v.id}/calendar`} download>
          <CalendarPlus aria-hidden />
          {t('actions.addToCalendar')}
        </a>
      ) : null}

      {problem ? (
        <Alert variant="destructive" role="alert" className="mt-3">
          <AlertDescription>{problem}</AlertDescription>
        </Alert>
      ) : null}

      {mode === 'confirm' ? (
        <Panel>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">{t('actions.pickOne')}</legend>
            {future.map((s) => (
              <label key={s.starts_at} className="flex items-center gap-2 text-sm">
                <input type="radio" name={`slot-${v.id}`} value={s.starts_at} checked={pick === s.starts_at} onChange={() => setPick(s.starts_at)} />
                {formatSlot(s, locale)}
              </label>
            ))}
          </fieldset>
          {lister ? (
            <label className="block space-y-1">
              <span className="text-sm font-medium">{t('actions.meetingNote')}</span>
              <Textarea value={meeting} rows={2} maxLength={VIEWING_LIMITS.meetingNoteMax} className="resize-none" onChange={(e) => setMeeting(e.target.value)} />
              <span className="block text-xs text-muted-foreground">{t('actions.meetingNoteHelp')}</span>
            </label>
          ) : null}
          <Row>
            <Button size="md" disabled={pending || !pick} onClick={() => run(() => confirmViewingAction({ id: v.id, starts_at: pick, meeting_note: lister ? meeting.trim() || null : null }), 'confirmed')}>
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
              {t('actions.confirm')}
            </Button>
            <Button size="md" variant="outline" disabled={pending} onClick={() => setMode(null)}>{t('actions.back')}</Button>
          </Row>
        </Panel>
      ) : null}

      {mode === 'decline' || mode === 'cancel' ? (
        <Panel>
          <label className="block space-y-1">
            <span className="text-sm font-medium">{t('actions.reasonOptional')}</span>
            <Textarea value={note} rows={2} maxLength={VIEWING_LIMITS.reasonMax} className="resize-none" onChange={(e) => setNote(e.target.value)} />
          </label>
          <Row>
            <Button
              size="md"
              variant="destructive"
              disabled={pending}
              onClick={() =>
                run(
                  () => (mode === 'decline' ? declineViewingAction({ id: v.id, reason: note.trim() || null }) : cancelViewingAction({ id: v.id, reason: note.trim() || null })),
                  mode === 'decline' ? 'declined' : 'cancelled',
                )
              }
            >
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
              {t(mode === 'decline' ? 'actions.confirmDecline' : 'actions.confirmCancel')}
            </Button>
            <Button size="md" variant="outline" disabled={pending} onClick={() => setMode(null)}>{t('actions.back')}</Button>
          </Row>
        </Panel>
      ) : null}

      {mode === 'reschedule' ? (
        <Panel>
          <SlotPicker rows={rows} onChange={setRows} idPrefix={`re-${v.id}`} />
          <label className="block space-y-1">
            <span className="text-sm font-medium">{t('actions.meetingNote')}</span>
            <Textarea value={meeting} rows={2} maxLength={VIEWING_LIMITS.meetingNoteMax} className="resize-none" onChange={(e) => setMeeting(e.target.value)} />
          </label>
          <label className="block space-y-1">
            <span className="text-sm font-medium">{t('actions.noteOptional')}</span>
            <Textarea value={note} rows={2} maxLength={VIEWING_LIMITS.noteMax} className="resize-none" onChange={(e) => setNote(e.target.value)} />
          </label>
          <Row>
            <Button size="md" disabled={pending} onClick={sendReschedule}>
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
              {t('actions.sendTimes')}
            </Button>
            <Button size="md" variant="outline" disabled={pending} onClick={() => setMode(null)}>{t('actions.back')}</Button>
          </Row>
        </Panel>
      ) : null}

      {mode === null && (v.can.confirm || v.can.decline || v.can.reschedule || v.can.cancel || v.can.complete || v.can.no_show) ? (
        <div className="mt-4 flex flex-wrap gap-2">
          {v.can.confirm ? <Button size="md" onClick={() => { setProblem(null); setPick(future.length === 1 ? future[0]!.starts_at : ''); setMode('confirm'); }}>{t('actions.confirm')}</Button> : null}
          {v.can.complete ? (
            <Button size="md" disabled={pending} onClick={() => run(() => completeViewingAction({ id: v.id }), 'completed')}>
              {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
              {t('actions.complete')}
            </Button>
          ) : null}
          {v.can.no_show ? (
            <Button size="md" variant="outline" disabled={pending} onClick={() => run(() => markViewingNoShowAction({ id: v.id }), 'noShow')}>
              {t('actions.noShow')}
            </Button>
          ) : null}
          {v.can.reschedule ? <Button size="md" variant="outline" onClick={() => { setProblem(null); setRows([{ date: '', time: '' }]); setMode('reschedule'); }}>{t('actions.reschedule')}</Button> : null}
          {v.can.decline ? <Button size="md" variant="outline" onClick={() => { setProblem(null); setNote(''); setMode('decline'); }}>{t('actions.decline')}</Button> : null}
          {v.can.cancel ? <Button size="md" variant="ghost" onClick={() => { setProblem(null); setNote(''); setMode('cancel'); }}>{t('actions.cancel')}</Button> : null}
        </div>
      ) : null}
    </article>
  );
}

function Panel({ children }: { children: React.ReactNode }) {
  return <div className="mt-4 space-y-3 rounded-xl border border-border bg-muted/40 p-4">{children}</div>;
}

function Row({ children }: { children: React.ReactNode }) {
  return <div className="flex flex-wrap gap-2">{children}</div>;
}
