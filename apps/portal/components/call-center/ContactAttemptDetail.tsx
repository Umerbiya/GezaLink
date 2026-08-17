'use client';

import React, { useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { convertContactAttemptToLead, type ContactAttemptDetail as Detail } from '@Gezalink/api';
import { formatETB } from '@Gezalink/core-sdk';
import { listingMediaUrl } from '@/lib/utils';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { ArrowLeft, UserPlus, Loader2, Tag, ArrowRight } from 'lucide-react';

const humanize = (s: string) => s.replace(/_/g, ' ');

const OFFER_STATUS_LABELS: Record<string, string> = {
  awaiting_owner: 'Awaiting owner',
  awaiting_tenant: 'Awaiting tenant',
  accepted: 'Accepted',
  ghost: 'Ghosted (owner idle)',
};

export function ContactAttemptDetail({ attempt }: { attempt: Detail }) {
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
