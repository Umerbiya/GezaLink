'use client';

import { Suspense, useId, useState, useTransition } from 'react';
import { useTranslations } from 'next-intl';
import { useSearchParams } from 'next/navigation';
import { Check, Search } from 'lucide-react';
import { submitFindMe } from '@Gezalink/api/public/inquiries';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { PHONE_PLACEHOLDER } from '@/lib/site-config';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Field, FieldGroup, FieldLabel } from '@/components/ui/field';
import { Input } from '@/components/ui/input';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Skeleton } from '@/components/ui/skeleton';
import { Textarea } from '@/components/ui/textarea';
import { findMeErrorKey } from '@/lib/find-me-errors';
import { parseSearchFilters } from '@/lib/search-params';
import { useMediaQuery } from '@/lib/use-media-query';
import type { SearchFilters } from '@/lib/marketplace-types';

/**
 * "Have us find it for you" (Phase 4 — third-order review §10 / §17 Phase 4).
 *
 * WHY THIS IS A FORM AND NOT A CHECKBOX on the saved search. Three of the facts
 * the call center needs to act — how to reach you, when you need to move, and how
 * many people — are not search filters and appear in no filter shape. The filters
 * supply the property requirement; this form supplies the rest. Both are extracted
 * into typed columns at submit time, never parsed out of the filter JSON later.
 *
 * A dialog from `md`, a bottom sheet below it: a thumb-reachable form on a phone, and focus is
 * trapped and restored either way (the previous hand-rolled overlay did neither).
 */
export function FindMeDialog({
  filters,
  savedSearchId,
  trigger,
  triggerStyle = 'button',
}: {
  filters: SearchFilters;
  savedSearchId?: string | null;
  /** Optional custom trigger label; defaults to the standard button copy. */
  trigger?: string;
  /** `link` is the quiet in-flow variant used beside the results count. */
  triggerStyle?: 'button' | 'link';
}) {
  const t = useTranslations('findMe');
  const wide = useMediaQuery('(min-width: 768px)');
  const [open, setOpen] = useState(false);
  // Remounts the form (and so clears it) each time the overlay is reopened.
  const [session, setSession] = useState(0);

  const onOpenChange = (next: boolean) => {
    setOpen(next);
    if (!next) setSession((s) => s + 1);
  };

  const form = <FindMeForm key={session} filters={filters} savedSearchId={savedSearchId} onDone={() => onOpenChange(false)} />;

  return (
    <>
      <Button
        type="button"
        variant={triggerStyle === 'link' ? 'brand-link' : 'outline'}
        size={triggerStyle === 'link' ? 'sm' : 'md'}
        onClick={() => setOpen(true)}
        className={triggerStyle === 'link' ? 'h-auto px-0 py-1' : undefined}
      >
        <Search aria-hidden />
        {trigger ?? t('cta')}
      </Button>

      {wide ? (
        <Dialog open={open} onOpenChange={onOpenChange}>
          <DialogContent closeLabel={t('close')} className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{t('title')}</DialogTitle>
              <DialogDescription>{t('subtitle')}</DialogDescription>
            </DialogHeader>
            {form}
          </DialogContent>
        </Dialog>
      ) : (
        <Sheet open={open} onOpenChange={onOpenChange}>
          <SheetContent side="bottom" closeLabel={t('close')} className="max-h-[92dvh] gap-0 overflow-y-auto rounded-t-2xl">
            <SheetHeader>
              <SheetTitle>{t('title')}</SheetTitle>
              <SheetDescription>{t('subtitle')}</SheetDescription>
            </SheetHeader>
            <div className="px-4 pb-[max(1rem,env(safe-area-inset-bottom))]">{form}</div>
          </SheetContent>
        </Sheet>
      )}
    </>
  );
}

function FindMeForm({
  filters,
  savedSearchId,
  onDone,
}: {
  filters: SearchFilters;
  savedSearchId?: string | null;
  onDone: () => void;
}) {
  const t = useTranslations('findMe');
  const ids = useId();
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [occupants, setOccupants] = useState('');
  const [moveIn, setMoveIn] = useState('');
  const [notes, setNotes] = useState('');

  const submit = () =>
    startTransition(async () => {
      setError(null);
      try {
        const res = await submitFindMe({
          filters,
          // Only a real DB id is worth sending: a guest's saved search lives in
          // localStorage and has no server row to point at.
          savedSearchId: savedSearchId && /^[0-9a-f-]{36}$/i.test(savedSearchId) ? savedSearchId : null,
          name: name.trim() || null,
          phone: phone.trim() || null,
          occupantCount: occupants ? Number(occupants) : null,
          moveInFrom: moveIn || null,
          notes: notes.trim() || null,
          // No deviceId on web: this app has no device-id concept (recordContactInquiry
          // is called without one too), so the per-device velocity guard is mobile-only
          // and the IP rate limit is what protects this path.
        });
        if (res.error) {
          setError(t(`errors.${findMeErrorKey(res.error)}`));
          return;
        }
        setDone(true);
      } catch {
        setError(t('errors.generic'));
      }
    });

  if (done) {
    return (
      <div className="py-6 text-center" role="status">
        <Check className="mx-auto size-10 text-brand-text" aria-hidden />
        <p className="mt-3 font-medium">{t('successTitle')}</p>
        <p className="mt-1 text-sm text-muted-foreground">{t('successBody')}</p>
        <Button type="button" size="touch" className="mt-5 w-full" onClick={onDone}>
          {t('done')}
        </Button>
      </div>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
      className="mt-1"
    >
      <FieldGroup className="gap-4">
        <Field>
          <FieldLabel htmlFor={`${ids}-name`}>{t('name')}</FieldLabel>
          <Input id={`${ids}-name`} controlSize="md" autoComplete="name" value={name} onChange={(e) => setName(e.target.value)} />
        </Field>

        {/* The one required field: a brief nobody can be rung back about is unworkable. */}
        <Field>
          <FieldLabel htmlFor={`${ids}-phone`}>
            {t('phone')}
            <span className="text-destructive" aria-hidden> *</span>
          </FieldLabel>
          <Input
            id={`${ids}-phone`}
            controlSize="md"
            inputMode="tel"
            autoComplete="tel"
            required
            placeholder={PHONE_PLACEHOLDER}
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
          />
        </Field>

        <div className="grid grid-cols-2 gap-3">
          <Field>
            <FieldLabel htmlFor={`${ids}-occupants`}>{t('occupants')}</FieldLabel>
            <Input
              id={`${ids}-occupants`}
              controlSize="md"
              inputMode="numeric"
              value={occupants}
              onChange={(e) => setOccupants(e.target.value.replace(/\D/g, ''))}
            />
          </Field>
          <Field>
            <FieldLabel htmlFor={`${ids}-move-in`}>{t('moveIn')}</FieldLabel>
            <Input id={`${ids}-move-in`} controlSize="md" type="date" value={moveIn} onChange={(e) => setMoveIn(e.target.value)} />
          </Field>
        </div>

        <Field>
          <FieldLabel htmlFor={`${ids}-notes`}>{t('notes')}</FieldLabel>
          <Textarea
            id={`${ids}-notes`}
            rows={3}
            placeholder={t('notesPlaceholder')}
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
          />
        </Field>

        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}

        <Button type="submit" size="touch" className="w-full" disabled={pending || !phone.trim()}>
          {pending ? t('submitting') : t('submit')}
        </Button>
        <p className="text-center text-xs text-muted-foreground">{t('privacy')}</p>
      </FieldGroup>
    </form>
  );
}

/**
 * Toolbar/empty-state variant: takes the requirement from the CURRENT search
 * instead of a stored one, so the natural moment to ask — having just searched
 * and found nothing — is one click away. Mirrors SaveSearchButton's shape, which
 * reads the same params for the passive counterpart.
 */
function FindMeSearchButtonInner({ trigger, triggerStyle }: { trigger?: string; triggerStyle?: 'button' | 'link' }) {
  const searchParams = useSearchParams();
  return <FindMeDialog filters={parseSearchFilters(searchParams)} trigger={trigger} triggerStyle={triggerStyle} />;
}

export function FindMeSearchButton({ trigger, triggerStyle }: { trigger?: string; triggerStyle?: 'button' | 'link' }) {
  return (
    <Suspense fallback={<Skeleton className="h-10 w-32 rounded-lg" />}>
      <FindMeSearchButtonInner trigger={trigger} triggerStyle={triggerStyle} />
    </Suspense>
  );
}
