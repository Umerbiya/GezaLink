'use client';

/**
 * The member's verification page (dec-23 3.2): where each check stands, why one was turned down, when an approval ends, and the
 * form for an ID (an individual) or a trade licence (an agency). Each file goes up on its own through the server into the private
 * bucket, then the submission names the keys. Nothing here shows a document again, and nothing here grants a badge.
 */

import { useState, useTransition } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { CheckCircle2, CircleDashed, Clock, XCircle } from 'lucide-react';
import { submitVerificationAction, uploadEvidenceAction } from '@Gezalink/api/modules/identity/actions';
import { Link, useRouter } from '@/i18n/navigation';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  canSubmit, canSubmitKind, DOCUMENT_TYPES, EVIDENCE_ACCEPT, EVIDENCE_LIMITS, MAX_EVIDENCE_BYTES, SUBMITTABLE_KINDS, validateVerification,
  type SubmittableKind, type VerificationField, type VerificationFieldError, type VerificationForm,
} from '@/lib/verification';

interface Item {
  id: string;
  kind: string;
  status: string;
  expires_on: string | null;
  reason_code: string | null;
  note: string | null;
}

function StatusIcon({ status }: { status: string }) {
  if (status === 'approved') return <CheckCircle2 className="size-5 shrink-0 text-brand-text" aria-hidden />;
  if (status === 'submitted') return <Clock className="size-5 shrink-0 text-muted-foreground" aria-hidden />;
  if (status === 'rejected' || status === 'revoked') return <XCircle className="size-5 shrink-0 text-destructive" aria-hidden />;
  return <CircleDashed className="size-5 shrink-0 text-muted-foreground" aria-hidden />;
}

export function VerificationView({ accountType, contactVerified, badges, items }: {
  accountType: string | null;
  contactVerified: boolean;
  badges: readonly string[];
  items: Item[];
}) {
  const t = useTranslations('verification');
  const locale = useLocale();
  const [open, setOpen] = useState<SubmittableKind | null>(null);
  const phoneDone = badges.includes('phone_verified');
  const date = (day: string) => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
  const reason = (code: string) => (t.has(`reason.${code}` as never) ? t(`reason.${code}` as never) : code);

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-border bg-card p-4 shadow-sm sm:p-5" data-kind="phone">
        <div className="flex flex-wrap items-center gap-3">
          <StatusIcon status={phoneDone ? 'approved' : 'none'} />
          <div className="min-w-0 flex-1">
            <h2 className="font-semibold">{t('phone')}</h2>
            <p className="text-sm text-muted-foreground">{phoneDone ? t('phoneVerified') : t('phoneNot')}</p>
          </div>
          {!phoneDone && <Link href="/account/profile" className={buttonVariants({ variant: 'outline', size: 'md' })}>{t('phoneAction')}</Link>}
        </div>
      </section>

      {SUBMITTABLE_KINDS.map((kind) => {
        // newest first, so the first row of a kind is where it stands now
        const latest = items.find((i) => i.kind === kind);
        const status = latest?.status ?? 'none';
        const applicable = canSubmitKind(kind, accountType ?? 'none');
        const turnedDown = status === 'rejected' || status === 'revoked';
        const offer = canSubmit(kind, { accountType, contactVerified, status });
        return (
          <section key={kind} className="rounded-2xl border border-border bg-card p-4 shadow-sm sm:p-5" data-kind={kind}>
            <div className="flex flex-wrap items-center gap-3">
              <StatusIcon status={status} />
              <div className="min-w-0 flex-1">
                <h2 className="font-semibold">{t(`kind.${kind}`)}</h2>
                <p className="text-sm text-muted-foreground">{t(`badge.${kind}`)}</p>
              </div>
              <p className="text-sm font-semibold">{t(`status.${status}` as never)}</p>
            </div>
            <div className="mt-3 space-y-2 text-sm">
              {status === 'approved' && latest?.expires_on && <p className="text-muted-foreground">{t('expires', { date: date(latest.expires_on) })}</p>}
              {turnedDown && latest?.reason_code && <p className="text-destructive">{t('reasonLine', { reason: reason(latest.reason_code) })}</p>}
              {turnedDown && latest?.note && <p className="text-muted-foreground">{latest.note}</p>}
              {!applicable && (
                <p className="text-muted-foreground">
                  {t(kind === 'identity' ? 'wrongAccountIdentity' : 'wrongAccountLicence')}{' '}
                  {kind === 'business_license' && <Link href="/become-agency" className="font-medium text-brand-text underline">{t('createAgency')}</Link>}
                </p>
              )}
              {applicable && !contactVerified && <p className="text-muted-foreground">{t('needContact')}</p>}
              {offer && open !== kind && (
                <Button type="button" size="touch" variant={status === 'none' ? 'default' : 'outline'} onClick={() => setOpen(kind)}>
                  {status === 'none' ? t('submit') : t('resubmit')}
                </Button>
              )}
              {offer && open === kind && <EvidenceForm kind={kind} onDone={() => setOpen(null)} />}
            </div>
          </section>
        );
      })}
      <p className="text-xs text-muted-foreground">{t('privacy')}</p>
    </div>
  );
}

function EvidenceForm({ kind, onDone }: { kind: SubmittableKind; onDone: () => void }) {
  const t = useTranslations('verification');
  const router = useRouter();
  const [pending, start] = useTransition();
  const [errors, setErrors] = useState<Partial<Record<VerificationField, VerificationFieldError>>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [files, setFiles] = useState<File[]>([]);
  const documents = DOCUMENT_TYPES[kind];
  const { max } = EVIDENCE_LIMITS[kind];

  const failure = (error: { code?: string; message?: string }) => {
    const code = error.code === 'RATE_LIMITED' ? 'rate_limited' : error.message ?? '';
    return t.has(`failure.${code}` as never) ? t(`failure.${code}` as never) : t('failure.generic');
  };

  const onSubmit = (data: FormData) => {
    const text = (name: string) => String(data.get(name) ?? '');
    const form: VerificationForm = {
      kind,
      document_type: text('document_type'),
      document_no: text('document_no'),
      name: text('name'),
      tin: text('tin'),
      expires_on: text('expires_on'),
      evidenceCount: files.length,
    };
    const found = validateVerification(form);
    setErrors(found);
    setProblem(null);
    if (Object.keys(found).length > 0) return;
    if (files.some((f) => f.size > MAX_EVIDENCE_BYTES)) return setProblem(t('failure.file_too_large'));
    start(async () => {
      try {
        const keys: string[] = [];
        for (const file of files) {
          const body = new FormData();
          body.set('file', file);
          const up = await uploadEvidenceAction(body);
          if (up.error) return setProblem(failure(up.error));
          keys.push(up.data.key);
        }
        const res = await submitVerificationAction({
          kind,
          document_type: form.document_type,
          document_no: form.document_no.trim(),
          name_on_document: form.name.trim(),
          tin: form.tin.trim() || null,
          expires_on: form.expires_on || null,
          evidence_keys: keys,
        });
        if (res.error) return setProblem(failure(res.error));
        toast.success(t('submitted'));
        onDone();
        router.refresh();
      } catch {
        setProblem(t('failure.generic'));
      }
    });
  };

  const fieldError = (field: VerificationField) =>
    errors[field] ? <p id={`${kind}-${field}-error`} className="text-sm text-destructive">{t(`error.${errors[field]}`)}</p> : null;
  const field = (name: 'document_no' | 'name' | 'tin' | 'expires_on', label: string, max: number, type = 'text') => {
    const key = name as VerificationField;
    return (
      <div className="space-y-1.5">
        <Label htmlFor={`${kind}-${name}`}>{label}</Label>
        <Input
          id={`${kind}-${name}`} name={name} type={type} maxLength={max} className="w-full"
          aria-invalid={errors[key] ? true : undefined} aria-describedby={errors[key] ? `${kind}-${name}-error` : undefined}
        />
        {fieldError(key)}
      </div>
    );
  };

  return (
    <form
      noValidate
      className="space-y-4 border-t border-border pt-4"
      onSubmit={(e) => { e.preventDefault(); onSubmit(new FormData(e.currentTarget)); }}
    >
      <p className="text-muted-foreground">{t(`submitIntro.${kind}`)}</p>
      <div className="space-y-1.5">
        <Label htmlFor={`${kind}-files`}>{t('photos.title')}</Label>
        <p className="text-muted-foreground">{t(kind === 'identity' ? 'photos.hintIdentity' : 'photos.hintLicence')}</p>
        <Input
          id={`${kind}-files`} type="file" multiple accept={EVIDENCE_ACCEPT} className="w-full min-w-0"
          aria-invalid={errors.evidence ? true : undefined}
          onChange={(e) => { setFiles(Array.from(e.target.files ?? [])); setErrors((x) => ({ ...x, evidence: undefined })); }}
        />
        <p className="text-xs text-muted-foreground">{t('photos.count', { count: files.length, max })}</p>
        {fieldError('evidence')}
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${kind}-type`}>{t('field.documentType')}</Label>
        <select id={`${kind}-type`} name="document_type" defaultValue={documents.length === 1 ? documents[0] : ''} className="h-11 w-full rounded-lg border border-input bg-background px-3 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50">
          {documents.length > 1 && <option value="" disabled>{t('field.choose')}</option>}
          {documents.map((d) => <option key={d} value={d}>{t(`doc.${d}` as never)}</option>)}
        </select>
        {fieldError('document_type')}
      </div>
      {field('document_no', t('field.documentNo'), 40)}
      {field('name', t('field.name'), 120)}
      {kind === 'business_license' && field('tin', t('field.tin'), 30)}
      {field('expires_on', t(kind === 'identity' ? 'field.expiresIdentity' : 'field.expiresLicence'), 10, 'date')}
      {problem && <Alert variant="destructive" role="alert"><AlertDescription>{problem}</AlertDescription></Alert>}
      <div className="flex flex-wrap gap-2">
        <Button type="submit" size="touch" disabled={pending}>{pending ? t('submitting') : t('send')}</Button>
        <Button type="button" variant="ghost" size="touch" disabled={pending} onClick={onDone}>{t('cancel')}</Button>
      </div>
    </form>
  );
}
