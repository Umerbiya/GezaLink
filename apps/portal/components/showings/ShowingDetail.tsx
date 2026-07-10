'use client';

import React, { useTransition } from 'react';
import Link from 'next/link';
import { dispatchShowing, confirmShowing, verifyShowingCode, completeShowing, cancelShowing, flagBypass } from '@Gezalink/api';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { ArrowLeft, User, Phone, MapPin, Building2, CheckCircle, ShieldAlert, Clock } from 'lucide-react';

export function ShowingDetail({ showing }: { showing: any }) {
  const [isPending, startTransition] = useTransition();

  const handleDispatch = () => startTransition(async () => {
    const res = await dispatchShowing(showing.id);
    if (res?.error) alert(res.error);
  });

  const handleConfirm = (party: 'owner' | 'client') => {
    // Owner confirms with a tap; client confirmation is a tamper-resistant OTP
    // handshake — the agent enters the 6-digit code the client received (§4.3).
    if (party === 'client') {
      const code = prompt('Enter the 6-digit code from the client:');
      if (!code) return;
      startTransition(async () => {
        const res = await verifyShowingCode(showing.id, code.trim());
        if (res?.error) alert(res.error);
      });
      return;
    }
    startTransition(async () => {
      const res = await confirmShowing(showing.id, 'owner');
      if (res?.error) alert(res.error);
    });
  };

  const handleComplete = () => startTransition(async () => {
    const res = await completeShowing(showing.id);
    if (res?.error) alert(res.error);
  });

  const handleCancel = () => {
    const note = prompt('Cancellation reason (optional):');
    if (note === null) return;
    startTransition(async () => {
      const res = await cancelShowing(showing.id, note);
      if (res?.error) alert(res.error);
    });
  };

  const handleBypass = () => {
    const note = prompt('Reason for suspecting bypass (required):');
    if (!note) return;
    startTransition(async () => {
      const res = await flagBypass(showing.id, note);
      if (res?.error) alert(res.error);
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <Link href="/dashboard/showings">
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
                <CardTitle className="text-lg font-medium text-foreground">Workflow Controls</CardTitle>
                <Badge variant="outline" className="bg-background border-border text-muted-foreground capitalize">
                  Status: {showing.status}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="pt-6 space-y-6">

              <div className="flex flex-col gap-3">
                <p className="text-sm font-medium text-muted-foreground">Phase 1: Dispatch & Commission Claim</p>
                <div className="flex gap-3">
                  <Button
                    onClick={handleDispatch}
                    disabled={isPending || showing.status !== 'requested'}
                    className="bg-indigo-600 hover:bg-indigo-700 text-white"
                  >
                    Dispatch Showing
                  </Button>
                  {showing.commission_claim_sent_at && (
                    <div className="flex items-center gap-2 text-xs text-emerald-500 bg-emerald-500/10 px-3 py-1.5 rounded border border-emerald-500/20">
                      <CheckCircle className="h-3.5 w-3.5" /> Claim Sent: {new Date(showing.commission_claim_sent_at).toLocaleString()}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex flex-col gap-3 pt-4 border-t border-border">
                <p className="text-sm font-medium text-muted-foreground">Phase 2: Confirmation</p>
                <div className="flex gap-3">
                  <Button
                    onClick={() => handleConfirm('owner')}
                    disabled={isPending || showing.status !== 'dispatched' || showing.owner_confirmed}
                    variant={showing.owner_confirmed ? 'outline' : 'default'}
                    className={showing.owner_confirmed ? 'border-emerald-500/50 text-emerald-400' : 'bg-amber-600 hover:bg-amber-700'}
                  >
                    {showing.owner_confirmed ? 'Owner Confirmed' : 'Confirm Owner'}
                  </Button>
                  <Button
                    onClick={() => handleConfirm('client')}
                    disabled={isPending || showing.status !== 'dispatched' || showing.client_confirmed}
                    variant={showing.client_confirmed ? 'outline' : 'default'}
                    className={showing.client_confirmed ? 'border-emerald-500/50 text-emerald-400' : 'bg-amber-600 hover:bg-amber-700'}
                  >
                    {showing.client_confirmed ? 'Client Confirmed' : 'Confirm Client'}
                  </Button>
                </div>
              </div>

              <div className="flex flex-col gap-3 pt-4 border-t border-border">
                <p className="text-sm font-medium text-muted-foreground">Phase 3: Completion</p>
                <div className="flex gap-3">
                  <Button
                    onClick={handleComplete}
                    disabled={isPending || showing.status !== 'confirmed'}
                    className="bg-emerald-600 hover:bg-emerald-700 text-white"
                  >
                    Mark as Completed
                  </Button>
                </div>
              </div>

              <div className="flex flex-col gap-3 pt-4 border-t border-border">
                <p className="text-sm font-medium text-red-400">Exception Handling</p>
                <div className="flex gap-3">
                  <Button
                    onClick={handleCancel}
                    disabled={isPending || showing.status === 'completed' || showing.status === 'cancelled'}
                    variant="outline"
                    className="border-border text-muted-foreground hover:bg-muted hover:text-foreground"
                  >
                    Cancel Showing
                  </Button>
                  <Button
                    onClick={handleBypass}
                    disabled={isPending || showing.status === 'completed' || showing.status === 'cancelled' || showing.is_suspicious_bypass}
                    variant="outline"
                    className="border-red-500/50 text-red-400 hover:bg-red-500/10"
                  >
                    <ShieldAlert className="h-4 w-4 mr-2" /> Flag Suspicious Bypass
                  </Button>
                </div>
              </div>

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
                    <Link href={`/dashboard/listings/${showing.listing_id}/edit`} className="text-sm text-indigo-400 hover:underline">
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
                  <p className="text-xs font-medium text-red-400 flex items-center gap-1 mb-1">
                    <ShieldAlert className="h-3.5 w-3.5" /> Bypass Note
                  </p>
                  <p className="text-xs text-muted-foreground bg-red-500/5 p-2 rounded border border-red-500/10">
                    {showing.bypass_note}
                  </p>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
