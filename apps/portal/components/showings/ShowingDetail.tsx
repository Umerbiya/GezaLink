'use client';

import React, { useTransition } from 'react';
import Link from 'next/link';
import { cancelShowing, flagBypass } from '@Gezalink/api';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { ArrowLeft, User, Phone, MapPin, Building2, ShieldAlert } from 'lucide-react';

export function ShowingDetail({ showing }: { showing: any }) {
  const [isPending, startTransition] = useTransition();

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
                <CardTitle className="text-lg font-medium text-foreground">Oversight</CardTitle>
                <Badge variant="outline" className="bg-background border-border text-muted-foreground capitalize">
                  Status: {showing.status}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="pt-6 space-y-6">

              <p className="text-sm text-muted-foreground bg-muted/40 border border-border/60 rounded px-3 py-2">
                Scheduling and execution (Start Showing, code verification, completion) happen in the
                availability calendar and the field app. This screen is read-only oversight — only
                exception handling is available here.
              </p>

              <div className="flex flex-col gap-3 pt-2">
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
