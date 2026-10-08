'use client';

import { AlertTriangle, CheckCircle2, FileSignature, Loader2, MapPin, MessageCircle, PhoneCall, PlayCircle } from 'lucide-react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';
import { completeShowing, markNoShow, startShowing, verifyShowingCode } from '@Gezalink/api/actions/showings';
import type { ShowingOutcomeInput, ShowingWorkspace } from '@Gezalink/api/domain/showings';

import { describeError } from '@/components/intake/intake-meta';
import { OtpInput, OUTCOME_META } from '@/components/schedule/field-ui';
import { formatShowingWhen, ShowingStatusBadge } from '@/components/showings/showing-meta';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';

/** What a verified visit can end as. A no-show is the other branch (no verified code), with its own reason box. */
const OUTCOMES: readonly ShowingOutcomeInput[] = ['interested', 'not_interested', 'needs_follow_up', 'owner_cancelled'];

function getPosition(): Promise<{ lat: number; lng: number } | null> {
  return new Promise((resolve) => {
    if (typeof navigator === 'undefined' || !navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ lat: p.coords.latitude, lng: p.coords.longitude }),
      () => resolve(null),
      { timeout: 8000 },
    );
  });
}

const waLink = (phone: string) => `https://wa.me/${phone.replace(/[^\d]/g, '').replace(/^0/, '251')}`;

/**
 * The field showing screen (stage-3.md Phase 3.5, D6). Phone-width, because an
 * advisor or admin runs the visit from a mobile browser: start with GPS (a soft
 * geofence — a missing or distant fix flags the showing, it does not block it),
 * key the customer's 6-digit code, then record an outcome or a no-show.
 *
 * **The controls render only when the viewer is the assigned executor**
 * (`showing.isExecutor`, the matrix's `showing.start` judged against this showing)
 * — whatever their role, and never `super_admin`. Everyone else gets the read-only
 * summary. This is the screen's gate, not the system's: every action here calls
 * the same SQL partner-app calls, and `_require_showing_executor` refuses anyone
 * else with `not_executor`.
 *
 * A completed `interested` showing with an accepted offer offers the Agreement
 * (D10): the executor is usually standing next to a customer who is ready to sign.
 */
export function ShowingExecution({ showing }: { showing: ShowingWorkspace }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [noShow, setNoShow] = useState(false);
  const [reason, setReason] = useState('');

  const status = showing.status;
  const done = status === 'completed' || status === 'cancelled' || status === 'no_show';
  const inProgress = status === 'in_progress';
  const field = showing.field;

  const run = (fn: () => Promise<{ error: { code: string; message: string } | null }>, after?: () => void) => {
    setError(null);
    startTransition(async () => {
      const res = await fn();
      if (res.error) setError(describeError(res.error));
      else {
        after?.();
        router.refresh();
      }
    });
  };

  const start = () =>
    run(async () => {
      const pos = await getPosition();
      return startShowing(showing.id, pos?.lat ?? null, pos?.lng ?? null);
    });

  const verify = () => run(() => verifyShowingCode(showing.id, code), () => setCode(''));

  const complete = (outcome: ShowingOutcomeInput) => run(() => completeShowing(showing.id, outcome, null), () => setChoosing(false));

  const confirmNoShow = () => run(() => markNoShow(showing.id, reason.trim()), () => { setNoShow(false); setReason(''); });

  const entry = showing.agreementEntry;
  const showAgreementCta = showing.isExecutor && status === 'completed' && showing.outcome === 'interested' && entry;

  return (
    <div className="space-y-4">
      <Card className="space-y-2 p-4">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Property</p>
            <p className="font-semibold text-foreground">{showing.listing.title}</p>
          </div>
          {status ? <ShowingStatusBadge status={status} /> : null}
        </div>
        <p className="text-sm text-muted-foreground">{formatShowingWhen(showing.scheduledAt)}</p>
        <p className="text-sm text-muted-foreground">
          Customer · {field?.customerFirstName || showing.customer?.name.split(' ')[0] || '—'}
          {field?.requirement?.occupants ? ` · ${field.requirement.occupants} occupant${field.requirement.occupants === 1 ? '' : 's'}` : ''}
        </p>
        {field?.customerPhone ? (
          <div className="flex gap-2 pt-1">
            <a href={`tel:${field.customerPhone}`} className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-lg border border-border text-sm font-medium">
              <PhoneCall className="h-4 w-4" /> Call customer
            </a>
            <a href={waLink(field.customerPhone)} target="_blank" rel="noreferrer" className="flex h-11 flex-1 items-center justify-center gap-1.5 rounded-lg border border-border text-sm font-medium">
              <MessageCircle className="h-4 w-4" /> WhatsApp
            </a>
          </div>
        ) : showing.isExecutor && !done ? (
          <p className="text-xs text-muted-foreground">The customer&apos;s number is released once their code is verified.</p>
        ) : null}
        {field?.advisor ? (
          <p className="text-sm text-muted-foreground">
            Advisor · {field.advisor.name}
            {field.advisor.phone ? (
              <>
                {' · '}
                <a href={`tel:${field.advisor.phone}`} className="font-medium text-primary hover:underline">{field.advisor.phone}</a>
              </>
            ) : null}
          </p>
        ) : null}
      </Card>

      {!showing.isExecutor ? (
        <Card className="space-y-2 p-4">
          <p className="text-sm font-semibold text-foreground">Read-only</p>
          <p className="text-sm text-muted-foreground">
            {showing.executor
              ? `${showing.executor.name} is the assigned executor, so only they can start, verify or complete this showing.`
              : 'This showing has no executor assigned.'}
          </p>
          <Link href={`/admin/showings/${showing.id}`} className="text-sm font-medium text-primary hover:underline">
            Open the showing page
          </Link>
        </Card>
      ) : done ? (
        <Card className="flex flex-col items-center gap-2 py-8 text-center">
          <CheckCircle2 className="h-10 w-10 text-muted-foreground" />
          <p className="font-semibold text-foreground">
            Showing {status === 'cancelled' ? 'cancelled' : status === 'no_show' ? 'closed as a no-show' : 'completed'}
          </p>
          {showing.outcome ? <p className="text-sm text-muted-foreground">Outcome: {OUTCOME_META[showing.outcome]?.label ?? showing.outcome}</p> : null}
          {showing.executedBy ? <p className="text-xs text-muted-foreground">Run by {showing.executedBy.name}</p> : null}
        </Card>
      ) : !inProgress ? (
        <Card className="flex flex-col items-center gap-4 py-8 text-center">
          <p className="px-4 text-sm text-muted-foreground">Tap Start Showing when you arrive. Your location and start time are recorded.</p>
          <Button className="h-12 px-6" disabled={pending} onClick={start}>
            {pending ? <Loader2 className="h-5 w-5 animate-spin" /> : <><PlayCircle className="h-5 w-5" /> Start Showing</>}
          </Button>
        </Card>
      ) : choosing ? (
        <Card className="space-y-2 p-4">
          <p className="mb-1 font-semibold text-foreground">Select outcome</p>
          {OUTCOMES.map((o) => (
            <button
              key={o}
              disabled={pending}
              onClick={() => complete(o)}
              className="flex min-h-[56px] w-full items-center gap-3 rounded-lg border border-border px-4 text-left text-sm font-medium hover:bg-muted disabled:opacity-40"
            >
              <span className="text-xl">{OUTCOME_META[o].emoji}</span>
              {OUTCOME_META[o].label}
            </button>
          ))}
          <Button variant="ghost" className="w-full" onClick={() => setChoosing(false)}>
            Back
          </Button>
        </Card>
      ) : (
        <>
          <Card className="space-y-2 p-4">
            <div className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full bg-red-500" />
              <p className="font-semibold text-red-600">Showing in progress</p>
            </div>
            {showing.startedAt ? (
              <p className="text-sm text-muted-foreground">Started {new Date(showing.startedAt).toLocaleTimeString()}</p>
            ) : null}
            {showing.suspiciousLocation ? (
              <p className="flex items-center gap-1.5 text-sm text-amber-600">
                <AlertTriangle className="h-4 w-4" /> Location not verified — flagged for review
              </p>
            ) : (
              <p className="flex items-center gap-1.5 text-sm text-emerald-600">
                <MapPin className="h-4 w-4" /> Location confirmed
              </p>
            )}
          </Card>

          {showing.codeVerified ? (
            <Card className="flex flex-col items-center gap-3 py-6 text-center">
              <CheckCircle2 className="h-9 w-9 text-emerald-600" />
              <p className="font-semibold text-emerald-600">Showing verified</p>
              <p className="text-sm text-muted-foreground">The customer&apos;s attendance is recorded.</p>
              <Button className="mt-1 h-12 w-full" onClick={() => setChoosing(true)}>
                Complete showing
              </Button>
            </Card>
          ) : (
            <Card className="space-y-3 p-4">
              {noShow ? (
                <>
                  <p className="text-sm font-semibold text-foreground">Record a no-show</p>
                  <p className="text-xs text-muted-foreground">
                    A reason is required. It is logged and the requirement&apos;s advisor is told so they can re-engage the customer.
                  </p>
                  <textarea
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    rows={3}
                    placeholder="e.g. The customer did not arrive within 20 minutes"
                    className="w-full rounded-lg border border-border bg-background p-3 text-sm text-foreground"
                  />
                  <Button variant="destructive" className="h-12 w-full" disabled={pending || !reason.trim()} onClick={confirmNoShow}>
                    {pending ? <Loader2 className="h-5 w-5 animate-spin" /> : 'Confirm no-show'}
                  </Button>
                  <Button variant="ghost" className="w-full" onClick={() => { setNoShow(false); setReason(''); }}>
                    Cancel
                  </Button>
                </>
              ) : (
                <>
                  <p className="text-sm font-semibold text-foreground">Enter the showing code</p>
                  <p className="text-xs text-muted-foreground">Ask the customer for the 6-digit code from their SMS or notification.</p>
                  <OtpInput value={code} onChange={setCode} />
                  <Button className="h-12 w-full" disabled={pending || code.length !== 6} onClick={verify}>
                    {pending ? <Loader2 className="h-5 w-5 animate-spin" /> : 'Verify code'}
                  </Button>
                  <Button variant="ghost" className="w-full" disabled={pending} onClick={() => setNoShow(true)}>
                    Customer did not attend
                  </Button>
                </>
              )}
            </Card>
          )}
        </>
      )}

      {showAgreementCta && entry ? (
        <Card className="space-y-2 border-primary/30 p-4">
          <p className="text-sm font-semibold text-foreground">The offer on this listing is accepted</p>
          <p className="text-xs text-muted-foreground">
            If the customer is ready to sign, capture the Agreement now — it takes the reserve before a rival&apos;s signature can.
          </p>
          <Link href={`/admin/agreements/new?offerId=${entry.offerId}`}>
            <Button className="h-12 w-full">
              <FileSignature className="h-5 w-5" />
              {entry.agreementId ? 'Continue the Agreement' : 'Customer ready to sign → Fill Agreement'}
            </Button>
          </Link>
        </Card>
      ) : null}

      {error ? <p className="text-sm text-destructive">{error}</p> : null}
    </div>
  );
}
