'use client';

import React, { useTransition } from 'react';
import Link from 'next/link';
import { updateLeadStatus } from '@kiraylink/api';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Card, CardHeader, CardTitle, CardContent } from '@/components/ui/card';
import { ArrowLeft, User, Phone, MapPin, Building2, CheckCircle, Clock, AlertTriangle, ShieldCheck, PhoneCall, Mail } from 'lucide-react';

export function LeadDetail({ lead }: { lead: any }) {
  const [isPending, startTransition] = useTransition();

  const handleStatusUpdate = (status: 'unlocked' | 'contacted' | 'converted' | 'archived') => {
    startTransition(async () => {
      const res = await updateLeadStatus(lead.id, status);
      if (res?.error) {
        alert(res.error);
      }
    });
  };

  const diff = new Date(lead.sla_due_at).getTime() - Date.now();
  const isBreached = lead.sla_breached || diff < 0;

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <Link href="/dashboard/leads">
          <Button variant="ghost" size="icon" className="text-zinc-400 hover:text-white">
            <ArrowLeft className="h-4 w-4" />
          </Button>
        </Link>
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-zinc-100">Lead Detail</h1>
          <p className="text-sm text-zinc-400">Manage prospect communication and update status.</p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        <div className="md:col-span-2 space-y-6">
          <Card className="bg-zinc-900 border-zinc-800 shadow-none">
            <CardHeader className="border-b border-zinc-800 pb-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  <CardTitle className="text-lg font-medium text-zinc-100">Prospect Message</CardTitle>
                  {lead.allow_direct_call && (
                    <Badge variant="outline" className="bg-rose-500/10 text-rose-400 border-rose-500/20 text-xs gap-1 py-1">
                      <PhoneCall className="h-3 w-3" /> Call Now Priority
                    </Badge>
                  )}
                </div>
                <Badge variant="outline" className="bg-zinc-950 border-zinc-800 text-zinc-400">
                  Received {new Date(lead.created_at).toLocaleString()}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="pt-6">
              <p className="text-zinc-300 whitespace-pre-wrap">{lead.message}</p>
              
              {lead.tc_accepted_at && (
                <div className="mt-6 flex items-center gap-2 text-xs text-emerald-500/80 bg-emerald-500/10 p-3 rounded-lg border border-emerald-500/20">
                  <ShieldCheck className="h-4 w-4" />
                  Anti-Leakage Protocol Terms Accepted: {new Date(lead.tc_accepted_at).toLocaleString()}
                </div>
              )}
            </CardContent>
          </Card>

          <Card className="bg-zinc-900 border-zinc-800 shadow-none">
            <CardHeader className="border-b border-zinc-800 pb-4">
              <CardTitle className="text-lg font-medium text-zinc-100">Status Update</CardTitle>
            </CardHeader>
            <CardContent className="pt-6">
              <div className="flex flex-wrap gap-3">
                <Button 
                  onClick={() => handleStatusUpdate('unlocked')} 
                  disabled={isPending || lead.status !== 'new'}
                  className="bg-emerald-600 hover:bg-emerald-700 text-white"
                >
                  Mark Unlocked
                </Button>
                <Button 
                  onClick={() => handleStatusUpdate('contacted')} 
                  disabled={isPending || lead.status === 'converted' || lead.status === 'archived'}
                  variant="outline"
                  className="border-amber-500/50 text-amber-500 hover:bg-amber-500/10"
                >
                  Mark Contacted
                </Button>
                <Button 
                  onClick={() => handleStatusUpdate('converted')} 
                  disabled={isPending || lead.status === 'converted' || lead.status === 'archived'}
                  variant="outline"
                  className="border-cyan-500/50 text-cyan-500 hover:bg-cyan-500/10"
                >
                  Mark Converted
                </Button>
                <Button 
                  onClick={() => handleStatusUpdate('archived')} 
                  disabled={isPending || lead.status === 'archived'}
                  variant="outline"
                  className="border-zinc-700 text-zinc-400 hover:bg-zinc-800"
                >
                  Archive Lead
                </Button>
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card className="bg-zinc-900 border-zinc-800 shadow-none">
            <CardContent className="pt-6 space-y-4">
              <div className="flex items-center gap-3">
                <div className="h-10 w-10 rounded-full bg-zinc-800 flex items-center justify-center">
                  <User className="h-5 w-5 text-zinc-400" />
                </div>
                <div>
                  <p className="text-sm font-medium text-zinc-200">{lead.prospect_name}</p>
                  <div className="flex items-center gap-1.5 mt-0.5 text-xs text-zinc-400">
                    <Phone className="h-3 w-3" />
                    {lead.status === 'new' ? 'Unlock to view contact' : lead.prospect_contact}
                  </div>
                  {lead.status !== 'new' && lead.prospect_email && (
                    <div className="flex items-center gap-1.5 mt-0.5 text-xs text-zinc-400">
                      <Mail className="h-3 w-3" />
                      {lead.prospect_email}
                    </div>
                  )}
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className="bg-zinc-900 border-zinc-800 shadow-none">
            <CardContent className="pt-6 space-y-4">
              <div>
                <p className="text-xs font-medium text-zinc-500 uppercase tracking-wider mb-2">SLA Status</p>
                <div className={`flex items-center gap-2 p-3 rounded border ${isBreached ? 'bg-red-500/10 border-red-500/20 text-red-400' : 'bg-zinc-950 border-zinc-800 text-emerald-400'}`}>
                  {isBreached ? <AlertTriangle className="h-5 w-5" /> : <Clock className="h-5 w-5" />}
                  <span className="text-sm font-medium">
                    {isBreached ? 'SLA Breached' : 'Within SLA'}
                  </span>
                </div>
              </div>
              
              <div className="pt-2">
                <p className="text-xs font-medium text-zinc-500 uppercase tracking-wider mb-2">Target Property</p>
                <div className="flex items-start gap-3">
                  <Building2 className="h-4 w-4 text-zinc-400 mt-0.5" />
                  <div>
                    <Link href={`/dashboard/listings/${lead.listing_id}/edit`} className="text-sm text-indigo-400 hover:underline">
                      {lead.listing.title}
                    </Link>
                    <p className="text-xs text-zinc-500 mt-1">{lead.listing.price} ETB</p>
                    <p className="text-xs text-zinc-500 flex items-center gap-1 mt-1">
                      <MapPin className="h-3 w-3" />
                      {lead.listing.sub_city.name}
                    </p>
                  </div>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
