'use client';

import React, { useState, useTransition } from 'react';
import Link from 'next/link';
import { renewLease } from '@Gezalink/api';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { CalendarDays, Clock, FileText, ArrowLeft, RefreshCw, AlertTriangle } from 'lucide-react';

const STATUS_COLORS: Record<string, string> = {
  upcoming: 'bg-indigo-500/10 text-indigo-400 border-indigo-500/20',
  notified: 'bg-amber-500/10 text-amber-400 border-amber-500/20',
  lapsed: 'bg-red-500/10 text-red-400 border-red-500/20',
  renewed: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
};

export function LeaseDetail({ lease }: { lease: any }) {
  const [isPending, startTransition] = useTransition();
  const [renewOpen, setRenewOpen] = useState(false);
  const [newStart, setNewStart] = useState('');
  const [newEnd, setNewEnd] = useState('');

  const now = new Date();
  const renewalDue = new Date(lease.renewal_due_at);
  const daysUntilDue = Math.ceil((renewalDue.getTime() - now.getTime()) / (1000 * 60 * 60 * 24));

  const canRenew = lease.renewal_status !== 'renewed';

  const handleRenew = () => {
    if (!newStart || !newEnd) return;
    startTransition(async () => {
      const res = await renewLease(lease.id, new Date(newStart), new Date(newEnd));
      if (res?.error) {
        alert(res.error);
      } else {
        setRenewOpen(false);
      }
    });
  };

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <Link href="/dashboard/lease-contracts">
          <Button variant="ghost" size="icon" className="text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-5 w-5" />
          </Button>
        </Link>
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Lease Detail</h1>
          <p className="text-sm text-muted-foreground">Manage contract timeline and renewals</p>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <div className="xl:col-span-2 space-y-6">
          <Card className="bg-card border-border shadow-none">
            <CardHeader className="border-b border-border pb-4">
              <div className="flex items-center justify-between">
                <div>
                  <CardTitle className="text-lg text-foreground">Contract Information</CardTitle>
                  <CardDescription className="text-muted-foreground mt-1">
                    <Link href={`/dashboard/listings/${lease.listing_id}`} className="text-indigo-400 hover:underline">
                      {lease.listing.title}
                    </Link>
                    {' • '}{lease.listing.sub_city.name}
                  </CardDescription>
                </div>
                <Badge variant="outline" className={`capitalize px-3 py-1 ${STATUS_COLORS[lease.renewal_status]}`}>
                  {lease.renewal_status}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="pt-6">
              <div className="grid grid-cols-2 md:grid-cols-3 gap-6">
                <div>
                  <div className="text-xs font-medium text-muted-foreground mb-1">Lease Start</div>
                  <div className="text-sm font-medium text-foreground flex items-center gap-2">
                    <CalendarDays className="h-4 w-4 text-muted-foreground" />
                    {new Date(lease.lease_start).toLocaleDateString()}
                  </div>
                </div>
                <div>
                  <div className="text-xs font-medium text-muted-foreground mb-1">Lease End</div>
                  <div className="text-sm font-medium text-foreground flex items-center gap-2">
                    <CalendarDays className="h-4 w-4 text-muted-foreground" />
                    {new Date(lease.lease_end).toLocaleDateString()}
                  </div>
                </div>
                <div>
                  <div className="text-xs font-medium text-muted-foreground mb-1">Renewal Due (60d prior)</div>
                  <div className={`text-sm font-medium flex items-center gap-2 ${daysUntilDue < 0 && canRenew ? 'text-red-400' : 'text-foreground'}`}>
                    <Clock className="h-4 w-4" />
                    {new Date(lease.renewal_due_at).toLocaleDateString()}
                    {canRenew && (
                      <span className="text-xs ml-2 opacity-70">
                        ({daysUntilDue > 0 ? `in ${daysUntilDue}d` : `${Math.abs(daysUntilDue)}d ago`})
                      </span>
                    )}
                  </div>
                </div>
                {lease.tenant && (
                  <div className="col-span-full border-t border-border pt-4 mt-2">
                    <div className="text-xs font-medium text-muted-foreground mb-1">Tenant Profile</div>
                    <div className="text-sm text-foreground">{lease.tenant.full_name}</div>
                    <div className="text-xs font-mono text-muted-foreground mt-0.5">{lease.tenant.phone_number}</div>
                  </div>
                )}
              </div>

              {canRenew && (
                <div className="mt-8 flex justify-end">
                  <Dialog open={renewOpen} onOpenChange={setRenewOpen}>
                    <DialogTrigger render={<Button className="bg-indigo-600 hover:bg-indigo-700 text-white" />}>
                      <RefreshCw className="h-4 w-4 mr-2" /> Renew Lease
                    </DialogTrigger>
                    <DialogContent className="bg-card border-border text-foreground">
                      <DialogHeader>
                        <DialogTitle>Renew Lease Contract</DialogTitle>
                        <DialogDescription className="text-muted-foreground">
                          This will mark the current lease as renewed and create a new contract tracking the upcoming period. The tenant and property remain linked.
                        </DialogDescription>
                      </DialogHeader>
                      <div className="space-y-4 py-4">
                        <div className="grid grid-cols-2 gap-4">
                          <div className="space-y-2">
                            <label className="text-sm font-medium text-muted-foreground">New Lease Start</label>
                            <Input
                              type="date"
                              value={newStart}
                              onChange={e => setNewStart(e.target.value)}
                              className="bg-background border-border text-foreground [color-scheme:dark]"
                            />
                          </div>
                          <div className="space-y-2">
                            <label className="text-sm font-medium text-muted-foreground">New Lease End</label>
                            <Input
                              type="date"
                              value={newEnd}
                              onChange={e => setNewEnd(e.target.value)}
                              className="bg-background border-border text-foreground [color-scheme:dark]"
                            />
                          </div>
                        </div>
                        {newStart && newEnd && (
                          <div className="bg-indigo-500/10 border border-indigo-500/20 rounded-md p-3 mt-4">
                            <p className="text-sm text-indigo-400 flex items-center gap-2">
                              <AlertTriangle className="h-4 w-4" />
                              Next renewal will be due 60 days before {new Date(newEnd).toLocaleDateString()}
                            </p>
                          </div>
                        )}
                      </div>
                      <DialogFooter>
                        <Button variant="ghost" onClick={() => setRenewOpen(false)} className="text-muted-foreground hover:text-foreground">Cancel</Button>
                        <Button onClick={handleRenew} disabled={!newStart || !newEnd || isPending} className="bg-indigo-600 hover:bg-indigo-700 text-white">
                          {isPending ? 'Processing...' : 'Confirm Renewal'}
                        </Button>
                      </DialogFooter>
                    </DialogContent>
                  </Dialog>
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card className="bg-card border-border shadow-none h-full">
            <CardHeader className="border-b border-border pb-4">
              <CardTitle className="text-lg text-foreground flex items-center gap-2">
                <FileText className="h-5 w-5 text-muted-foreground" />
                Renewal Audit Log
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-4 max-h-[500px] overflow-y-auto">
              <div className="space-y-4">
                {lease.logs.length === 0 ? (
                  <p className="text-sm text-muted-foreground text-center py-8">No events recorded.</p>
                ) : (
                  lease.logs.map((log: any) => (
                    <div key={log.id} className="border-l-2 border-border pl-4 pb-4 last:pb-0 relative">
                      <div className="absolute w-2 h-2 rounded-full bg-muted-foreground/30 -left-[5px] top-1.5" />
                      <div className="text-xs text-muted-foreground mb-1">{new Date(log.created_at).toLocaleString()}</div>
                      <div className="text-sm font-medium text-muted-foreground capitalize">{log.action.replace('_', ' ')}</div>
                      {log.note && <div className="text-sm text-muted-foreground mt-1">{log.note}</div>}
                    </div>
                  ))
                )}
              </div>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
