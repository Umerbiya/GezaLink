'use client';

import React, { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  convertContactAttemptToLead, captureCustomerContact, markContactAttemptUnreachable,
  updateCustomerPreferences,
  type ContactAttemptDetail as Detail, type CustomerCaseSummary, type CallCenterSubCity,
} from '@Gezalink/api';
import { formatETB } from '@Gezalink/core-sdk';
import { listingMediaUrl } from '@/lib/utils';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { CustomerHistoryPanel } from '@/components/call-center/CustomerHistoryPanel';
import { FindMeBridgePanel } from '@/components/call-center/FindMeBridgePanel';
import { ScheduleCallbackPanel } from '@/components/call-center/ScheduleCallbackPanel';
import { ArrowLeft, UserPlus, Loader2, Tag, ArrowRight, Users, Save, History, PhoneOff } from 'lucide-react';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';

const humanize = (s: string) => s.replace(/_/g, ' ');

const OFFER_STATUS_LABELS: Record<string, string> = {
  awaiting_owner: 'Awaiting owner',
  awaiting_tenant: 'Awaiting tenant',
  accepted: 'Accepted',
  ghost: 'Ghosted (owner idle)',
};

export function ContactAttemptDetail({
  attempt,
  customerSummary,
  subCities,
}: {
  attempt: Detail;
  /** Phase 3 — the customer's other cases, for the sidebar history panel. Null when unlinked. */
  customerSummary?: CustomerCaseSummary | null;
  /** Phase 3 — feeds the "find me something else" sub-city picker. */
  subCities?: CallCenterSubCity[];
}) {
  // Contact capture (Phase 2). The web tap records only a device id, so for a guest
  // this form is the ONLY place their contact details enter the system — and
  // therefore the only thing that lets us recognise them on a future listing.
  const [phone, setPhone] = useState('');
  const [whatsapp, setWhatsapp] = useState('');
  const [telegram, setTelegram] = useState('');
  const [identityId, setIdentityId] = useState<string | null>(attempt.customer_identity_id);
  const [captureMsg, setCaptureMsg] = useState<string | null>(null);
  const [capturing, startCapture] = useTransition();

  const saveContact = () => {
    setCaptureMsg(null);
    startCapture(async () => {
      const res = await captureCustomerContact({ attemptId: attempt.id, phone, whatsapp, telegram });
      if (res.error) { setCaptureMsg(res.error.message); return; }
      setIdentityId(res.data?.customer_identity_id ?? null);
      setCaptureMsg('Saved to the customer record.');
      router.refresh();
    });
  };
  const anySignal = !!(phone.trim() || whatsapp.trim() || telegram.trim());

  // Customer preferences (Phase 3, §2.5) — stable facts about the person,
  // captured here and read everywhere the case is worked afterwards.
  const [preferredChannel, setPreferredChannel] = useState('');
  const [preferredLanguage, setPreferredLanguage] = useState('');
  const [prefsMsg, setPrefsMsg] = useState<string | null>(null);
  const [prefsPending, startPrefs] = useTransition();

  const savePreferences = () => {
    setPrefsMsg(null);
    startPrefs(async () => {
      const res = await updateCustomerPreferences({
        attemptId: attempt.id,
        preferredChannel: preferredChannel ? (preferredChannel as 'phone' | 'whatsapp' | 'telegram') : null,
        preferredLanguage: preferredLanguage ? (preferredLanguage as 'en' | 'am') : null,
      });
      setPrefsMsg(res.error ? res.error.message : 'Saved.');
    });
  };

  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const alreadyConverted = attempt.status === 'converted';

  const convert = () => {
    setError(null);
    startTransition(async () => {
      const res = await convertContactAttemptToLead(attempt.id);
      if (res.error) { setError(res.error.message); return; }
      // Straight to qualification (Stage 4).
      router.push(`/admin/call-center/lead/${res.data!.leadId}`);
    });
  };

  // Mark unreachable (Phase 2). A human judgment call, so — unlike the 2-hour
  // expiry cron's silent sweep — it requires a note.
  const [unreachableOpen, setUnreachableOpen] = useState(false);
  const [unreachableNote, setUnreachableNote] = useState('');
  const [unreachableError, setUnreachableError] = useState<string | null>(null);
  const [unreachablePending, startUnreachable] = useTransition();
  const alreadyUnreachable = attempt.status === 'unreachable';

  const markUnreachable = () => {
    setUnreachableError(null);
    startUnreachable(async () => {
      const res = await markContactAttemptUnreachable({ attemptId: attempt.id, note: unreachableNote });
      if (res.error) { setUnreachableError(res.error.message); return; }
      router.refresh();
    });
  };

  const l = attempt.listing;

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <Link href="/admin/call-center">
          <Button variant="ghost" size="icon" className="text-muted-foreground hover:text-foreground"><ArrowLeft className="h-5 w-5" /></Button>
        </Link>
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Contact request</h1>
          <p className="text-sm text-muted-foreground">Caller <span className="font-mono">#{attempt.tenant_tag}</span> · {new Date(attempt.created_at).toLocaleString()}</p>
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <div className="lg:col-span-2 space-y-4">
          <Card className="bg-card border-border shadow-none">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                {l.title}
                {l.is_high_value && (
                  <Badge variant="outline" className="font-medium bg-amber-500/10 text-amber-600 border-amber-500/20 dark:text-amber-400">
                    High-value
                  </Badge>
                )}
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              {l.media.length > 0 && (
                <div className="grid grid-cols-3 gap-2">
                  {l.media.slice(0, 6).map((m, i) => (
                    // eslint-disable-next-line @next/next/no-img-element
                    <img key={i} src={listingMediaUrl(m)} alt="" className="aspect-square w-full rounded-lg object-cover" />
                  ))}
                </div>
              )}
              <div className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-3">
                <Meta label="Price" value={formatETB(l.price)} />
                <Meta label="Type" value={humanize(l.property_type)} />
                <Meta label="Purpose" value={humanize(l.purpose)} />
                <Meta label="City" value={`${l.city} · ${l.sub_city}`} />
                <Meta label="Source" value={humanize(l.listing_source)} />
                <Meta label="Broker" value={l.broker ?? '—'} />
              </div>
              {l.description && <p className="text-sm text-muted-foreground whitespace-pre-line border-t border-border pt-3">{l.description}</p>}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-4">
          {/* Phase 3 (§5 scope item 3) — the customer's other cases, ALREADY
              built for the 360 page, now also rendered inline. */}
          {customerSummary && <CustomerHistoryPanel summary={customerSummary} />}

          {/* §3 dedup (Phase 6): this caller already has a live offer on this
              listing. Work the existing offer/lead — it already carries a price,
              and once accepted it forks its own lead — rather than re-qualifying. */}
          {attempt.live_offer && (
            <Card className="border-amber-500/30 bg-amber-500/5 shadow-none">
              <CardHeader className="pb-3">
                <CardTitle className="flex items-center gap-2 text-sm font-semibold text-amber-600 dark:text-amber-400">
                  <Tag className="h-4 w-4" /> Live offer already exists
                </CardTitle>
              </CardHeader>
              <CardContent className="space-y-3">
                <p className="text-sm text-muted-foreground">
                  This caller already has a live offer on this listing — no need to qualify afresh. Work the
                  existing offer{attempt.live_offer.lead_id ? '/lead' : ''} instead.
                </p>
                <div className="flex items-center justify-between gap-3 rounded-lg border border-border bg-card px-3 py-2 text-sm">
                  <span className="text-muted-foreground">
                    {OFFER_STATUS_LABELS[attempt.live_offer.status] ?? humanize(attempt.live_offer.status)}
                  </span>
                  <span className="font-medium text-foreground">{formatETB(attempt.live_offer.current_amount)}</span>
                </div>
                {attempt.live_offer.lead_id && (
                  <Link href={`/admin/call-center/lead/${attempt.live_offer.lead_id}`} className="block">
                    <Button variant="outline" className="w-full border-amber-500/30 text-amber-600 hover:bg-amber-500/10 dark:text-amber-400">
                      Open existing lead <ArrowRight className="h-4 w-4" />
                    </Button>
                  </Link>
                )}
              </CardContent>
            </Card>
          )}

          {/* Identify the customer — deliberately ABOVE "Convert to Lead", because
              conversion is the moment qualification carry-forward runs: it looks up
              this customer's earlier qualified case on another listing and seeds the
              new lead from it. Capture first and a returning customer is recognised;
              convert first and a guest with no phone on record resolves to no
              identity, so there is nothing to carry. */}
          <Card className="bg-card border-border shadow-none">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                <Users className="h-4 w-4" /> Identify the customer
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-xs text-muted-foreground">
                Record how they reached you. Saved to their customer record so they&rsquo;re recognised
                on future listings.
              </p>
              <div className="space-y-2">
                <Input value={phone} onChange={(e) => setPhone(e.target.value)} placeholder="Phone — 09XXXXXXXX" className="h-9" />
                <Input value={whatsapp} onChange={(e) => setWhatsapp(e.target.value)} placeholder="WhatsApp (optional)" className="h-9" />
                <Input value={telegram} onChange={(e) => setTelegram(e.target.value)} placeholder="Telegram — @handle (optional)" className="h-9" />
              </div>
              <Button onClick={saveContact} disabled={capturing || !anySignal} variant="outline" className="w-full">
                {capturing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />} Save contact details
              </Button>
              {captureMsg && <p className="text-xs text-muted-foreground">{captureMsg}</p>}

              {/* Customer preferences (Phase 3, §2.5) — stable facts about the
                  person, not this one enquiry. Only offered once an identity
                  exists to attach them to. */}
              {identityId && (
                <div className="space-y-2 rounded-lg border border-border bg-muted/20 p-2.5">
                  <div className="grid grid-cols-2 gap-2">
                    <select
                      value={preferredChannel}
                      onChange={(e) => setPreferredChannel(e.target.value)}
                      className="h-9 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground"
                    >
                      <option value="">Prefers — not recorded</option>
                      <option value="phone">Prefers phone</option>
                      <option value="whatsapp">Prefers WhatsApp</option>
                      <option value="telegram">Prefers Telegram</option>
                    </select>
                    <select
                      value={preferredLanguage}
                      onChange={(e) => setPreferredLanguage(e.target.value)}
                      className="h-9 w-full rounded-md border border-border bg-background px-2 text-xs text-foreground"
                    >
                      <option value="">Speaks — not recorded</option>
                      <option value="en">Speaks English</option>
                      <option value="am">Speaks Amharic</option>
                    </select>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button variant="outline" size="sm" onClick={savePreferences} disabled={prefsPending}>
                      {prefsPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null} Save preferences
                    </Button>
                    {prefsMsg && <span className="text-xs text-muted-foreground">{prefsMsg}</span>}
                  </div>
                </div>
              )}

              {/* Cross-listing history. Only offered when there IS other history —
                  a link to an empty page would train operators to ignore it. */}
              {identityId && attempt.customer_has_history && (
                <Link
                  href={`/admin/call-center/customers/${identityId}`}
                  className="inline-flex items-center gap-1.5 text-sm text-amber-600 dark:text-amber-400 hover:underline"
                >
                  <History className="h-3.5 w-3.5" /> Returning customer — view full history
                </Link>
              )}
            </CardContent>
          </Card>

          <Card className="bg-card border-border shadow-none">
            <CardHeader className="pb-3"><CardTitle className="text-sm font-medium text-muted-foreground">Convert to Lead</CardTitle></CardHeader>
            <CardContent className="space-y-3">
              {alreadyConverted ? (
                <>
                  <Badge variant="outline" className="font-medium bg-emerald-500/10 text-emerald-600 border-emerald-500/20 dark:text-emerald-400">
                    Already converted
                  </Badge>
                  {attempt.converted_lead_id && (
                    <Link href={`/admin/call-center/lead/${attempt.converted_lead_id}`} className="block">
                      <Button className="w-full">Open lead</Button>
                    </Link>
                  )}
                </>
              ) : (
                <>
                  <p className="text-xs text-muted-foreground">Creates a Lead and opens it for qualification (Stage 4).</p>
                  <Button onClick={convert} disabled={pending} className="w-full">
                    {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <UserPlus className="h-4 w-4" />}
                    Convert to Lead
                  </Button>
                  {error && <p className="text-sm text-destructive">{error}</p>}
                </>
              )}
            </CardContent>
          </Card>

          {/* Phase 4 — offered while the window is still open. Once converted or
              given up on, the callback belongs on the lead cockpit or a fresh
              interaction instead. */}
          {attempt.status === 'pending' && (
            <ScheduleCallbackPanel context={{ kind: 'contact_attempt', contactAttemptId: attempt.id }} />
          )}

          {/* "This isn't it — find me something else" (Phase 3, §2.4). Only
              offered while the attempt is still open to work — once converted
              or given up on, the lead-workflow or a new call is the right
              surface. */}
          {attempt.status === 'pending' && (
            <FindMeBridgePanel
              attemptId={attempt.id}
              hasContact={!!identityId}
              listing={{
                property_type: l.property_type,
                purpose: l.purpose,
                sub_city_id: l.sub_city_id,
                sub_city_name: l.sub_city,
                city_name: l.city,
                price: l.price,
              }}
              subCities={subCities ?? []}
            />
          )}

          {alreadyUnreachable ? (
            <Card className="bg-card border-border shadow-none">
              <CardContent className="pt-6">
                <Badge variant="outline" className="font-medium bg-muted text-muted-foreground border-border">
                  <PhoneOff className="h-3.5 w-3.5" /> Marked unreachable
                </Badge>
              </CardContent>
            </Card>
          ) : !alreadyConverted && attempt.status === 'pending' && (
            <Card className="bg-card border-border shadow-none">
              <CardHeader className="pb-3"><CardTitle className="text-sm font-medium text-muted-foreground">Give up on this window</CardTitle></CardHeader>
              <CardContent className="space-y-3">
                {unreachableOpen ? (
                  <>
                    <Textarea
                      value={unreachableNote}
                      onChange={(e) => setUnreachableNote(e.target.value)}
                      placeholder="What happened — e.g. '3 rings, no answer, tried twice more'"
                      className="bg-background"
                    />
                    <div className="flex gap-2">
                      <Button
                        variant="outline"
                        disabled={unreachablePending || !unreachableNote.trim()}
                        onClick={markUnreachable}
                        className="flex-1"
                      >
                        {unreachablePending ? <Loader2 className="h-4 w-4 animate-spin" /> : <PhoneOff className="h-4 w-4" />}
                        Confirm unreachable
                      </Button>
                      <Button variant="ghost" disabled={unreachablePending} onClick={() => { setUnreachableOpen(false); setUnreachableNote(''); setUnreachableError(null); }}>
                        Cancel
                      </Button>
                    </div>
                    {unreachableError && <p className="text-sm text-destructive">{unreachableError}</p>}
                  </>
                ) : (
                  <>
                    <p className="text-xs text-muted-foreground">
                      Rang and got nowhere? Mark it unreachable rather than letting the window quietly expire.
                    </p>
                    <Button variant="outline" onClick={() => setUnreachableOpen(true)} className="w-full">
                      <PhoneOff className="h-4 w-4" /> Mark unreachable
                    </Button>
                  </>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}

function Meta({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <div className="text-xs text-muted-foreground">{label}</div>
      <div className="font-medium capitalize text-foreground">{value}</div>
    </div>
  );
}
