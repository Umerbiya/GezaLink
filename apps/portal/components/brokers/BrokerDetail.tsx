'use client';

import React, { useState, useTransition } from 'react';
import { updateBrokerTier, toggleBrokerStatus, toggleComplianceFlag, errorMessage } from '@Gezalink/api';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog, DialogContent, DialogHeader,
  DialogTitle, DialogFooter, DialogDescription,
} from '@/components/ui/dialog';
import {
  Select, SelectContent, SelectItem,
  SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Loader2, Shield, MapPin, AlertTriangle, Star, CheckCircle2, TrendingUp, XCircle } from 'lucide-react';

const TIER_COLORS: Record<string, string> = {
  standard: 'bg-zinc-500/10 text-muted-foreground border-muted-foreground/20',
  verified: 'bg-indigo-500/10 text-indigo-400 border-indigo-500/20',
  premium: 'bg-amber-500/10 text-amber-400 border-amber-500/20',
};

interface BrokerDetailProps {
  broker: any;
  actorRole: string;
}

export function BrokerDetail({ broker, actorRole }: BrokerDetailProps) {
  const [tierLoading, startTierTransition] = useTransition();
  const [statusLoading, startStatusTransition] = useTransition();
  const [complianceLoading, startComplianceTransition] = useTransition();

  const [tierModal, setTierModal] = useState<string | null>(null);
  const [tierError, setTierError] = useState<string | null>(null);

  const [statusError, setStatusError] = useState<string | null>(null);

  const canEditTier = actorRole === 'super_admin' || actorRole === 'city_admin';

  const handleTierUpdate = () => {
    if (!tierModal) return;
    setTierError(null);
    startTierTransition(async () => {
      const res = await updateBrokerTier(broker.id, tierModal as any);
      if (res.error) setTierError(errorMessage(res.error));
      else setTierModal(null);
    });
  };

  const handleStatusToggle = (checked: boolean) => {
    setStatusError(null);
    startStatusTransition(async () => {
      const res = await toggleBrokerStatus(broker.id, checked);
      if (res.error) setStatusError(errorMessage(res.error));
    });
  };

  const handleComplianceToggle = (checked: boolean) => {
    startComplianceTransition(async () => {
      await toggleComplianceFlag(broker.id, checked);
    });
  };

  return (
    <div className="space-y-6 max-w-4xl">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
        <div className="flex items-center gap-4">
          <div className="h-16 w-16 rounded-full bg-muted flex items-center justify-center text-muted-foreground text-2xl font-bold shrink-0">
            {broker.profile.full_name.charAt(0).toUpperCase()}
          </div>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground flex items-center gap-2">
              {broker.profile.full_name}
              {broker.compliance_flag && (
                <Badge variant="outline" className="bg-red-500/10 text-red-400 border-red-500/20 ml-2">
                  <AlertTriangle className="h-3 w-3 mr-1" /> Flagged
                </Badge>
              )}
            </h1>
            <p className="text-sm text-muted-foreground flex items-center gap-2 mt-1">
              <MapPin className="h-4 w-4" />
              {broker.primary_sub_city.name}, {broker.primary_sub_city.city.name}
            </p>
          </div>
        </div>
      </div>

      {statusError && (
        <div className="p-4 rounded-lg border border-red-500/20 bg-red-500/10 text-red-400 text-sm flex items-start gap-2">
          <XCircle className="h-5 w-5 shrink-0" />
          <p>{statusError}</p>
        </div>
      )}

      <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
        {/* Main Info */}
        <div className="md:col-span-2 space-y-6">
          <Card className="bg-card border-border shadow-none">
            <CardHeader>
              <CardTitle className="text-base text-foreground flex items-center gap-2">
                <Shield className="h-4 w-4 text-indigo-400" /> Account Status
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-6">
              <div className="grid grid-cols-2 gap-6">
                <div className="space-y-2">
                  <p className="text-xs font-medium text-muted-foreground">Current Tier</p>
                  <div className="flex items-center gap-3">
                    <Badge variant="outline" className={`capitalize ${TIER_COLORS[broker.tier]}`}>
                      {broker.tier}
                    </Badge>
                    {canEditTier && (
                      <Button variant="ghost" size="sm" onClick={() => setTierModal(broker.tier)} className="text-xs text-indigo-400 hover:text-indigo-300">
                        Change
                      </Button>
                    )}
                  </div>
                </div>
                <div className="space-y-2">
                  <p className="text-xs font-medium text-muted-foreground">Performance Rating</p>
                  <div className="flex items-center gap-1.5">
                    <Star className="h-4 w-4 text-amber-400 fill-amber-400" />
                    <span className="text-lg font-medium text-foreground">{broker.performance_rating}</span>
                    <span className="text-xs text-muted-foreground">/ 5.00</span>
                  </div>
                </div>
              </div>

              <div className="space-y-4">
                <div className="flex items-center justify-between p-4 rounded-lg bg-background border border-border">
                  <div>
                    <p className="text-sm font-medium text-foreground">Active Status</p>
                    <p className="text-xs text-muted-foreground">Broker can log in and manage listings.</p>
                  </div>
                  <Switch checked={broker.is_active} onCheckedChange={handleStatusToggle} disabled={statusLoading} />
                </div>

                <div className="flex items-center justify-between p-4 rounded-lg bg-background border border-border">
                  <div>
                    <p className="text-sm font-medium text-red-400 flex items-center gap-2">
                      <AlertTriangle className="h-4 w-4" /> Compliance Flag
                    </p>
                    <p className="text-xs text-muted-foreground mt-1">Blocks broker from creating new listings.</p>
                  </div>
                  <Switch checked={broker.compliance_flag} onCheckedChange={handleComplianceToggle} disabled={complianceLoading} />
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className="bg-card border-border shadow-none">
            <CardHeader>
              <CardTitle className="text-base text-foreground flex items-center gap-2">
                <TrendingUp className="h-4 w-4 text-indigo-400" /> Activity Summary
              </CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-2 gap-4">
                <div className="p-4 rounded-lg bg-background border border-border">
                  <p className="text-xs text-muted-foreground mb-1">Managed Listings</p>
                  <p className="text-2xl font-bold text-foreground">{broker._count.listings}</p>
                </div>
                <div className="p-4 rounded-lg bg-background border border-border">
                  <p className="text-xs text-muted-foreground mb-1">Closed Deals</p>
                  <p className="text-2xl font-bold text-foreground">{broker.dealHistory.length}</p>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Sidebar Info */}
        <div className="space-y-6">
          <Card className="bg-card border-border shadow-none">
            <CardHeader>
              <CardTitle className="text-sm text-foreground">Contact & Management</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4 text-sm">
              <div>
                <p className="text-xs text-muted-foreground mb-1">Phone Number</p>
                <p className="font-mono text-foreground">{broker.profile.phone_number}</p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground mb-1">Registered On</p>
                <p className="text-foreground">{new Date(broker.created_at).toLocaleDateString()}</p>
              </div>
              <div>
                <p className="text-xs text-muted-foreground mb-1">Managed By (SubCity Admin)</p>
                <div className="flex items-center gap-2 mt-1">
                  <div className="h-6 w-6 rounded-full bg-muted flex items-center justify-center text-xs text-muted-foreground">
                    {broker.managed_by_subcity_admin.profile.full_name.charAt(0)}
                  </div>
                  <span className="text-foreground">{broker.managed_by_subcity_admin.profile.full_name}</span>
                </div>
              </div>
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Tier Modal */}
      <Dialog open={!!tierModal} onOpenChange={() => setTierModal(null)}>
        <DialogContent className="bg-background border-border text-foreground">
          <DialogHeader>
            <DialogTitle>Change Broker Tier</DialogTitle>
            <DialogDescription className="text-muted-foreground">
              Update the broker's operational tier. Promoting to Premium will affect commission splits.
            </DialogDescription>
          </DialogHeader>
          <div className="py-4 space-y-4">
            <Select value={tierModal!} onValueChange={setTierModal}>
              <SelectTrigger className="bg-card border-border text-foreground">
                <SelectValue />
              </SelectTrigger>
              <SelectContent className="bg-card border-border text-foreground">
                <SelectItem value="standard" className="focus:bg-muted">Standard</SelectItem>
                <SelectItem value="verified" className="focus:bg-muted">Verified</SelectItem>
                <SelectItem value="premium" className="focus:bg-muted">Premium</SelectItem>
              </SelectContent>
            </Select>

            {tierModal === 'premium' && broker.tier !== 'premium' && (
              <div className="p-3 bg-amber-500/10 border border-amber-500/20 rounded-md text-amber-400 text-sm flex items-start gap-2">
                <AlertTriangle className="h-5 w-5 shrink-0" />
                <p>Promoting to Premium will grant this broker priority access and higher commission splits. Please ensure all off-platform verifications are complete.</p>
              </div>
            )}

            {tierError && <p className="text-sm text-red-400">{tierError}</p>}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setTierModal(null)} className="text-muted-foreground">Cancel</Button>
            <Button onClick={handleTierUpdate} disabled={tierLoading || tierModal === broker.tier} className="bg-indigo-600 hover:bg-indigo-700 text-white">
              {tierLoading && <Loader2 className="h-4 w-4 animate-spin mr-2" />}
              Update Tier
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
