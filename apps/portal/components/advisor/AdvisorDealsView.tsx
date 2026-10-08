'use client';

import { useMemo, useState } from 'react';
import Link from 'next/link';
import type { AdvisorDealRow, AdvisorDealStage } from '@Gezalink/api';
import { Card, CardContent } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import {
  Select, SelectContent, SelectItem, SelectTrigger, SelectValue,
} from '@/components/ui/select';
import { formatETB } from '@/lib/utils';
import { Handshake, ArrowUpRight } from 'lucide-react';

/**
 * The advisor's read-only Deal view (stage-3.md Phase 3.3; originally Phase 5
 * of docs/advisor/sep_25_implementationplan.md). `stage` is
 * derived server-side (advisor-deals.ts) from the real DealVerificationStatus
 * + the §10 integrity-hold signal — never the spec's invented "Agreement
 * pending" / "Payment pending" tabs, which have no backing field. No
 * Agreements route (§2.16): agreement status renders as a field on the card.
 */

const STAGE_LABEL: Record<AdvisorDealStage, string> = {
  needs_approval: 'Needs approval',
  awaiting_verification: 'Awaiting verification',
  completed: 'Completed',
  rejected: 'Rejected',
};

const STAGE_STYLE: Record<AdvisorDealStage, string> = {
  needs_approval: 'bg-amber-500/10 text-amber-600 border-amber-500/20 dark:text-amber-400',
  awaiting_verification: 'bg-muted text-muted-foreground border-transparent',
  completed: 'bg-emerald-500/10 text-emerald-600 border-emerald-500/20 dark:text-emerald-400',
  rejected: 'bg-red-500/10 text-red-600 border-red-500/20 dark:text-red-400',
};

const AGREEMENT_LABEL: Record<string, string> = {
  draft: 'Draft',
  filled: 'Filled',
  tenant_signed: 'Tenant signed',
  owner_signed: 'Owner signed',
  photo_uploaded: 'Photo uploaded',
  verified: 'Verified',
};

const TENANT_CONFIRMATION_LABEL: Record<string, string> = {
  not_required: 'Not required',
  pending: 'Awaiting tenant',
  confirmed: 'Confirmed',
  mismatch: 'Mismatch reported',
};

function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString();
}

function DealCard({ deal }: { deal: AdvisorDealRow }) {
  return (
    <Card className="bg-card border-border shadow-none">
      <CardContent className="p-4 space-y-3">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <Link href={`/admin/listings/${deal.listing.id}`} className="text-sm font-medium text-foreground hover:underline truncate block">
              {deal.listing.title}
            </Link>
            <p className="text-xs text-muted-foreground">
              {deal.listing.subCity}, {deal.listing.city}
              {deal.contractType && <span className="capitalize"> · {deal.contractType}</span>}
            </p>
          </div>
          <Badge variant="outline" className={`shrink-0 font-medium ${STAGE_STYLE[deal.stage]}`}>
            {STAGE_LABEL[deal.stage]}
          </Badge>
        </div>

        <div className="grid grid-cols-2 gap-x-3 gap-y-1.5 text-xs">
          <div>
            <span className="text-muted-foreground">Closing price</span>
            <p className="text-foreground font-medium tabular-nums">{formatETB(deal.closingPrice)}</p>
          </div>
          <div>
            <span className="text-muted-foreground">Closed</span>
            <p className="text-foreground">{fmtDate(deal.closedAt)}</p>
          </div>
          <div>
            <span className="text-muted-foreground">Buyer / Tenant</span>
            <p className="text-foreground truncate">{deal.buyerName ?? '—'}</p>
          </div>
          <div>
            <span className="text-muted-foreground">Seller / Owner</span>
            <p className="text-foreground truncate">{deal.sellerName ?? '—'}</p>
          </div>
          <div className="col-span-2">
            <span className="text-muted-foreground">Payment</span>
            <p className="text-foreground truncate">
              {deal.paymentChannel ? deal.paymentChannel.replace(/_/g, ' ') : '—'}
              {deal.paymentReference && <span className="text-muted-foreground"> · Ref: {deal.paymentReference}</span>}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-1.5 pt-1 border-t border-border/60">
          <Badge variant="outline" className="font-normal text-[11px]">
            Agreement: {deal.agreementStatus ? (AGREEMENT_LABEL[deal.agreementStatus] ?? deal.agreementStatus) : 'No agreement on file'}
          </Badge>
          {deal.tenantConfirmationStatus !== 'not_required' && (
            <Badge variant="outline" className="font-normal text-[11px]">
              Tenant confirmation: {TENANT_CONFIRMATION_LABEL[deal.tenantConfirmationStatus] ?? deal.tenantConfirmationStatus}
            </Badge>
          )}
        </div>

        {deal.stage === 'needs_approval' && deal.holdReason && (
          <p className="text-xs text-amber-700 dark:text-amber-400 bg-amber-500/10 border border-amber-500/20 rounded px-2.5 py-1.5">
            {deal.holdReason} — awaiting supervisor approval.
          </p>
        )}
        {deal.stage === 'rejected' && deal.rejectionReason && (
          <p className="text-xs text-red-700 dark:text-red-400 bg-red-500/10 border border-red-500/20 rounded px-2.5 py-1.5">
            {deal.rejectionReason}
          </p>
        )}

        {deal.requirementId && (
          <Link href={`/admin/requirements/${deal.requirementId}`} className="text-xs text-primary hover:underline inline-flex items-center gap-1">
            Open requirement <ArrowUpRight className="h-3 w-3" />
          </Link>
        )}
      </CardContent>
    </Card>
  );
}

export function AdvisorDealsView({ deals }: { deals: AdvisorDealRow[] }) {
  const [stage, setStage] = useState<'__all__' | AdvisorDealStage>('__all__');

  const filtered = useMemo(
    () => (stage === '__all__' ? deals : deals.filter((d) => d.stage === stage)),
    [deals, stage],
  );

  const counts = useMemo(() => {
    const c: Record<AdvisorDealStage, number> = { needs_approval: 0, awaiting_verification: 0, completed: 0, rejected: 0 };
    for (const d of deals) c[d.stage]++;
    return c;
  }, [deals]);

  if (deals.length === 0) {
    return (
      <Card className="bg-card border-border shadow-none">
        <CardContent className="py-10 text-center text-muted-foreground flex flex-col items-center gap-2">
          <Handshake className="h-8 w-8 opacity-50" /> No deals have closed on your cases yet.
        </CardContent>
      </Card>
    );
  }

  return (
    <div className="space-y-4">
      <Select value={stage} onValueChange={(v) => v && setStage(v as typeof stage)}>
        <SelectTrigger className="w-full sm:w-64 bg-card border-border">
          <SelectValue placeholder="All stages" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="__all__">All stages ({deals.length})</SelectItem>
          {(Object.keys(STAGE_LABEL) as AdvisorDealStage[]).map((s) => (
            <SelectItem key={s} value={s}>{STAGE_LABEL[s]} ({counts[s]})</SelectItem>
          ))}
        </SelectContent>
      </Select>

      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {filtered.map((deal) => (
          <DealCard key={deal.id} deal={deal} />
        ))}
      </div>
    </div>
  );
}
