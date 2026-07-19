'use client';

import { completeFieldShowing, startFieldShowing, verifyFieldShowingCode } from '@Gezalink/api';
import { CheckCircle2, Loader2, MapPin, PlayCircle } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useState, useTransition } from 'react';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { cn } from '@/lib/utils';
import { OtpInput, OUTCOME_META } from '@/components/subcity/field-ui';
import { AlertTriangle } from 'lucide-react';

interface Showing {
  id: string;
  status: string;
  outcome: string | null;
  started_at: string | null;
  code_verified: boolean;
  suspicious_location: boolean;
  property_title: string;
  lead_ref: string | null;
  tenant_name: string | null;
}

const OUTCOMES = ['interested', 'not_interested', 'needs_follow_up', 'owner_cancelled', 'tenant_did_not_attend'] as const;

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

export function ShowingExecution({ showing }: { showing: Showing }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [noShow, setNoShow] = useState(false);
  const [reason, setReason] = useState('');

  const done = showing.status === 'completed' || showing.status === 'cancelled';
  const inProgress = showing.status === 'in_progress';

  const start = () => {
    setError(null);
    startTransition(async () => {
      const pos = await getPosition();
      const res = await startFieldShowing(showing.id, pos?.lat ?? null, pos?.lng ?? null);
      if (res.error) setError(res.error.message);
      else router.refresh();
    });
  };

  const verify = () => {
    setError(null);
    startTransition(async () => {
      const res = await verifyFieldShowingCode(showing.id, code);
      if (res.error) setError(res.error.message);
      else {
        setCode('');
        router.refresh();
      }
    });
  };

  const complete = (outcome: string, note?: string) => {
    setError(null);
    startTransition(async () => {
      const res = await completeFieldShowing(showing.id, outcome, note);
      if (res.error) setError(res.error.message);
      else router.push('/dashboard/schedule');
    });
  };

  return (
    <div className="space-y-4">
      <Card className="p-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">Property</p>
        <p className="font-semibold text-foreground">{showing.property_title}</p>
        {showing.lead_ref ? <p className="text-sm text-muted-foreground">Lead {showing.lead_ref}</p> : null}
        {showing.tenant_name ? <p className="text-sm text-muted-foreground">Tenant · {showing.tenant_name}</p> : null}
      </Card>

      {done ? (
        <Card className="flex flex-col items-center gap-2 py-10">
          <CheckCircle2 className="h-10 w-10 text-muted-foreground" />
          <p className="font-semibold text-foreground">Showing {showing.status === 'cancelled' ? 'Cancelled' : 'Completed'}</p>
          {showing.outcome ? <p className="text-sm text-muted-foreground">Outcome: {OUTCOME_META[showing.outcome]?.label}</p> : null}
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
          {OUTCOMES.map((o) => {
            // No-show is only valid when the code was never verified; every
            // other outcome requires a verified code.
            const disabled = o === 'tenant_did_not_attend' ? showing.code_verified : !showing.code_verified;
            return (
              <button
                key={o}
                disabled={pending || disabled}
                onClick={() => complete(o)}
                className={cn(
                  'flex min-h-[56px] w-full items-center gap-3 rounded-lg border border-border px-4 text-left text-sm font-medium',
                  disabled ? 'opacity-40' : 'hover:bg-muted',
                )}
              >
                <span className="text-xl">{OUTCOME_META[o].emoji}</span>
                {OUTCOME_META[o].label}
              </button>
            );
          })}
          <Button variant="ghost" className="w-full" onClick={() => setChoosing(false)}>
            Back
          </Button>
        </Card>
      ) : (
        <>
          <Card className="space-y-2 p-4">
            <div className="flex items-center gap-2">
              <span className="h-2.5 w-2.5 rounded-full bg-red-500" />
              <p className="font-semibold text-red-600">Showing in Progress</p>
            </div>
            {showing.started_at ? (
              <p className="text-sm text-muted-foreground">Started {new Date(showing.started_at).toLocaleTimeString()}</p>
            ) : null}
            {showing.suspicious_location ? (
              <p className="flex items-center gap-1.5 text-sm text-amber-600">
                <AlertTriangle className="h-4 w-4" /> Location not verified — flagged for review
              </p>
            ) : (
              <p className="flex items-center gap-1.5 text-sm text-emerald-600">
                <MapPin className="h-4 w-4" /> Location confirmed
              </p>
            )}
          </Card>

          {showing.code_verified ? (
            <Card className="flex flex-col items-center gap-3 py-6 text-center">
              <CheckCircle2 className="h-9 w-9 text-emerald-600" />
              <p className="font-semibold text-emerald-600">Showing Verified</p>
              <p className="text-sm text-muted-foreground">Tenant attendance recorded.</p>
              <Button className="mt-1 h-12 w-full" onClick={() => setChoosing(true)}>
                Complete Showing
              </Button>
            </Card>
          ) : (
            <Card className="space-y-3 p-4">
              {noShow ? (
                <>
                  <p className="text-sm font-semibold text-foreground">Record a no-show</p>
                  <p className="text-xs text-muted-foreground">
                    A reason is required. It is logged and the Call Center is notified to re-engage the tenant.
                  </p>
                  <textarea
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    rows={3}
                    placeholder="e.g. Tenant did not arrive within 20 minutes"
                    className="w-full rounded-lg border border-border bg-background p-3 text-sm text-foreground"
                  />
                  <Button
                    variant="destructive"
                    className="h-12 w-full"
                    disabled={pending || !reason.trim()}
                    onClick={() => complete('tenant_did_not_attend', reason.trim())}
                  >
                    {pending ? <Loader2 className="h-5 w-5 animate-spin" /> : 'Confirm no-show'}
                  </Button>
                  <Button variant="ghost" className="w-full" onClick={() => { setNoShow(false); setReason(''); }}>
                    Cancel
                  </Button>
                </>
              ) : (
                <>
                  <p className="text-sm font-semibold text-foreground">Enter Showing Code</p>
                  <p className="text-xs text-muted-foreground">Ask the tenant for the 6-digit code from their SMS/Notification.</p>
                  <OtpInput value={code} onChange={setCode} />
                  <Button className="h-12 w-full" disabled={pending || code.length !== 6} onClick={verify}>
                    {pending ? <Loader2 className="h-5 w-5 animate-spin" /> : 'Verify Code'}
                  </Button>
                  <Button variant="ghost" className="w-full" disabled={pending} onClick={() => setNoShow(true)}>
                    Tenant did not attend
                  </Button>
                </>
              )}
            </Card>
          )}
        </>
      )}

      {error ? <p className="text-sm text-destructive">{error}</p> : null}
    </div>
  );
}
