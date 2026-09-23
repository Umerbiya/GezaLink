'use client';

import React, { useState, useEffect, useTransition } from 'react';
import Link from 'next/link';
import { updateLeadStatus, errorMessage } from '@Gezalink/api';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardHeader, CardTitle, CardContent, CardDescription } from '@/components/ui/card';
import {
  ArrowLeft, ChevronRight, User, Phone, Mail, MapPin, Building2, Clock, AlertTriangle,
  ShieldCheck, PhoneCall, Unlock, CheckCircle2, Archive, MessageSquare, CalendarDays,
  Users, Wallet, ClipboardList, Loader2, Handshake, FileSignature,
} from 'lucide-react';
import { LeadStatusBadge, LEAD_PIPELINE, pipelineIndex, slaState } from './lead-meta';
import { formatETB, cn } from '@/lib/utils';
import { formatDate } from '@/components/users/user-meta';

export function LeadDetail({ lead }: { lead: any }) {
  const [isPending, startTransition] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => Date.now());

  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(t);
  }, []);

  const run = (key: string, status: 'unlocked' | 'contacted' | 'converted' | 'archived') => {
    setError(null);
    setBusy(key);
    startTransition(async () => {
      const res = await updateLeadStatus(lead.id, status);
      setBusy(null);
      if (res?.error) setError(errorMessage(res.error as any));
    });
  };

  const sla = slaState(lead, now);
  const isNew = lead.status === 'new';
  const isArchived = lead.status === 'archived';
  const isConverted = lead.status === 'converted';
  const activeIdx = pipelineIndex(lead.status);
  const contactRevealed = !isNew;
  // Once a lead enters the managed pipeline (qualified+), only that pipeline's
  // own actions (qualify/schedule/negotiate) may change its status — these
  // legacy buttons must not fire past that point (mirrors the server-side
  // guard in updateLeadStatus).
  const isManagedPipeline = activeIdx >= pipelineIndex('qualified');

  return (
    <div className="space-y-6">
      {/* Breadcrumb */}
      <nav className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Link href="/admin/leads" className="hover:text-foreground transition-colors">Leads</Link>
        <ChevronRight className="h-3 w-3" />
        <span className="text-foreground truncate max-w-[280px]">{lead.prospect_name}</span>
      </nav>

      {/* Hero */}
      <Card className="shadow-none">
        <CardContent className="pt-6">
          <div className="flex flex-col gap-5 lg:flex-row lg:items-start lg:justify-between">
            <div className="flex items-start gap-4 min-w-0">
              <Link href="/admin/leads" className="mt-1 shrink-0">
                <Button variant="ghost" size="icon" className="text-muted-foreground hover:text-foreground -ml-2">
                  <ArrowLeft className="h-5 w-5" />
                </Button>
              </Link>
              <div className="h-16 w-16 rounded-xl bg-muted flex items-center justify-center shrink-0 shadow-lg ring-1 ring-border">
                <User className="h-7 w-7 text-muted-foreground" />
              </div>
              <div className="min-w-0 pt-0.5">
                <h1 className="text-2xl font-bold tracking-tight text-foreground">{lead.prospect_name}</h1>
                <div className="mt-2 flex items-center gap-1.5 flex-wrap">
                  <LeadStatusBadge status={lead.status} withIcon />
                  {lead.allow_direct_call && (
                    <Badge variant="outline" className="font-medium bg-rose-500/10 text-rose-600 border-rose-500/20 dark:text-rose-400">
                      <PhoneCall className="h-3 w-3" /> Direct Call OK
                    </Badge>
                  )}
                  {lead.escalated_at && (
                    <Badge variant="outline" className="font-medium bg-red-500/10 text-red-600 border-red-500/20 dark:text-red-400">
                      <AlertTriangle className="h-3 w-3" /> Escalated
                    </Badge>
                  )}
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-sm text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <Phone className="h-3.5 w-3.5 shrink-0" />
                    {contactRevealed ? lead.prospect_contact : 'Unlock to view contact'}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <MapPin className="h-3.5 w-3.5 shrink-0" />
                    {lead.listing.sub_city.name}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <CalendarDays className="h-3.5 w-3.5 shrink-0" />
                    Received {formatDate(lead.created_at)}
                  </span>
                </div>
              </div>
            </div>

            {/* Primary actions */}
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <Button
                size="sm"
                className="bg-emerald-600 hover:bg-emerald-700 text-white"
                disabled={isPending || !isNew}
                onClick={() => run('unlock', 'unlocked')}
              >
                {busy === 'unlock' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Unlock className="h-3.5 w-3.5" />}
                Unlock
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="text-amber-600 hover:text-amber-600 hover:bg-amber-500/10 dark:text-amber-400 border-amber-500/20"
                disabled={isPending || isConverted || isArchived || isManagedPipeline}
                onClick={() => run('contact', 'contacted')}
              >
                {busy === 'contact' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <PhoneCall className="h-3.5 w-3.5" />}
                Contacted
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="text-cyan-600 hover:text-cyan-600 hover:bg-cyan-500/10 dark:text-cyan-400 border-cyan-500/20"
                disabled={isPending || isConverted || isArchived || isManagedPipeline}
                onClick={() => run('convert', 'converted')}
              >
                {busy === 'convert' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                Convert
              </Button>
              <Button
                variant="outline"
                size="sm"
                className="text-muted-foreground"
                disabled={isPending || isArchived || isManagedPipeline}
                onClick={() => run('archive', 'archived')}
              >
                {busy === 'archive' ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Archive className="h-3.5 w-3.5" />}
                Archive
              </Button>
            </div>
          </div>
          {error && <p className="text-xs text-destructive mt-3">{error}</p>}

          {/* Pipeline stepper */}
          {!isArchived && (
            <div className="mt-6 flex items-center gap-1.5 overflow-x-auto pb-1">
              {LEAD_PIPELINE.map((stage, i) => {
                const done = i < activeIdx;
                const current = i === activeIdx;
                return (
                  <React.Fragment key={stage.key}>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <span
                        className={cn(
                          'flex h-5 w-5 items-center justify-center rounded-full text-[10px] font-semibold ring-1 shrink-0',
                          done && 'bg-emerald-500/15 text-emerald-600 ring-emerald-500/30 dark:text-emerald-400',
                          current && 'bg-primary text-primary-foreground ring-primary',
                          !done && !current && 'bg-muted text-muted-foreground ring-border',
                        )}
                      >
                        {done ? <CheckCircle2 className="h-3 w-3" /> : i + 1}
                      </span>
                      <span className={cn('text-xs whitespace-nowrap', current ? 'font-medium text-foreground' : 'text-muted-foreground')}>
                        {stage.label}
                      </span>
                    </div>
                    {i < LEAD_PIPELINE.length - 1 && (
                      <span className={cn('h-px w-5 shrink-0', done ? 'bg-emerald-500/40' : 'bg-border')} />
                    )}
                  </React.Fragment>
                );
              })}
            </div>
          )}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        {/* Left column */}
        <div className="xl:col-span-1 space-y-6">
          {/* Prospect */}
          <Card className="shadow-none">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium text-muted-foreground">Prospect</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div>
                <p className="text-xs text-muted-foreground">Name</p>
                <p className="text-foreground">{lead.prospect_name}</p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground">Phone</p>
                {contactRevealed ? (
                  <p className="text-foreground inline-flex items-center gap-1.5">
                    <Phone className="h-3.5 w-3.5 text-muted-foreground" /> {lead.prospect_contact}
                  </p>
                ) : (
                  <p className="text-muted-foreground italic">Unlock the lead to reveal</p>
                )}
              </div>
              {lead.prospect_email && (
                <div>
                  <p className="text-xs text-muted-foreground">Email</p>
                  {contactRevealed ? (
                    <p className="text-foreground inline-flex items-center gap-1.5">
                      <Mail className="h-3.5 w-3.5 text-muted-foreground" /> {lead.prospect_email}
                    </p>
                  ) : (
                    <p className="text-muted-foreground italic">Hidden</p>
                  )}
                </div>
              )}
              {lead.tc_accepted_at && (
                <div className="flex items-center gap-2 text-xs text-emerald-600 dark:text-emerald-400 bg-emerald-500/10 p-2.5 rounded-lg border border-emerald-500/20">
                  <ShieldCheck className="h-4 w-4 shrink-0" />
                  <span>Anti-Leak T&amp;C accepted {formatDate(lead.tc_accepted_at)}</span>
                </div>
              )}
            </CardContent>
          </Card>

          {/* SLA */}
          <Card className="shadow-none">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium text-muted-foreground">Response SLA</CardTitle>
              <CardDescription className="text-xs">2-hour window from when the lead was routed.</CardDescription>
            </CardHeader>
            <CardContent className="space-y-3">
              <div
                className={cn(
                  'flex items-center gap-2.5 rounded-lg border p-3',
                  sla.breached
                    ? 'bg-red-500/10 border-red-500/20 text-red-600 dark:text-red-400'
                    : sla.critical
                      ? 'bg-amber-500/10 border-amber-500/20 text-amber-600 dark:text-amber-400'
                      : 'bg-emerald-500/10 border-emerald-500/20 text-emerald-600 dark:text-emerald-400',
                )}
              >
                {sla.breached ? <AlertTriangle className="h-5 w-5 shrink-0" /> : <Clock className="h-5 w-5 shrink-0" />}
                <div>
                  <p className="text-sm font-semibold">
                    {sla.breached ? 'SLA Breached' : sla.critical ? 'Closing soon' : 'Within SLA'}
                  </p>
                  {!sla.breached && lead.sla_due_at && (
                    <p className="text-xs opacity-80">{sla.label} remaining</p>
                  )}
                </div>
              </div>
              {lead.sla_due_at && (
                <p className="text-xs text-muted-foreground">Due {formatDate(lead.sla_due_at)}</p>
              )}
              {lead.escalated_at && (
                <p className="text-xs text-red-600 dark:text-red-400">Escalated to City Admin {formatDate(lead.escalated_at)}</p>
              )}
            </CardContent>
          </Card>

          {/* Target property */}
          <Card className="shadow-none">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium text-muted-foreground">Target Property</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <div className="flex items-start gap-3">
                <div className="h-10 w-10 rounded-lg bg-muted flex items-center justify-center text-indigo-600 dark:text-indigo-400 shrink-0">
                  <Building2 className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <Link href={`/admin/listings/${lead.listing_id}`} className="text-sm font-medium text-foreground hover:underline line-clamp-2">
                    {lead.listing.title}
                  </Link>
                  <p className="text-sm font-semibold text-foreground mt-1">{formatETB(lead.listing.price)}</p>
                  <p className="text-xs text-muted-foreground flex items-center gap-1 mt-0.5">
                    <MapPin className="h-3 w-3" /> {lead.listing.sub_city.name}
                  </p>
                </div>
              </div>
              <Link href={`/admin/listings/${lead.listing_id}`}>
                <Button variant="outline" size="sm" className="w-full">View listing</Button>
              </Link>
            </CardContent>
          </Card>
        </div>

        {/* Right column */}
        <div className="xl:col-span-2 space-y-6">
          {/* Negotiation is manual (by phone) — once terms are agreed, close the
              deal here to generate the legal agreement + commission invoice. */}
          {lead.status === 'negotiating' && (
            <Card className="shadow-none border-amber-500/30 bg-amber-500/5">
              <CardContent className="flex flex-wrap items-center justify-between gap-4 pt-6">
                <div className="flex items-start gap-3">
                  <div className="h-10 w-10 rounded-lg bg-amber-500/10 flex items-center justify-center text-amber-600 dark:text-amber-400 shrink-0">
                    <Handshake className="h-5 w-5" />
                  </div>
                  <div>
                    <p className="text-sm font-medium text-foreground">Negotiating by phone</p>
                    <p className="text-xs text-muted-foreground max-w-md">
                      Once the tenant/buyer and the owner/seller agree on price and terms, close the deal
                      to record it, generate the signed-terms agreement, and start the commission invoice.
                    </p>
                  </div>
                </div>
                <Link href={`/admin/listings/${lead.listing_id}/close?leadId=${lead.id}`} className="shrink-0">
                  <Button className="bg-amber-600 hover:bg-amber-700 text-white">
                    <FileSignature className="h-4 w-4" /> Close Deal
                  </Button>
                </Link>
              </CardContent>
            </Card>
          )}

          {/* Message */}
          <Card className="shadow-none">
            <CardHeader>
              <CardTitle className="text-base font-medium text-foreground flex items-center gap-2">
                <MessageSquare className="h-4 w-4 text-muted-foreground" /> Prospect Message
              </CardTitle>
            </CardHeader>
            <CardContent>
              {lead.message ? (
                <p className="text-sm text-foreground leading-relaxed whitespace-pre-wrap">{lead.message}</p>
              ) : (
                <p className="text-sm text-muted-foreground">No message provided.</p>
              )}
            </CardContent>
          </Card>

          {/* Qualification (populated by the call-center at Stage 4) */}
          {(lead.qualified_at || lead.desired_move_in_date || lead.occupant_count != null || lead.qualification_notes || lead.budget_confirmed) && (
            <Card className="shadow-none">
              <CardHeader>
                <CardTitle className="text-base font-medium text-foreground flex items-center gap-2">
                  <ClipboardList className="h-4 w-4 text-muted-foreground" /> Qualification
                </CardTitle>
                {lead.qualified_at && (
                  <CardDescription>Qualified {formatDate(lead.qualified_at)}</CardDescription>
                )}
              </CardHeader>
              <CardContent className="space-y-4">
                <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
                  <div className="rounded-lg border border-border bg-muted/30 p-4">
                    <CalendarDays className="h-4 w-4 text-muted-foreground mb-2" />
                    <p className="text-sm font-semibold text-foreground">
                      {lead.desired_move_in_date ? formatDate(lead.desired_move_in_date) : '—'}
                    </p>
                    <p className="text-xs text-muted-foreground">Desired move-in</p>
                  </div>
                  <div className="rounded-lg border border-border bg-muted/30 p-4">
                    <Users className="h-4 w-4 text-muted-foreground mb-2" />
                    <p className="text-sm font-semibold text-foreground">{lead.occupant_count ?? '—'}</p>
                    <p className="text-xs text-muted-foreground">Occupants</p>
                  </div>
                  <div className="rounded-lg border border-border bg-muted/30 p-4">
                    <Wallet className="h-4 w-4 text-muted-foreground mb-2" />
                    <p className="text-sm font-semibold text-foreground">{lead.budget_confirmed ? 'Confirmed' : 'Unconfirmed'}</p>
                    <p className="text-xs text-muted-foreground">Budget</p>
                  </div>
                </div>
                {lead.qualification_notes && (
                  <div>
                    <p className="text-xs text-muted-foreground mb-1">Notes</p>
                    <p className="text-sm text-foreground leading-relaxed whitespace-pre-wrap">{lead.qualification_notes}</p>
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
