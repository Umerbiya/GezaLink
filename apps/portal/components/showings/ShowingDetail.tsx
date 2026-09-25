'use client';

import React, { useState, useTransition } from 'react';
import Link from 'next/link';
import { cancelShowing, flagBypass, type ShowingDetailItem } from '@Gezalink/api';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription, DialogFooter,
} from '@/components/ui/dialog';
import { Textarea } from '@/components/ui/textarea';
import { ArrowLeft, User, Phone, MapPin, Building2, ShieldAlert, XCircle, Loader2 } from 'lucide-react';
import { ShowingStatusBadge } from '@/components/showings/showing-meta';

const CLOSED_STATUSES = ['completed', 'cancelled'];

export function ShowingDetail({ showing, canWrite = true }: { showing: ShowingDetailItem; canWrite?: boolean }) {
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [cancelOpen, setCancelOpen] = useState(false);
  const [cancelReason, setCancelReason] = useState('');
  const [bypassOpen, setBypassOpen] = useState(false);
  const [bypassReason, setBypassReason] = useState('');

  const handleCancel = () => {
    setError(null);
    startTransition(async () => {
      const res = await cancelShowing(showing.id, cancelReason.trim() || undefined);
      if (res?.error) { setError(res.error.message); return; }
      setCancelOpen(false);
      setCancelReason('');
    });
  };

  const handleBypass = () => {
    if (!bypassReason.trim()) return;
    setError(null);
    startTransition(async () => {
      const res = await flagBypass(showing.id, bypassReason.trim());
      if (res?.error) { setError(res.error.message); return; }
      setBypassOpen(false);
      setBypassReason('');
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <Link href="/admin/showings">
          <Button variant="ghost" size="icon" className="text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-4 w-4" />
          </Button>
        </Link>
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Showing Management</h1>
          <p className="text-sm text-muted-foreground">Track and advance the showing lifecycle.</p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="md:col-span-2 space-y-6">
          <Card className="bg-card border-border shadow-none">
            <CardHeader className="border-b border-border pb-4">
              <div className="flex items-center justify-between">
                <CardTitle className="text-lg font-medium text-foreground">Oversight</CardTitle>
                <ShowingStatusBadge status={showing.status} />
              </div>
            </CardHeader>
            <CardContent className="pt-6 space-y-6">

              <p className="text-sm text-muted-foreground bg-muted/40 border border-border/60 rounded px-3 py-2">
                Scheduling and execution (Start Showing, code verification, completion) happen in the
                availability calendar and the field app. This screen is read-only oversight
                {canWrite ? ' — only exception handling is available here.' : '.'}
              </p>

              {error && <p className="text-sm text-destructive">{error}</p>}

              {canWrite && (
                <div className="flex flex-col gap-3 pt-2">
                  <p className="text-sm font-medium text-destructive">Exception Handling</p>
                  <div className="flex gap-3">
                    <Button
                      onClick={() => setCancelOpen(true)}
                      disabled={isPending || CLOSED_STATUSES.includes(showing.status)}
                      variant="outline"
                      className="text-muted-foreground"
                    >
                      <XCircle className="h-4 w-4" /> Cancel Showing
                    </Button>
                    <Button
                      onClick={() => setBypassOpen(true)}
                      disabled={isPending || CLOSED_STATUSES.includes(showing.status) || showing.is_suspicious_bypass}
                      variant="outline"
                      className="border-destructive/30 text-destructive hover:bg-destructive/10"
                    >
                      <ShieldAlert className="h-4 w-4" /> Flag Suspicious Bypass
                    </Button>
                  </div>
                </div>
              )}

            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card className="bg-card border-border shadow-none">
            <CardContent className="pt-6 space-y-4">
              <div>
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-2">Client Details</p>
                <div className="flex items-center gap-3">
                  <div className="h-10 w-10 rounded-full bg-muted flex items-center justify-center">
                    <User className="h-5 w-5 text-muted-foreground" />
                  </div>
                  <div>
                    <p className="text-sm font-medium text-foreground">{showing.client.full_name}</p>
                    <div className="flex items-center gap-1.5 mt-0.5 text-xs text-muted-foreground">
                      <Phone className="h-3 w-3" />
                      {showing.client.phone_number}
                    </div>
                  </div>
                </div>
              </div>

              <div className="pt-4 border-t border-border">
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-2">Owner Details</p>
                <div className="flex items-center gap-3">
                  <div className="h-10 w-10 rounded-full bg-muted flex items-center justify-center">
                    <User className="h-5 w-5 text-muted-foreground" />
                  </div>
                  <div>
                    <p className="text-sm font-medium text-foreground">{showing.listing.owner.full_name}</p>
                    <div className="flex items-center gap-1.5 mt-0.5 text-xs text-muted-foreground">
                      <Phone className="h-3 w-3" />
                      {showing.listing.owner.phone_number}
                    </div>
                  </div>
                </div>
              </div>

            </CardContent>
          </Card>

          <Card className="bg-card border-border shadow-none">
            <CardContent className="pt-6 space-y-4">
              <div>
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-2">Target Property</p>
                <div className="flex items-start gap-3">
                  <Building2 className="h-4 w-4 text-muted-foreground mt-0.5" />
                  <div>
                    <Link href={`/admin/listings/${showing.listing_id}/edit`} className="text-sm text-primary hover:underline">
                      {showing.listing.title}
                    </Link>
                    <p className="text-xs text-muted-foreground flex items-center gap-1 mt-1">
                      <MapPin className="h-3 w-3" />
                      {showing.listing.sub_city.name}, {showing.listing.sub_city.city.name}
                    </p>
                  </div>
                </div>
              </div>

              <div className="pt-4 border-t border-border">
                <p className="text-xs font-medium text-muted-foreground uppercase tracking-wider mb-2">Timestamps</p>
                <div className="space-y-2 text-xs text-muted-foreground">
                  <p>Created: {new Date(showing.created_at).toLocaleString()}</p>
                  <p>Last Client Interaction: {showing.last_client_interaction_at ? new Date(showing.last_client_interaction_at).toLocaleString() : 'None'}</p>
                </div>
              </div>

              {showing.bypass_note && (
                <div className="pt-4 border-t border-border">
                  <p className="text-xs font-medium text-destructive flex items-center gap-1 mb-1">
                    <ShieldAlert className="h-3.5 w-3.5" /> Bypass Note
                  </p>
                  <p className="text-xs text-muted-foreground bg-destructive/5 p-2 rounded border border-destructive/10">
                    {showing.bypass_note}
                  </p>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Cancel confirmation */}
      <Dialog open={cancelOpen} onOpenChange={(o) => { if (!isPending) setCancelOpen(o); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <XCircle className="h-4 w-4" /> Cancel showing
            </DialogTitle>
            <DialogDescription>
              Cancels the appointment with <span className="font-medium text-foreground">{showing.client.full_name}</span> for{' '}
              <span className="font-medium text-foreground">{showing.listing.title}</span>. The assigned rep&rsquo;s calendar slot is freed.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Reason (optional)</label>
            <Textarea value={cancelReason} onChange={(e) => setCancelReason(e.target.value)} rows={3} />
          </div>
          <DialogFooter className="gap-2">
            <Button variant="ghost" onClick={() => setCancelOpen(false)} disabled={isPending}>Back</Button>
            <Button variant="destructive" onClick={handleCancel} disabled={isPending}>
              {isPending && <Loader2 className="h-4 w-4 animate-spin" />} Cancel showing
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Flag bypass */}
      <Dialog open={bypassOpen} onOpenChange={(o) => { if (!isPending) setBypassOpen(o); }}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-destructive">
              <ShieldAlert className="h-4 w-4" /> Flag suspicious bypass
            </DialogTitle>
            <DialogDescription>
              Marks this showing as a suspected off-platform deal. High-value listings freeze the
              platform&rsquo;s commission share and open a dispute automatically.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-1.5">
            <label className="text-xs font-medium text-muted-foreground">Reason (required)</label>
            <Textarea value={bypassReason} onChange={(e) => setBypassReason(e.target.value)} rows={3} placeholder="What suggests the parties bypassed the platform?" />
          </div>
          <DialogFooter className="gap-2">
            <Button variant="ghost" onClick={() => setBypassOpen(false)} disabled={isPending}>Back</Button>
            <Button variant="destructive" onClick={handleBypass} disabled={isPending || !bypassReason.trim()}>
              {isPending && <Loader2 className="h-4 w-4 animate-spin" />} Flag bypass
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
