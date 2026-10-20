'use client';

import React, { useState, useTransition } from 'react';
import Link from 'next/link';
import { resolveDispute } from '@Gezalink/api';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { ArrowLeft, ShieldAlert, FileText, SplitSquareHorizontal, CheckCircle2 } from 'lucide-react';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';

const STATUS_COLORS: Record<string, string> = {
  pending: 'bg-amber-500/10 text-amber-400 border-amber-500/20',
  refunded_to_tenant: 'bg-indigo-500/10 text-indigo-400 border-indigo-500/20',
  released_to_platform: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
  split: 'bg-blue-500/10 text-blue-400 border-blue-500/20',
  no_action: 'bg-muted text-muted-foreground',
  payout_released: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20',
  payout_rejected: 'bg-red-500/10 text-red-400 border-red-500/20',
};

const SUBJECT_TITLE: Record<string, string> = { showing: 'Bypass Review', deal: 'Deal Dispute', payout: 'Payout Dispute' };

const RESOLUTION_BUTTON: Record<string, { label: string; className: string; icon: 'back' | 'check' | 'split' }> = {
  refunded_to_tenant: { label: 'Refund to Tenant', className: 'text-indigo-400', icon: 'back' },
  released_to_platform: { label: 'Release to Platform', className: 'text-emerald-400', icon: 'check' },
  split: { label: 'Split Funds', className: 'text-blue-400', icon: 'split' },
  no_action: { label: 'Close: no action needed', className: 'text-muted-foreground', icon: 'check' },
  payout_released: { label: 'Release the hold: payout may proceed', className: 'text-emerald-400', icon: 'check' },
  payout_rejected: { label: 'Release the hold and reject the payout', className: 'text-red-400', icon: 'back' },
};

export function DisputeDetail({ dispute }: { dispute: any }) {
  const [isPending, startTransition] = useTransition();
  const [actionOpen, setActionOpen] = useState(false);
  const [resolutionType, setResolutionType] = useState<string>('');
  const [note, setNote] = useState('');

  // Split amounts
  const [tenantSplit, setTenantSplit] = useState<string>('');
  const [platformSplit, setPlatformSplit] = useState<string>('');

  const frozenValue = dispute.frozen_amount == null ? 0 : parseFloat(dispute.frozen_amount);

  const openResolution = (type: string) => {
    setResolutionType(type);
    setNote('');
    setTenantSplit('');
    setPlatformSplit('');
    setActionOpen(true);
  };

  const handleSplitChange = (val: string, target: 'tenant' | 'platform') => {
    const num = parseFloat(val) || 0;
    if (target === 'tenant') {
      setTenantSplit(val);
      setPlatformSplit((frozenValue - num).toString());
    } else {
      setPlatformSplit(val);
      setTenantSplit((frozenValue - num).toString());
    }
  };

  const submitResolution = () => {
    if (!note) return;

    startTransition(async () => {
      let splits;
      if (resolutionType === 'split') {
        const t = parseFloat(tenantSplit) || 0;
        const p = parseFloat(platformSplit) || 0;
        if (Math.abs((t + p) - frozenValue) > 0.01) {
          alert('Splits must equal the frozen amount.');
          return;
        }
        splits = { tenant: t, platform: p };
      }

      const res = await resolveDispute(dispute.id, resolutionType, note, splits);
      if (res?.error) {
        alert(res.error.message);
      } else {
        setActionOpen(false);
      }
    });
  };

  const canResolve = dispute.status === 'pending';

  return (
    <div className="space-y-6">
      <div className="flex items-center gap-4">
        <Link href="/admin/disputes">
          <Button variant="ghost" size="icon" className="text-muted-foreground hover:text-foreground">
            <ArrowLeft className="h-5 w-5" />
          </Button>
        </Link>
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-foreground">Dispute File</h1>
          <p className="text-sm text-muted-foreground font-mono text-xs">{dispute.id}</p>
        </div>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        <div className="xl:col-span-2 space-y-6">
          <Card className="bg-card border-border shadow-none">
            <CardHeader className="border-b border-border pb-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-2 text-lg text-foreground font-semibold">
                  <ShieldAlert className="h-5 w-5 text-amber-500" /> {SUBJECT_TITLE[dispute.subject_type] ?? 'Dispute'}
                </div>
                <Badge variant="outline" className={`capitalize px-3 py-1 ${STATUS_COLORS[dispute.status]}`}>
                  {dispute.status.replace(/_/g, ' ')}
                </Badge>
              </div>
            </CardHeader>
            <CardContent className="pt-6 space-y-6">
              <div className="grid grid-cols-2 md:grid-cols-3 gap-6">
                <div>
                  <div className="text-xs font-medium text-muted-foreground mb-1">Frozen Amount</div>
                  <div className="text-lg font-medium text-amber-400 font-mono">
                    {dispute.frozen_amount == null
                      ? 'Nothing frozen'
                      : `${Number(dispute.frozen_amount).toLocaleString('en-US', { minimumFractionDigits: 2 })} ETB`}
                  </div>
                </div>
                <div className="col-span-2">
                  <div className="text-xs font-medium text-muted-foreground mb-1">Reason / Initial Note</div>
                  <div className="text-sm text-muted-foreground italic border-l-2 border-border pl-3">
                    {dispute.reason}
                  </div>
                </div>
              </div>

              <div className="border-t border-border pt-6">
                <h3 className="text-sm font-medium text-foreground mb-4">Underlying Context</h3>
                {dispute.showing_request ? (
                  <div className="grid grid-cols-2 gap-4">
                    <div className="bg-background p-3 rounded-md border border-border">
                      <div className="text-xs text-muted-foreground">Property</div>
                      <Link href={`/admin/listings/${dispute.showing_request.listing.id}`} className="text-sm text-indigo-400 hover:underline">
                        {dispute.showing_request.listing.title}
                      </Link>
                    </div>
                    <div className="bg-background p-3 rounded-md border border-border">
                      <div className="text-xs text-muted-foreground">Tenant (Client)</div>
                      <div className="text-sm text-muted-foreground">{dispute.showing_request.customer.full_name}</div>
                    </div>
                    <div className="bg-background p-3 rounded-md border border-border">
                      <div className="text-xs text-muted-foreground">Listing Local Broker</div>
                      <div className="text-sm text-muted-foreground">
                        {dispute.showing_request.listing.local_broker?.full_name || 'N/A'}
                      </div>
                    </div>
                    <div className="bg-background p-3 rounded-md border border-border">
                      <div className="text-xs text-muted-foreground">Showing ID</div>
                      <Link href={`/admin/showings/${dispute.showing_request.id}`} className="text-sm text-muted-foreground font-mono hover:underline">
                        {dispute.showing_request.id.split('-')[0]}
                      </Link>
                    </div>
                  </div>
                ) : (
                  <div className="bg-background p-3 rounded-md border border-border">
                    <div className="text-xs text-muted-foreground capitalize">{dispute.subject_type}</div>
                    <Link href={dispute.subject.href} className="text-sm text-indigo-400 hover:underline">
                      {dispute.subject.label}
                    </Link>
                    {dispute.subject_type === 'payout' && (
                      <p className="mt-2 text-xs text-muted-foreground">
                        The payout is on hold while this dispute is open: it cannot be approved, submitted or settled.
                      </p>
                    )}
                  </div>
                )}
              </div>

              {canResolve && (
                <div className="border-t border-border pt-6">
                  <h3 className="text-sm font-medium text-foreground mb-4">Resolution Options</h3>
                  <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                    {(dispute.resolutions as string[]).map((r) => {
                      const def = RESOLUTION_BUTTON[r];
                      if (!def) return null;
                      return (
                        <Button key={r} onClick={() => openResolution(r)} className={`bg-muted hover:bg-muted-foreground/20 justify-start ${def.className}`}>
                          {def.icon === 'split' ? <SplitSquareHorizontal className="h-4 w-4 mr-2" /> : def.icon === 'back' ? <ArrowLeft className="h-4 w-4 mr-2" /> : <CheckCircle2 className="h-4 w-4 mr-2" />}
                          {def.label}
                        </Button>
                      );
                    })}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>

        <div className="space-y-6">
          <Card className="bg-card border-border shadow-none">
            <CardHeader className="border-b border-border pb-4">
              <CardTitle className="text-lg text-foreground flex items-center gap-2">
                <FileText className="h-5 w-5 text-muted-foreground" />
                Audit Trail
              </CardTitle>
            </CardHeader>
            <CardContent className="pt-4 max-h-[500px] overflow-y-auto">
              <div className="space-y-4">
                {dispute.logs.length === 0 ? (
                  <p className="text-sm text-muted-foreground text-center py-8">No events recorded.</p>
                ) : (
                  dispute.logs.map((log: any) => (
                    <div key={log.id} className="border-l-2 border-border pl-4 pb-4 last:pb-0 relative">
                      <div className="absolute w-2 h-2 rounded-full bg-muted-foreground/30 -left-[5px] top-1.5" />
                      <div className="text-xs text-muted-foreground mb-1 flex justify-between">
                        <span>{new Date(log.created_at).toLocaleString()}</span>
                        <span className="font-medium text-muted-foreground">{log.actor?.full_name || 'System'}</span>
                      </div>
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

      <Dialog open={actionOpen} onOpenChange={setActionOpen}>
        <DialogContent className="bg-card border-border text-foreground">
          <DialogHeader>
            <DialogTitle className="capitalize">Resolve: {resolutionType.replace(/_/g, ' ')}</DialogTitle>
            <DialogDescription className="text-muted-foreground">
              Confirm the outcome of this dispute. {dispute.frozen_amount == null ? 'Nothing is frozen on it.' : `The total frozen amount is ${frozenValue.toLocaleString()} ETB.`} This action is irreversible.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4 py-4">
            {resolutionType === 'split' && (
              <div className="grid grid-cols-2 gap-4 bg-background p-3 rounded border border-border">
                <div className="space-y-1">
                  <label className="text-xs text-muted-foreground font-medium">Tenant Refund</label>
                  <Input
                    type="number"
                    value={tenantSplit}
                    onChange={e => handleSplitChange(e.target.value, 'tenant')}
                    className="bg-card border-border"
                  />
                </div>
                <div className="space-y-1">
                  <label className="text-xs text-muted-foreground font-medium">Platform Keep</label>
                  <Input
                    type="number"
                    value={platformSplit}
                    onChange={e => handleSplitChange(e.target.value, 'platform')}
                    className="bg-card border-border"
                  />
                </div>
              </div>
            )}

            <div className="space-y-2">
              <label className="text-sm font-medium text-muted-foreground">Resolution Note</label>
              <textarea
                value={note}
                onChange={(e: any) => setNote(e.target.value)}
                placeholder="Detail the findings and reason for this decision..."
                className="flex w-full rounded-md border px-3 py-2 text-sm bg-background border-border min-h-[100px] resize-none text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500"
              />
            </div>
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setActionOpen(false)} className="text-muted-foreground hover:text-foreground">Cancel</Button>
            <Button onClick={submitResolution} disabled={!note || isPending} className="bg-indigo-600 hover:bg-indigo-700 text-white">
              {isPending ? 'Processing...' : 'Confirm Resolution'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
