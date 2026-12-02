'use client';

import React, { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ArrowLeft, CheckCircle, ExternalLink, FileImage, FileText, Loader2, ShieldOff, XCircle } from 'lucide-react';
import { errorMessage } from '@Gezalink/api';
import type { VerificationDetail } from '@Gezalink/api/modules/identity';
import {
  approveVerificationAction,
  rejectVerificationAction,
  revokeVerificationAction,
} from '@Gezalink/api/modules/identity/actions';
import { orderedTrustBadges, TRUST_WORDING_EN, TrustBadge, trustBadgesFromKinds } from '@Gezalink/ui-web/badges';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { formatDate } from '@/components/users/user-meta';
import { Age } from '@/components/moderation/moderation-bits';
import {
  KIND_LABELS,
  VERIFICATION_REJECTION_REASONS,
  VERIFICATION_REVOCATION_REASONS,
  dayFromNow,
  documentLabel,
  kindLabel,
  reasonLabel,
} from '@/lib/verifications';
import { cn } from '@/lib/utils';
import { EndsIn, NameMatch } from './verification-bits';

type DialogKind = 'approve' | 'reject' | 'revoke' | null;

const STATUS_LABEL: Record<string, { label: string; cls: string }> = {
  submitted: { label: 'Waiting for review', cls: 'bg-amber-500/10 text-amber-700 dark:text-amber-300' },
  approved: { label: 'Approved', cls: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300' },
  rejected: { label: 'Rejected', cls: 'bg-red-500/10 text-red-700 dark:text-red-300' },
  revoked: { label: 'Revoked', cls: 'bg-muted text-muted-foreground' },
};

export function VerificationDetailView({ detail, backTab }: { detail: VerificationDetail; backTab: string }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [dialog, setDialog] = useState<DialogKind>(null);
  const [reasonCode, setReasonCode] = useState('');
  const [text, setText] = useState('');
  const [expiresOn, setExpiresOn] = useState(detail.verification.expires_on ?? '');

  const v = detail.verification;
  const s = detail.subject;
  const kind = v.kind;
  const badge = trustBadgesFromKinds([kind])[0];
  const isLicence = kind === 'business_license';
  const canDecide = v.status === 'submitted';
  const canRevoke = v.status === 'approved';
  const allPresent = detail.evidence.length > 0 && detail.evidence.every((e) => e.present);
  const status = STATUS_LABEL[v.status] ?? STATUS_LABEL.submitted;
  const accountName = isLicence ? s.agency_name : s.full_name;

  const closeDialog = () => {
    if (isPending) return;
    setDialog(null);
    setReasonCode('');
    setText('');
    setError(null);
  };

  const run = (fn: () => Promise<{ error: unknown }>, done: string) => {
    setError(null);
    setNotice(null);
    startTransition(async () => {
      const res = await fn();
      if (res.error) {
        setError(errorMessage(res.error));
        return;
      }
      setDialog(null);
      setReasonCode('');
      setText('');
      setNotice(done);
      router.refresh();
    });
  };

  const submit = () => {
    const note = text.trim() || null;
    if (dialog === 'approve') {
      run(
        () => approveVerificationAction({ id: v.id, expires_on: expiresOn || null, note }),
        `Approved. ${badge ? TRUST_WORDING_EN[badge].label : 'The badge'} now shows on their profile and listings, and the lister has been told.`,
      );
    } else if (dialog === 'reject') {
      run(() => rejectVerificationAction({ id: v.id, reason_code: reasonCode, note }), 'Rejected. The lister has been told why and can submit again.');
    } else if (dialog === 'revoke') {
      run(() => revokeVerificationAction({ id: v.id, reason_code: reasonCode, note }), 'Revoked. The badge is gone from their profile and listings, and the lister has been told.');
    }
  };

  const reasons = dialog === 'revoke' ? VERIFICATION_REVOCATION_REASONS : VERIFICATION_REJECTION_REASONS;
  const needsNote = reasonCode === 'other';
  const canSubmit =
    dialog === 'approve' ? (isLicence ? expiresOn !== '' : true) : reasonCode !== '' && (!needsNote || text.trim() !== '');

  const copy = {
    approve: {
      title: `Approve ${kindLabel(kind).toLowerCase()}`,
      body: `${badge ? TRUST_WORDING_EN[badge].label : 'The badge'} is granted from now until the document ends. Only approve a document you have read and a name you have compared.`,
      cta: 'Approve',
    },
    reject: { title: 'Reject document', body: 'The lister is told the reason and can submit again. They keep any badge they already hold.', cta: 'Reject' },
    revoke: {
      title: 'Revoke verification',
      body: 'The badge leaves their profile and every listing card at once. Their listings stay live. The lister is told the reason and can submit a new document.',
      cta: 'Revoke',
    },
  } as const;
  const dlg = dialog ? copy[dialog] : null;

  return (
    <div className="space-y-6">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <Link
            href={backTab === 'pending' ? '/admin/verifications' : `/admin/verifications?tab=${backTab}`}
            className="mb-2 inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
          >
            <ArrowLeft className="h-4 w-4" /> Back to the queue
          </Link>
          <h1 className="flex flex-wrap items-center gap-3 text-2xl font-bold tracking-tight text-foreground">
            {kindLabel(kind)}
            <span className={cn('rounded-full px-2.5 py-0.5 text-xs font-medium', status.cls)}>{status.label}</span>
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Submitted <Age since={v.submitted_at} suffix="ago" tinted={false} />
            {badge ? <> · earns <span className="font-medium text-foreground">{KIND_LABELS[kind]?.badge}</span></> : null}
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          {canDecide ? (
            <>
              <Button disabled={isPending || !allPresent} onClick={() => { setError(null); setDialog('approve'); }} title={allPresent ? undefined : 'A file is missing from storage'}>
                <CheckCircle className="h-4 w-4" /> Approve
              </Button>
              <Button variant="outline" disabled={isPending} onClick={() => { setError(null); setDialog('reject'); }}>
                <XCircle className="h-4 w-4" /> Reject
              </Button>
            </>
          ) : null}
          {canRevoke ? (
            <Button variant="destructive" disabled={isPending} onClick={() => { setError(null); setDialog('revoke'); }}>
              <ShieldOff className="h-4 w-4" /> Revoke
            </Button>
          ) : null}
        </div>
      </div>

      {notice ? <p role="status" className="rounded-lg bg-emerald-500/10 px-3 py-2 text-sm text-emerald-800 dark:text-emerald-300">{notice}</p> : null}
      {error && !dialog ? <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{error}</p> : null}
      {canDecide && !allPresent ? (
        <p role="alert" className="rounded-lg bg-amber-500/10 px-3 py-2 text-sm text-amber-800 dark:text-amber-300">
          {detail.evidence.length === 0 ? 'This submission has no files.' : 'At least one file is missing from storage, so this cannot be approved.'} Reject it so the lister uploads again.
        </p>
      ) : null}

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card className="border-border bg-card shadow-none">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium text-muted-foreground">Evidence</CardTitle>
            </CardHeader>
            <CardContent>
              {v.evidence_count === 0 && detail.evidence.length === 0 ? (
                <p className="text-sm text-muted-foreground">The files were deleted 90 days after the decision.</p>
              ) : (
                <ul className="grid gap-4 sm:grid-cols-2">
                  {detail.evidence.map((e, i) => (
                    <li key={e.key} className="space-y-1.5">
                      {!e.present ? (
                        <div className="flex aspect-[4/3] items-center justify-center rounded-md bg-muted text-xs text-muted-foreground ring-1 ring-border">
                          File missing from storage
                        </div>
                      ) : e.type === 'image' && e.url ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={e.url} alt={`Evidence ${i + 1} of ${detail.evidence.length}`} className="aspect-[4/3] w-full rounded-md bg-muted object-contain ring-1 ring-border" />
                      ) : (
                        <div className="flex aspect-[4/3] items-center justify-center rounded-md bg-muted ring-1 ring-border">
                          <FileText className="h-8 w-8 text-muted-foreground" aria-hidden />
                        </div>
                      )}
                      <div className="flex items-center justify-between gap-2 text-xs text-muted-foreground">
                        <span className="inline-flex items-center gap-1">
                          {e.type === 'pdf' ? <FileText className="h-3.5 w-3.5" aria-hidden /> : <FileImage className="h-3.5 w-3.5" aria-hidden />}
                          File {i + 1}
                        </span>
                        {e.url && e.present ? (
                          <a href={e.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 text-foreground hover:underline">
                            Open <ExternalLink className="h-3 w-3" aria-hidden />
                          </a>
                        ) : null}
                      </div>
                    </li>
                  ))}
                </ul>
              )}
              <p className="mt-3 text-xs text-muted-foreground">Links expire after ten minutes. Reload the page for fresh ones.</p>
            </CardContent>
          </Card>

          <Card className="border-border bg-card shadow-none">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium text-muted-foreground">History of this person</CardTitle>
            </CardHeader>
            <CardContent>
              <ul className="divide-y divide-border">
                {detail.history.map((h) => (
                  <li key={h.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="font-medium text-foreground">{kindLabel(h.kind)}</span>
                      <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', (STATUS_LABEL[h.status] ?? STATUS_LABEL.submitted).cls)}>
                        {(STATUS_LABEL[h.status] ?? STATUS_LABEL.submitted).label}
                      </span>
                      {h.id === v.id ? <span className="text-xs text-muted-foreground">this one</span> : null}
                    </span>
                    <span className="text-xs text-muted-foreground">
                      {h.reason_code ? `${reasonLabel(h.reason_code)} · ` : ''}
                      {formatDate(h.decided_at ?? h.submitted_at)}
                    </span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card className="border-border bg-card shadow-none">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium text-muted-foreground">The document</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <Row label="Type" value={documentLabel(v.document_type)} />
              <Row label="Number" value={v.document_no ?? '—'} mono />
              <Row label={isLicence ? 'Registered name' : 'Name on it'} value={v.name_on_document ?? '—'} />
              {v.tin ? <Row label="TIN" value={v.tin} mono /> : null}
              <Row label={isLicence ? 'Renewal date' : 'Ends'} value={<EndsIn expiresOn={v.expires_on} />} />
              {v.reason_code ? <Row label="Reason" value={reasonLabel(v.reason_code)} /> : null}
              {v.note ? <Row label="Note" value={v.note} /> : null}
            </CardContent>
          </Card>

          <Card className="border-border bg-card shadow-none">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium text-muted-foreground">Compare with the account</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <Row label={isLicence ? 'Agency name' : 'Account name'} value={accountName ?? '—'} />
              {isLicence && s.agency_license_number ? <Row label="Licence on the agency page" value={s.agency_license_number} mono /> : null}
              <NameMatch match={detail.name_match} />
              <hr className="border-border" />
              <Row label="Person" value={<Link href={`/admin/users/${s.profile_id}`} className="text-foreground hover:underline">{s.full_name}</Link>} />
              <Row label="Account" value={<span className="capitalize">{s.account_type ?? 'none yet'}</span>} />
              <Row label="Member since" value={formatDate(s.member_since)} />
              <Row label="Live listings" value={String(s.listings_live)} />
              <Row label="Phone" value={s.phone_verified ? 'Verified' : 'Not verified'} />
              <div>
                <p className="mb-1 text-xs text-muted-foreground">Badges held now</p>
                {s.trust_badges.length === 0 ? (
                  <span className="text-xs text-muted-foreground">None</span>
                ) : (
                  <div className="flex flex-wrap gap-1">
                    {orderedTrustBadges(s.trust_badges).map((b) => (
                      <TrustBadge key={b} badge={b} label={TRUST_WORDING_EN[b].label} tooltip={TRUST_WORDING_EN[b].tooltip} size="sm" />
                    ))}
                  </div>
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      <Dialog open={dialog !== null} onOpenChange={(open) => { if (!open) closeDialog(); }}>
        <DialogContent className="max-w-md">
          {dlg ? (
            <>
              <DialogHeader>
                <DialogTitle>{dlg.title}</DialogTitle>
                <DialogDescription>{dlg.body}</DialogDescription>
              </DialogHeader>

              {dialog === 'approve' ? (
                <div className="space-y-1.5">
                  <label htmlFor="verification-expiry" className="text-sm font-medium text-foreground">
                    {isLicence ? 'Renewal date on the licence' : 'Date the ID ends'}
                    {isLicence ? null : <span className="font-normal text-muted-foreground"> (optional)</span>}
                  </label>
                  <input
                    id="verification-expiry"
                    type="date"
                    value={expiresOn}
                    min={dayFromNow(0)}
                    onChange={(e) => setExpiresOn(e.target.value)}
                    className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
                  />
                  <p className="text-xs text-muted-foreground">The badge ends on this date. Correct it to what the document says.</p>
                </div>
              ) : (
                <fieldset className="space-y-1.5">
                  <legend className="mb-1 text-sm font-medium text-foreground">Reason</legend>
                  {reasons.map((r) => (
                    <label
                      key={r.code}
                      className={cn(
                        'flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2 text-sm transition-colors',
                        reasonCode === r.code ? 'border-primary/50 bg-primary/5' : 'border-border hover:bg-muted/50',
                      )}
                    >
                      <input type="radio" name="reason_code" value={r.code} checked={reasonCode === r.code} onChange={() => setReasonCode(r.code)} className="mt-1" />
                      <span>
                        <span className="font-medium text-foreground">{r.label}</span>
                        <span className="block text-xs text-muted-foreground">{r.hint}</span>
                      </span>
                    </label>
                  ))}
                </fieldset>
              )}

              <div className="space-y-1.5">
                <label htmlFor="verification-note" className="text-sm font-medium text-foreground">
                  {dialog === 'approve' ? 'Internal note' : 'Note for the lister'}
                  {needsNote ? null : <span className="font-normal text-muted-foreground"> (optional)</span>}
                </label>
                <Textarea id="verification-note" value={text} onChange={(e) => setText(e.target.value)} rows={3} className="resize-none" />
                {dialog === 'approve' ? <p className="text-xs text-muted-foreground">Kept with the record. The lister does not see it.</p> : null}
              </div>
              {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
              <DialogFooter className="gap-2">
                <Button variant="ghost" onClick={closeDialog} disabled={isPending}>Cancel</Button>
                <Button variant={dialog === 'approve' ? 'default' : 'destructive'} disabled={isPending || !canSubmit} onClick={submit}>
                  {isPending ? <Loader2 className="h-4 w-4 animate-spin" /> : null}
                  {dlg.cta}
                </Button>
              </DialogFooter>
            </>
          ) : null}
        </DialogContent>
      </Dialog>
    </div>
  );
}

function Row({ label, value, mono }: { label: string; value: React.ReactNode; mono?: boolean }) {
  return (
    <div className="flex items-start justify-between gap-4">
      <span className="shrink-0 text-muted-foreground">{label}</span>
      <span className={cn('min-w-0 break-words text-right text-foreground', mono && 'font-mono text-xs')}>{value}</span>
    </div>
  );
}
