'use client';

import { useEffect, useState, useTransition } from 'react';
import { useTranslations } from 'next-intl';
import { Loader2 } from 'lucide-react';
import { listViewingsAction, requestViewingAction } from '@Gezalink/api/modules/engagement/actions';
import type { ViewingView } from '@Gezalink/api/modules/engagement';
import { validateViewingSlots, VIEWING_LIMITS } from '@Gezalink/core-sdk/viewings';
import { Link } from '@/i18n/navigation';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button, buttonVariants } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { useGatedAction } from '@/hooks/use-gated-action';
import { viewingsEnabledAction } from '@/lib/flag-actions';
import { cn } from '@/lib/utils';
import { slotsFromRows, viewingErrorKey, type PickerRow } from '@/lib/viewings';
import { SlotPicker } from './slot-picker';
import { ViewingCard } from './viewing-card';

/**
 * "Request a viewing" on a listing (S5.3, spec `engagement.md` §3): a button that signs the visitor in first, then a form with one to three
 * times and a note. A visitor who already has an OPEN viewing on this listing sees that viewing instead (a seeker has one per listing), as the
 * live card: its state, its buttons, and, once the lister has confirmed, the exact location and the meeting note. That card is where the
 * exact location surfaces on the listing page; the page itself stays the cached, approximate one.
 *
 * The listing page is cached for guests, so the release flag (`v2_viewings`) and the visitor's own viewing are asked once the page has loaded;
 * the flag off means nothing at all, a guest gets the button and the sign-in modal.
 */
export function ViewingComposer({ listingId, status, className }: { listingId: string; status: string; className?: string }) {
  const t = useTranslations('viewings');
  const gated = useGatedAction();
  const [enabled, setEnabled] = useState(false);
  const [mine, setMine] = useState<ViewingView | null>(null);
  const [open, setOpen] = useState(false);
  const [sent, setSent] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [rows, setRows] = useState<PickerRow[]>([{ date: '', time: '' }]);
  const [note, setNote] = useState('');

  useEffect(() => {
    let alive = true;
    void (async () => {
      try {
        const on = await viewingsEnabledAction();
        if (!alive || !on) return;
        setEnabled(true);
        // a guest has no viewings: the action answers UNAUTHENTICATED and the button stays
        const res = await listViewingsAction({ box: 'made', status: 'open', limit: 100 });
        if (alive && res.data) setMine(res.data.items.find((v) => v.listing.id === listingId) ?? null);
      } catch {
        /* the button stays; the server refuses what it must */
      }
    })();
    return () => {
      alive = false;
    };
  }, [listingId]);

  if (!enabled) return null;
  if (mine) {
    return (
      <div className={cn('space-y-2', className)}>
        <p className="text-sm font-semibold">{t('composer.yours')}</p>
        <ViewingCard viewing={mine} onChange={(next) => setMine(next.status === 'requested' || next.status === 'rescheduled' || next.status === 'confirmed' ? next : null)} />
        <Link href="/viewings" className="block text-sm underline-offset-2 hover:underline">{t('composer.viewAll')}</Link>
      </div>
    );
  }
  if (status !== 'active' && status !== 'under_offer') return null;

  const say = (key: string) => (t.has(key.replace(/^viewings\./, '') as never) ? t(key.replace(/^viewings\./, '') as never) : t('errors.generic'));

  const submit = () => {
    const slots = slotsFromRows(rows);
    if (slots.length !== rows.length) return setProblem(say('viewings.errors.viewing_slots_invalid'));
    const bad = validateViewingSlots(slots, new Date());
    if (bad) return setProblem(say(`viewings.errors.${bad}`));
    setProblem(null);
    start(async () => {
      const res = await requestViewingAction({ listing_id: listingId, slots, note: note.trim() || null });
      if (res.error || !res.data) return setProblem(say(viewingErrorKey(res.error)));
      setMine(res.data.viewing);
      setSent(true);
    });
  };

  const close = () => {
    if (pending) return;
    setOpen(false);
    if (sent) {
      setSent(false);
      setRows([{ date: '', time: '' }]);
      setNote('');
    }
  };

  return (
    <>
      <Button type="button" size="lg" variant="outline" className={cn('w-full', className)} onClick={() => gated(() => { setProblem(null); setOpen(true); }, { reason: t('composer.signIn') })}>
        {t('composer.cta')}
      </Button>
      <Dialog open={open} onOpenChange={(next) => { if (!next) close(); }}>
        <DialogContent closeLabel={t('composer.close')}>
          <DialogHeader>
            <DialogTitle>{t('composer.title')}</DialogTitle>
            <DialogDescription>{sent ? t('composer.sent') : t('composer.intro')}</DialogDescription>
          </DialogHeader>

          {sent ? (
            <DialogFooter>
              <Button variant="outline" size="md" onClick={close}>{t('composer.close')}</Button>
              <Link href="/viewings" className={buttonVariants({ size: 'md' })}>{t('composer.viewViewings')}</Link>
            </DialogFooter>
          ) : (
            <form
              className="space-y-4"
              onSubmit={(e) => {
                e.preventDefault();
                submit();
              }}
            >
              <SlotPicker rows={rows} onChange={setRows} idPrefix="req" />
              <label className="block space-y-1">
                <span className="text-sm font-medium">{t('composer.note')}</span>
                <Textarea rows={3} maxLength={VIEWING_LIMITS.noteMax} className="resize-none" value={note} onChange={(e) => setNote(e.target.value)} />
              </label>
              <p className="text-xs text-muted-foreground">{t('composer.safety')}</p>
              {problem ? (
                <Alert variant="destructive" role="alert">
                  <AlertDescription>{problem}</AlertDescription>
                </Alert>
              ) : null}
              <DialogFooter>
                <Button type="button" variant="outline" size="md" disabled={pending} onClick={close}>{t('composer.close')}</Button>
                <Button type="submit" size="md" disabled={pending || rows.some((r) => !r.date || !r.time)}>
                  {pending ? <Loader2 className="animate-spin" aria-hidden /> : null}
                  {pending ? t('composer.sending') : t('composer.submit')}
                </Button>
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </>
  );
}
