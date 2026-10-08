'use client';

import { AlertTriangle, Camera, CheckCircle2, Circle, FileSignature, Gavel, Loader2, Lock } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition } from 'react';
import { markOwnerSigned, markTenantSigned, saveAgreementDraft, uploadAgreementPhoto } from '@Gezalink/api';
import type { AgreementWorkspaceView } from '@Gezalink/api/actions/agreements';
import { fieldsLocked, stepFor } from '@Gezalink/api/domain/agreement-steps';

import { describeError, formatEtb } from '@/components/intake/intake-meta';
import { Lightbox } from '@/components/schedule/field-ui';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import {
  AGREEMENT_STATUS_LABEL,
  CAPTURE_STEPS,
  CODE_STATUS_LABEL,
  cleanAmount,
  EMPTY_DRAFT,
  isFilled,
  newClientDraftId,
  normalizeSerial,
  photoProblem,
  stepProgress,
  validateDraft,
  type DraftFields,
} from './agreement-meta';

function getPosition(): Promise<{ lat: number; lng: number } | null> {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => resolve(null),
      { timeout: 6000 },
    );
  });
}

function Stepper({ progress }: { progress: number }) {
  return (
    <ol className="grid grid-cols-4 gap-1.5">
      {CAPTURE_STEPS.map((s, i) => {
        const done = progress > i;
        const current = progress === i;
        return (
          <li key={s.key} className="flex flex-col items-center gap-1 text-center">
            {done ? (
              <CheckCircle2 className="h-5 w-5 text-emerald-600" />
            ) : (
              <Circle className={cn('h-5 w-5', current ? 'text-primary' : 'text-muted-foreground/50')} />
            )}
            <span className={cn('text-[11px] leading-tight', done || current ? 'font-medium text-foreground' : 'text-muted-foreground')}>
              {s.label}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function Field({
  label, error, children,
}: { label: string; error?: string; children: React.ReactNode }) {
  return (
    <label className="block space-y-1">
      <span className="text-sm font-medium text-foreground">{label}</span>
      {children}
      {error ? <span className="block text-xs text-destructive">{error}</span> : null}
    </label>
  );
}

/**
 * Agreement capture (stage-3.md Phase 3.5, decision D10), at phone width: the same
 * stage order as partner-app — `draft → filled → tenant_signed → owner_signed →
 * photo_uploaded` — one step on screen at a time.
 *
 * What is offered comes from `workspace.access`, which is the permission matrix
 * judged against this offer and agreement: the capturer who started it takes the
 * details and the tenant's signature, the owner's signature and the photo may also
 * come from the deal's designated closer, and `super_admin` and intake agents get a
 * read-only view. This is the screen's gate; each action is authorized again in SQL
 * (`_require_agreement_capturer`), so a stale button fails with a code, never succeeds.
 *
 * Two things are worth saying out loud on the screen, because each is irreversible:
 * saving all five contact-and-amount fields records the instant contact was
 * exchanged (GezaLink's anti-leakage protection ends there), and the tenant's
 * signature takes the 72-hour hard reserve on the listing.
 *
 * The details are locked from the tenant's signature on. The photo step takes the
 * camera image **and** the serial typed from the printed form; the server binds the
 * code and refuses one allocated to someone else (`wrong_owner`).
 */
export function AgreementCapture({ workspace }: { workspace: AgreementWorkspaceView }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const { offer, agreement, access } = workspace;
  const status = agreement?.status ?? null;
  const step = stepFor(status);
  const locked = fieldsLocked(status);
  const progress = stepProgress(status);

  // The idempotency key for a draft that does not exist yet; an edit uses the draft's own.
  const [newDraftId] = useState(newClientDraftId);

  const [fields, setFields] = useState<DraftFields>(() =>
    agreement
      ? {
          ownerName: agreement.ownerName ?? '',
          ownerPhone: agreement.ownerPhone ?? '',
          tenantName: agreement.tenantName ?? '',
          tenantPhone: agreement.tenantPhone ?? '',
          agreedAmount: agreement.agreedAmount ?? '',
          leasePeriodMonths: agreement.leasePeriodMonths?.toString() ?? '',
          otherTerms: agreement.otherTerms ?? '',
        }
      : {
          ...EMPTY_DRAFT,
          ownerName: offer.ownerName ?? '',
          ownerPhone: offer.ownerPhone ?? '',
          tenantName: offer.customer.name ?? '',
          agreedAmount: offer.amount,
        },
  );
  const errors = validateDraft(fields);
  const hasErrors = Object.keys(errors).length > 0;
  const filled = isFilled(fields);
  const alreadyFilled = status === 'filled';
  const set = (k: keyof DraftFields) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
    setFields((f) => ({ ...f, [k]: e.target.value }));

  const [serial, setSerial] = useState('');
  const [file, setFile] = useState<File | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const photoError = file ? photoProblem(file) : null;

  const done = (after?: () => void) => {
    after?.();
    router.refresh();
  };

  const save = () => {
    setError(null);
    startTransition(async () => {
      const pos = await getPosition();
      const res = await saveAgreementDraft({
        clientDraftId: agreement?.clientDraftId ?? newDraftId,
        offerId: offer.id,
        ownerName: fields.ownerName.trim() || null,
        ownerPhone: fields.ownerPhone.trim() || null,
        tenantName: fields.tenantName.trim() || null,
        tenantPhone: fields.tenantPhone.trim() || null,
        agreedAmount: cleanAmount(fields.agreedAmount),
        leasePeriodMonths: fields.leasePeriodMonths.trim() ? Number(fields.leasePeriodMonths) : null,
        otherTerms: fields.otherTerms.trim() || null,
        deviceFilledAt: new Date().toISOString(),
        fillLat: pos?.lat ?? null,
        fillLng: pos?.lng ?? null,
      });
      if (res.error) { setError(describeError(res.error)); return; }
      if (!agreement) router.replace(`/admin/agreements/${res.data.id}`);
      else router.refresh();
    });
  };

  const sign = (which: 'tenant' | 'owner') => {
    if (!agreement) return;
    setError(null);
    startTransition(async () => {
      const at = new Date().toISOString();
      const res = which === 'tenant' ? await markTenantSigned(agreement.id, at) : await markOwnerSigned(agreement.id, at);
      if (res.error) setError(describeError(res.error));
      else done();
    });
  };

  const uploadPhoto = () => {
    if (!agreement || !file) return;
    const problem = photoProblem(file);
    if (problem) { setError(problem); return; }
    if (!serial.trim()) { setError('Type the Agreement Code printed on the form.'); return; }
    setError(null);
    startTransition(async () => {
      const fd = new FormData();
      fd.append('file', file);
      const res = await uploadAgreementPhoto(agreement.id, normalizeSerial(serial), fd);
      if (res.error) setError(describeError(res.error));
      else done(() => { setFile(null); setSerial(''); if (fileRef.current) fileRef.current.value = ''; });
    });
  };

  const readOnly = !access.create && !access.edit && !access.tenantSign && !access.ownerSign && !access.photo;

  return (
    <div className="space-y-4">
      <Card className="space-y-1.5 p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Accepted offer</p>
            <Link href={`/admin/listings/${offer.listing.id}`} className="font-semibold text-foreground hover:underline">
              {offer.listing.title}
            </Link>
            <p className="text-xs text-muted-foreground">{offer.listing.subCity}, {offer.listing.city}</p>
          </div>
          <Badge variant="outline">{status ? AGREEMENT_STATUS_LABEL[status] : 'Not started'}</Badge>
        </div>
        <p className="text-sm text-muted-foreground">
          {offer.customer.name ?? 'Customer'} · {formatEtb(offer.amount)}
          {offer.advisor ? ` · Advisor ${offer.advisor.name}` : ''}
        </p>
        <Link href={`/admin/offers/${offer.id}`} className="text-xs font-medium text-primary hover:underline">View the offer</Link>
      </Card>

      {!workspace.capturable ? (
        <Card className="flex gap-2 border-amber-500/30 bg-amber-500/10 p-3 text-sm text-amber-700 dark:text-amber-400">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <p>
            {workspace.offer.backup
              ? 'A competing offer holds the reserve, so this offer is waiting as a backup. An agreement can only be captured on the accepted offer that is not suspended.'
              : 'This offer is not an accepted offer, so an agreement cannot be captured on it.'}
          </p>
        </Card>
      ) : null}

      <Card className="p-4"><Stepper progress={progress} /></Card>

      {agreement?.filledBy ? (
        <p className="text-xs text-muted-foreground">Captured by {agreement.filledBy.name}.</p>
      ) : null}

      {/* ── Step: details ─────────────────────────────────────────────── */}
      {(step === 'fill' || (step === 'tenant_sign' && access.edit)) && (access.create || access.edit) ? (
        <Card className="space-y-3 p-4">
          <p className="text-sm font-semibold text-foreground">{agreement ? 'Agreement details' : 'Fill the Agreement'}</p>
          <p className="text-xs text-muted-foreground">
            Copy these from the paper form, as the owner and tenant filled it. The details lock once the tenant signs.
          </p>
          <Field label="Owner's name" error={errors.ownerName}>
            <Input value={fields.ownerName} onChange={set('ownerName')} className="h-11" />
          </Field>
          <Field label="Owner's phone" error={errors.ownerPhone}>
            <Input value={fields.ownerPhone} onChange={set('ownerPhone')} inputMode="tel" className="h-11" />
          </Field>
          <Field label="Tenant's name" error={errors.tenantName}>
            <Input value={fields.tenantName} onChange={set('tenantName')} className="h-11" />
          </Field>
          <Field label="Tenant's phone" error={errors.tenantPhone}>
            <Input value={fields.tenantPhone} onChange={set('tenantPhone')} inputMode="tel" className="h-11" />
          </Field>
          <Field label="Agreed amount (ETB)" error={errors.agreedAmount}>
            <Input value={fields.agreedAmount} onChange={set('agreedAmount')} inputMode="decimal" className="h-11" />
          </Field>
          <Field label="Lease period (months)" error={errors.leasePeriodMonths}>
            <Input value={fields.leasePeriodMonths} onChange={set('leasePeriodMonths')} inputMode="numeric" className="h-11" />
          </Field>
          <Field label="Other terms">
            <Textarea value={fields.otherTerms} onChange={set('otherTerms')} rows={3} />
          </Field>
          {filled && !alreadyFilled ? (
            <p className="flex gap-2 rounded-lg bg-muted p-3 text-xs text-muted-foreground">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              Saving with all five contact and amount fields records the moment the parties exchanged contact details.
            </p>
          ) : null}
          <Button className="h-12 w-full" disabled={pending || hasErrors} onClick={save}>
            {pending ? <Loader2 className="h-5 w-5 animate-spin" /> : agreement ? 'Save changes' : 'Save details'}
          </Button>
        </Card>
      ) : null}

      {/* ── Step: tenant signature ────────────────────────────────────── */}
      {step === 'tenant_sign' && access.tenantSign ? (
        <Card className="space-y-3 p-4">
          <p className="text-sm font-semibold text-foreground">Record the tenant&apos;s signature</p>
          <p className="text-xs text-muted-foreground">
            Only after you have watched the tenant sign the paper form. This reserves the listing for 72 hours, and the details lock.
          </p>
          <Button className="h-12 w-full" disabled={pending} onClick={() => sign('tenant')}>
            {pending ? <Loader2 className="h-5 w-5 animate-spin" /> : <><FileSignature className="h-5 w-5" /> The tenant has signed</>}
          </Button>
        </Card>
      ) : null}

      {/* ── Step: owner signature ─────────────────────────────────────── */}
      {step === 'owner_sign' && access.ownerSign ? (
        <Card className="space-y-3 p-4">
          <p className="text-sm font-semibold text-foreground">Record the owner&apos;s signature</p>
          <p className="text-xs text-muted-foreground">The owner often signs later, with the property side. Record it when you have seen it.</p>
          <Button className="h-12 w-full" disabled={pending} onClick={() => sign('owner')}>
            {pending ? <Loader2 className="h-5 w-5 animate-spin" /> : <><FileSignature className="h-5 w-5" /> The owner has signed</>}
          </Button>
        </Card>
      ) : null}

      {/* ── Step: photo + code ────────────────────────────────────────── */}
      {step === 'photo' && access.photo ? (
        <Card className="space-y-3 p-4">
          <p className="text-sm font-semibold text-foreground">Photograph the signed form</p>
          <p className="text-xs text-muted-foreground">
            Take a clear photo of the fully signed form with its code visible, then type the code printed on it. It binds
            that numbered form to this deal.
          </p>
          <input
            ref={fileRef}
            type="file"
            accept="image/jpeg,image/png"
            capture="environment"
            className="hidden"
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          />
          <Button type="button" variant="outline" className="h-12 w-full" onClick={() => fileRef.current?.click()}>
            <Camera className="h-5 w-5" /> {file ? 'Retake / choose another' : 'Take or choose a photo'}
          </Button>
          {file ? (
            <p className={cn('text-xs', photoError ? 'text-destructive' : 'text-muted-foreground')}>
              {photoError ?? `${file.name} · ${(file.size / 1024 / 1024).toFixed(1)} MB`}
            </p>
          ) : null}
          <Field label="Agreement Code on the form">
            <Input
              value={serial}
              onChange={(e) => setSerial(e.target.value)}
              placeholder="e.g. GZ-2026-000123"
              autoCapitalize="characters"
              className="h-11 font-mono"
            />
          </Field>
          {workspace.myFreeCodes.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              <span className="w-full text-xs text-muted-foreground">Forms you hold (tap to fill in):</span>
              {workspace.myFreeCodes.slice(0, 8).map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => setSerial(c.serial)}
                  className="rounded-full border border-border px-2.5 py-1 font-mono text-xs hover:bg-muted"
                >
                  {c.serial}
                </button>
              ))}
            </div>
          ) : null}
          <Button className="h-12 w-full" disabled={pending || !file || !!photoError || !serial.trim()} onClick={uploadPhoto}>
            {pending ? <Loader2 className="h-5 w-5 animate-spin" /> : 'Upload photo and bind code'}
          </Button>
        </Card>
      ) : null}

      {/* ── Done ──────────────────────────────────────────────────────── */}
      {step === 'done' && agreement ? (
        <Card className="space-y-3 p-4">
          <div className="flex items-center gap-2">
            <CheckCircle2 className="h-5 w-5 text-emerald-600" />
            <p className="font-semibold text-foreground">
              {agreement.transactionId ? 'Deal closed' : 'Form photographed — waiting for the closer'}
            </p>
          </div>
          {agreement.code ? (
            <p className="text-sm text-muted-foreground">
              Code <span className="font-mono font-medium text-foreground">{agreement.code.serial}</span> ·{' '}
              {CODE_STATUS_LABEL[agreement.code.status] ?? agreement.code.status}
            </p>
          ) : null}
          {agreement.photoUrl ? <Lightbox images={[agreement.photoUrl]} labels={['Signed agreement']} /> : null}
          {workspace.viewerIsCloser && !agreement.transactionId ? (
            <Link href={`/admin/listings/${offer.listing.id}/close?offerId=${offer.id}`}>
              <Button className="h-12 w-full"><Gavel className="h-5 w-5" /> Close the deal</Button>
            </Link>
          ) : !agreement.transactionId ? (
            <p className="text-xs text-muted-foreground">
              The deal&apos;s closer reads the code off the form and closes it. Nothing more is needed from you.
            </p>
          ) : null}
        </Card>
      ) : null}

      {/* ── Read-only ─────────────────────────────────────────────────── */}
      {readOnly && step !== 'done' ? (
        <Card className="space-y-2 p-4">
          <p className="flex items-center gap-1.5 text-sm font-semibold text-foreground">
            <Lock className="h-4 w-4" /> Read-only
          </p>
          <p className="text-sm text-muted-foreground">
            {agreement?.filledBy
              ? `${agreement.filledBy.name} captured this agreement, so only they${step === 'owner_sign' || step === 'photo' ? ' or the deal’s closer' : ''} can record the next step.`
              : 'Only a capturer of this offer can start the agreement: the requirement’s advisor, the executor of the completed showing, or the deal’s closer.'}
          </p>
          {agreement ? (
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1 pt-1 text-sm">
              <dt className="text-muted-foreground">Owner</dt><dd>{agreement.ownerName ?? '—'}</dd>
              <dt className="text-muted-foreground">Tenant</dt><dd>{agreement.tenantName ?? '—'}</dd>
              <dt className="text-muted-foreground">Agreed</dt><dd>{formatEtb(agreement.agreedAmount)}</dd>
            </dl>
          ) : null}
        </Card>
      ) : null}

      {locked && agreement && step !== 'done' && !readOnly ? (
        <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
          <Lock className="h-3.5 w-3.5" /> The details are locked — the tenant has signed.
        </p>
      ) : null}

      {error ? <p className="text-sm text-destructive">{error}</p> : null}
    </div>
  );
}
