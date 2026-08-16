'use client';

import React, { useState, useTransition } from 'react';
import Link from 'next/link';
import { updateBrokerTier, toggleBrokerStatus, toggleComplianceFlag, errorMessage, type BrokerIntegrityMetrics } from '@Gezalink/api';
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import { Separator } from '@/components/ui/separator';
import {
  Dialog, DialogContent, DialogHeader,
  DialogTitle, DialogFooter, DialogDescription,
} from '@/components/ui/dialog';
import {
  Select, SelectContent, SelectItem,
  SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import {
  Loader2, MapPin, AlertTriangle, Star, CheckCircle2, Snowflake,
  ArrowLeft, ChevronRight, Phone, Mail, CalendarDays, Copy, Check, Clock,
} from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { UserAvatar, StatusBadge, VerificationBadge, formatDate } from '@/components/users/user-meta';
import { TierBadge, formatETB } from './broker-meta';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

const AUDIT_ACTION_LABELS: Record<string, string> = {
  admin_override: 'Admin Action',
  broker_tier_changed: 'Tier Changed',
  status_change: 'Status Change',
};

const AUDIT_TONE: Record<string, string> = {
  broker_tier_changed: 'bg-indigo-500/15 text-indigo-600 dark:text-indigo-400',
  admin_override: 'bg-amber-500/15 text-amber-600 dark:text-amber-400',
};

/** One integrity-metric row: percentage + supporting count, tinted by severity.
 *  A zero denominator reads as "no data" rather than a misleading 0%. */
function MetricRow({ label, hint, rate, den }: { label: string; hint: string; rate: number; den: number }) {
  const noData = den === 0;
  const pct = Math.round(rate * 100);
  const tone = noData
    ? 'text-muted-foreground'
    : pct >= 30
      ? 'text-red-600 dark:text-red-400'
      : pct >= 10
        ? 'text-amber-600 dark:text-amber-400'
        : 'text-foreground';
  return (
    <div className="flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="text-sm text-foreground">{label}</p>
        <p className="text-xs text-muted-foreground mt-0.5">{hint}</p>
      </div>
      <span className={`text-lg font-semibold tabular-nums shrink-0 ${tone}`}>
        {noData ? '—' : `${pct}%`}
      </span>
    </div>
  );
}

function CopyButton({ value }: { value: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() => {
        navigator.clipboard.writeText(value).then(() => {
          setCopied(true);
          setTimeout(() => setCopied(false), 1500);
        });
      }}
      className="text-muted-foreground/60 hover:text-foreground transition-colors shrink-0"
      title="Copy to clipboard"
    >
      {copied ? <Check className="h-3.5 w-3.5 text-emerald-500" /> : <Copy className="h-3.5 w-3.5" />}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Props
// ---------------------------------------------------------------------------

interface BrokerDetailProps {
  broker: {
    id: string;
    tier: string;
    performance_rating: string;
    is_active: boolean;
    compliance_flag: boolean;
    created_at: Date;
    profile: {
      full_name: string;
      phone_number: string;
      email?: string | null;
      identity_verification_status: string;
      identity_verified_at: Date | null;
    };
    primary_sub_city: { name: string; city: { name: string } };
    managed_by_subcity_admin: { id: string; profile: { full_name: string } };
    _count: { listings: number };
    dealHistory: Array<{ id: string; listing_title: string; closing_price: string; closed_at: Date }>;
    auditLogs: Array<{ id: string; action: string; note: string | null; created_at: Date }>;
  };
  actorRole: string;
  metrics: BrokerIntegrityMetrics | null;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

export function BrokerDetail({ broker, actorRole, metrics }: BrokerDetailProps) {
  const [tierLoading, startTierTransition] = useTransition();
  const [statusLoading, startStatusTransition] = useTransition();
  const [complianceLoading, startComplianceTransition] = useTransition();

  const [tierModal, setTierModal] = useState<string | null>(null);
  const [tierError, setTierError] = useState<string | null>(null);
  const [statusError, setStatusError] = useState<string | null>(null);
  const [freezeConfirmOpen, setFreezeConfirmOpen] = useState(false);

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

  const handleStatusToggle = () => {
    setStatusError(null);
    startStatusTransition(async () => {
      const res = await toggleBrokerStatus(broker.id, !broker.is_active);
      if (res.error) {
        setStatusError(errorMessage(res.error));
      } else {
        setFreezeConfirmOpen(false);
      }
    });
  };

  const handleComplianceToggle = (checked: boolean) => {
    startComplianceTransition(async () => {
      await toggleComplianceFlag(broker.id, checked);
    });
  };

  return (
    <div className="space-y-6">
      {/* Breadcrumb */}
      <nav className="flex items-center gap-1.5 text-xs text-muted-foreground">
        <Link href="/admin/brokers" className="hover:text-foreground transition-colors">
          Brokers
        </Link>
        <ChevronRight className="h-3 w-3" />
        <span className="text-foreground">{broker.profile.full_name}</span>
      </nav>

      {/* Profile hero */}
      <Card className="shadow-none">
        <CardContent className="pt-6">
          <div className="flex flex-col gap-5 sm:flex-row sm:items-start sm:justify-between">
            <div className="flex items-start gap-4 min-w-0">
              <Link href="/admin/brokers" className="mt-1 shrink-0">
                <Button variant="ghost" size="icon" className="text-muted-foreground hover:text-foreground -ml-2">
                  <ArrowLeft className="h-5 w-5" />
                </Button>
              </Link>
              <UserAvatar id={broker.id} name={broker.profile.full_name} size="lg" className="shadow-lg shrink-0" />
              <div className="min-w-0 pt-0.5">
                <h1 className="text-2xl font-bold tracking-tight text-foreground truncate">{broker.profile.full_name}</h1>
                <div className="mt-2 flex items-center gap-1.5 flex-wrap">
                  <TierBadge tier={broker.tier} />
                  <StatusBadge active={broker.is_active} />
                  {broker.compliance_flag && (
                    <Badge variant="outline" className="font-medium bg-red-500/10 text-red-600 border-red-500/20 dark:text-red-400">
                      <AlertTriangle className="h-3 w-3" /> Flagged
                    </Badge>
                  )}
                </div>
                <div className="mt-3 flex flex-wrap items-center gap-x-5 gap-y-1.5 text-sm text-muted-foreground">
                  <span className="inline-flex items-center gap-1.5">
                    <Phone className="h-3.5 w-3.5 shrink-0" />
                    {broker.profile.phone_number}
                    <CopyButton value={broker.profile.phone_number} />
                  </span>
                  {broker.profile.email && (
                    <span className="inline-flex items-center gap-1.5">
                      <Mail className="h-3.5 w-3.5 shrink-0" />
                      {broker.profile.email}
                      <CopyButton value={broker.profile.email} />
                    </span>
                  )}
                  <span className="inline-flex items-center gap-1.5">
                    <MapPin className="h-3.5 w-3.5 shrink-0" />
                    {broker.primary_sub_city.city.name} &rarr; {broker.primary_sub_city.name}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <CalendarDays className="h-3.5 w-3.5 shrink-0" />
                    Joined {formatDate(broker.created_at)}
                  </span>
                </div>
              </div>
            </div>

            <div className="shrink-0 self-start">
              {broker.is_active ? (
                <Button
                  variant="outline"
                  size="sm"
                  className="text-amber-600 hover:text-amber-600 hover:bg-amber-500/10 dark:text-amber-400 border-amber-500/20"
                  onClick={() => setFreezeConfirmOpen(true)}
                >
                  <Snowflake className="h-3.5 w-3.5" />
                  Freeze
                </Button>
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  className="text-emerald-600 hover:text-emerald-600 hover:bg-emerald-500/10 dark:text-emerald-400 border-emerald-500/20"
                  disabled={statusLoading}
                  onClick={handleStatusToggle}
                >
                  {statusLoading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CheckCircle2 className="h-3.5 w-3.5" />}
                  Approve
                </Button>
              )}
            </div>
          </div>
          {statusError && <p className="text-xs text-destructive mt-3">{statusError}</p>}
        </CardContent>
      </Card>

      <div className="grid grid-cols-1 xl:grid-cols-3 gap-6">
        {/* Left column — tier, verification, management */}
        <div className="xl:col-span-1 space-y-6">
          <Card className="shadow-none">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium text-muted-foreground">Tier & Performance</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              <div className="flex items-center justify-between">
                <TierBadge tier={broker.tier} />
                {canEditTier && (
                  <Button variant="ghost" size="sm" onClick={() => setTierModal(broker.tier)} className="text-xs">
                    Change
                  </Button>
                )}
              </div>
              <div className="flex items-center gap-1.5">
                <Star className="h-4 w-4 text-amber-500 fill-amber-500" />
                <span className="text-lg font-medium text-foreground">{broker.performance_rating}</span>
                <span className="text-xs text-muted-foreground">/ 5.00</span>
              </div>

              <Separator />

              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-medium text-foreground flex items-center gap-1.5">
                    <AlertTriangle className="h-3.5 w-3.5 text-red-500 dark:text-red-400" />
                    Compliance flag
                  </p>
                  <p className="text-xs text-muted-foreground mt-0.5">Blocks new listing creation.</p>
                </div>
                <Switch checked={broker.compliance_flag} onCheckedChange={handleComplianceToggle} disabled={complianceLoading} />
              </div>
            </CardContent>
          </Card>

          {/* §10 integrity metrics — read-only oversight signal. Hidden for roles
              without oversight access (metrics === null). */}
          {metrics && (
            <Card className="shadow-none">
              <CardHeader className="pb-3">
                <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                  Integrity Metrics
                  <span className="text-xs text-muted-foreground font-normal">(read-only)</span>
                </CardTitle>
                <CardDescription>Signals only — no automatic action is taken on these.</CardDescription>
              </CardHeader>
              <CardContent className="space-y-3">
                <MetricRow
                  label="Variance rate"
                  hint={`${metrics.variance_flagged}/${metrics.variance_basis} verified deals >10% below the accepted offer`}
                  rate={metrics.variance_rate}
                  den={metrics.variance_basis}
                />
                <MetricRow
                  label="Tenant-confirmation mismatch"
                  hint={`${metrics.confirmation_mismatch}/${metrics.confirmation_answered} answered confirmations reported a mismatch`}
                  rate={metrics.mismatch_rate}
                  den={metrics.confirmation_answered}
                />
                <MetricRow
                  label="Dispute rate"
                  hint={`${metrics.disputes} disputes over ${metrics.total_deals} deals`}
                  rate={metrics.dispute_rate}
                  den={metrics.total_deals}
                />
              </CardContent>
            </Card>
          )}

          {/* Identity Verification Panel */}
          <Card className="shadow-none">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium text-muted-foreground flex items-center gap-2">
                Identity Verification
                <span className="text-xs text-muted-foreground font-normal">(read-only)</span>
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <VerificationBadge status={broker.profile.identity_verification_status} className="py-1.5" />
              {broker.profile.identity_verified_at && (
                <p className="text-xs text-muted-foreground">
                  Verified {formatDate(broker.profile.identity_verified_at)}
                </p>
              )}
              <div className="flex justify-end pt-1">
                <Link href={`/admin/users/${broker.id}/verify`}>
                  <Button variant="outline" size="sm">
                    Manage Verification
                  </Button>
                </Link>
              </div>
            </CardContent>
          </Card>

          <Card className="shadow-none">
            <CardHeader className="pb-3">
              <CardTitle className="text-sm font-medium text-muted-foreground">Managed By</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="flex items-center gap-2.5">
                <UserAvatar
                  id={broker.managed_by_subcity_admin.id}
                  name={broker.managed_by_subcity_admin.profile.full_name}
                  size="sm"
                />
                <span className="text-sm text-foreground">{broker.managed_by_subcity_admin.profile.full_name}</span>
              </div>
            </CardContent>
          </Card>
        </div>

        {/* Right column — activity, deals, audit trail */}
        <div className="xl:col-span-2 space-y-6">
          <Card className="shadow-none">
            <CardHeader>
              <CardTitle className="text-base font-medium text-foreground">Activity Summary</CardTitle>
            </CardHeader>
            <CardContent>
              <div className="grid grid-cols-2 gap-4">
                <div className="rounded-lg border border-border bg-muted/30 p-4">
                  <p className="text-xs text-muted-foreground mb-1">Managed listings</p>
                  <p className="text-2xl font-bold text-foreground">{broker._count.listings}</p>
                </div>
                <div className="rounded-lg border border-border bg-muted/30 p-4">
                  <p className="text-xs text-muted-foreground mb-1">Closed deals</p>
                  <p className="text-2xl font-bold text-foreground">{broker.dealHistory.length}</p>
                </div>
              </div>
            </CardContent>
          </Card>

          <Card className="shadow-none">
            <CardHeader>
              <CardTitle className="text-base font-medium text-foreground">Recent Deals</CardTitle>
              <CardDescription>Last 10 transactions closed by this broker.</CardDescription>
            </CardHeader>
            <CardContent>
              {broker.dealHistory.length === 0 ? (
                <div className="text-center py-8 text-muted-foreground text-sm">
                  No closed deals yet.
                </div>
              ) : (
                <div>
                  {broker.dealHistory.map((deal) => (
                    <div
                      key={deal.id}
                      className="flex items-center justify-between gap-4 py-2.5 border-b border-border last:border-0"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-foreground truncate">{deal.listing_title}</p>
                        <p className="text-xs text-muted-foreground mt-0.5">{formatDate(deal.closed_at)}</p>
                      </div>
                      <p className="text-sm font-semibold text-foreground shrink-0">{formatETB(deal.closing_price)}</p>
                    </div>
                  ))}
                </div>
              )}
            </CardContent>
          </Card>

          {/* Audit Trail */}
          <Card className="shadow-none">
            <CardHeader>
              <CardTitle className="text-base font-medium text-foreground">Audit Trail</CardTitle>
              <CardDescription>Last 20 actions on this broker.</CardDescription>
            </CardHeader>
            <CardContent>
              {broker.auditLogs.length === 0 ? (
                <div className="text-center py-8 text-muted-foreground text-sm">
                  No audit activity recorded yet.
                </div>
              ) : (
                <div className="relative">
                  <div className="absolute left-3.5 top-0 bottom-0 w-px bg-border" />
                  <div className="space-y-5">
                    {broker.auditLogs.map((log) => (
                      <div key={log.id} className="flex gap-4 relative">
                        <div
                          className={`h-7 w-7 rounded-full ring-1 ring-border flex items-center justify-center shrink-0 z-10 ${
                            AUDIT_TONE[log.action] ?? 'bg-muted text-muted-foreground'
                          }`}
                        >
                          <Clock className="h-3 w-3" />
                        </div>
                        <div className="flex-1 pb-1">
                          <span className="text-sm font-medium text-foreground">
                            {AUDIT_ACTION_LABELS[log.action] ?? log.action}
                          </span>
                          {log.note && (
                            <p className="text-xs text-muted-foreground mt-0.5">{log.note}</p>
                          )}
                          <p className="text-xs text-muted-foreground/70 mt-1">{formatDate(log.created_at)}</p>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      {/* Freeze confirm dialog */}
      <Dialog open={freezeConfirmOpen} onOpenChange={setFreezeConfirmOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle className="text-amber-600 dark:text-amber-400">Freeze account</DialogTitle>
            <DialogDescription>
              This will prevent <strong className="text-foreground">{broker.profile.full_name}</strong> from logging in
              and managing listings. You can approve them again at any time.
            </DialogDescription>
          </DialogHeader>
          {statusError && <p className="text-sm text-destructive">{statusError}</p>}
          <DialogFooter>
            <Button variant="ghost" onClick={() => setFreezeConfirmOpen(false)}>
              Cancel
            </Button>
            <Button
              className="bg-amber-600 hover:bg-amber-700 text-white"
              onClick={handleStatusToggle}
              disabled={statusLoading}
            >
              {statusLoading && <Loader2 className="h-4 w-4 animate-spin" />}
              Freeze account
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Tier Modal */}
      <Dialog open={!!tierModal} onOpenChange={() => setTierModal(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Change broker tier</DialogTitle>
            <DialogDescription>
              Update the broker&apos;s operational tier. Promoting to Premium will affect commission splits.
            </DialogDescription>
          </DialogHeader>
          <div className="py-2 space-y-4">
            <Select value={tierModal ?? undefined} onValueChange={setTierModal}>
              <SelectTrigger className="w-full">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="standard">Standard</SelectItem>
                <SelectItem value="verified">Verified</SelectItem>
                <SelectItem value="premium">Premium</SelectItem>
              </SelectContent>
            </Select>

            {tierModal === 'premium' && broker.tier !== 'premium' && (
              <div className="rounded-lg border border-amber-500/20 bg-amber-500/10 p-3 text-sm text-amber-600 dark:text-amber-400 flex items-start gap-2">
                <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                <p>Promoting to Premium grants priority access and higher commission splits. Ensure off-platform verifications are complete.</p>
              </div>
            )}

            {tierError && <p className="text-sm text-destructive">{tierError}</p>}
          </div>
          <DialogFooter>
            <Button variant="ghost" onClick={() => setTierModal(null)}>Cancel</Button>
            <Button onClick={handleTierUpdate} disabled={tierLoading || tierModal === broker.tier}>
              {tierLoading && <Loader2 className="h-4 w-4 animate-spin" />}
              Update tier
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
