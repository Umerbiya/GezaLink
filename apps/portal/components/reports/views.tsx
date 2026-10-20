'use client';

import React from 'react';
import {
  getListingsReport,
  getDealsReport,
  getCommissionsReport,
  getLeakageReport,
  type ListingsReportRow,
  type DealsReportRow,
  type CommissionsReportRow,
  type LeakageReportRow,
} from '@Gezalink/api';
import { formatETB } from '@Gezalink/core-sdk';
import { Badge } from '@/components/ui/badge';
import { Report, type FilterDef } from './Report';
import type { ReportColumn } from './ReportTable';

const opt = (v: string) => ({ value: v, label: v.replace(/_/g, ' ') });
const humanize = (s: string) => s.replace(/_/g, ' ');
const fmtDate = (d: Date | null) => (d ? new Date(d).toLocaleDateString() : '—');

// ── Listings report ─────────────────────────────────────────────────────────

const LISTINGS_FILTERS: FilterDef[] = [
  { key: 'status', label: 'Status', type: 'select', options: ['active', 'draft', 'pending_verification', 'rented', 'sold', 'expired', 'closed', 'unavailable', 'rented_outside_platform', 'sold_outside_platform', 'temporarily_closed'].map(opt) },
  { key: 'listing_source', label: 'Source', type: 'select', options: ['owner_self_listed', 'subcity_admin_sourced', 'standard_broker_sourced', 'premium_broker_sourced'].map(opt) },
  { key: 'listing_tier', label: 'Tier', type: 'select', options: ['tier_1_free', 'tier_2_premium'].map(opt) },
  { key: 'date_from', label: 'From', type: 'date' },
  { key: 'date_to', label: 'To', type: 'date' },
];

const LISTINGS_COLUMNS: ReportColumn<ListingsReportRow>[] = [
  { key: 'title', label: 'Listing', render: (r) => <span className="font-medium text-foreground">{r.title}</span> },
  { key: 'city', label: 'City / Sub-city', render: (r) => `${r.city} · ${r.sub_city}`, csv: (r) => `${r.city} / ${r.sub_city}` },
  { key: 'price', label: 'Price', render: (r) => formatETB(r.price), csv: (r) => r.price },
  { key: 'listing_source', label: 'Source', render: (r) => <span className="capitalize">{humanize(r.listing_source)}</span> },
  { key: 'status', label: 'Status', render: (r) => <span className="capitalize">{humanize(r.status)}</span> },
  { key: 'is_high_value', label: 'High-value', render: (r) => (r.is_high_value ? <Badge variant="secondary" className="text-amber-500">Yes</Badge> : 'No'), csv: (r) => (r.is_high_value ? 'yes' : 'no') },
  { key: 'days_on_platform', label: 'Days', render: (r) => r.days_on_platform ?? '—' },
];

export function ListingsReportView({ initialRows, initialNextCursor }: { initialRows: ListingsReportRow[]; initialNextCursor: string | null }) {
  return (
    <Report
      title="Listings report"
      description="Every listing with source, status, days-on-platform and high-value classification."
      columns={LISTINGS_COLUMNS}
      filters={LISTINGS_FILTERS}
      action={getListingsReport}
      initialRows={initialRows}
      initialNextCursor={initialNextCursor}
      filename="Gezalink_listings_report"
    />
  );
}

// ── Deals report ─────────────────────────────────────────────────────────────

const DEALS_FILTERS: FilterDef[] = [
  { key: 'verification_status', label: 'Verification', type: 'select', options: ['pending_financial_verification', 'verified', 'correction_requested', 'abandoned', 'rejected'].map(opt) },
  { key: 'date_from', label: 'Closed from', type: 'date' },
  { key: 'date_to', label: 'Closed to', type: 'date' },
];

const DEALS_COLUMNS: ReportColumn<DealsReportRow>[] = [
  { key: 'listing', label: 'Listing', render: (r) => <span className="font-medium text-foreground">{r.listing}</span> },
  { key: 'city', label: 'City' },
  { key: 'closing_price', label: 'Closing price', render: (r) => formatETB(r.closing_price), csv: (r) => r.closing_price },
  { key: 'contract_type', label: 'Type', render: (r) => <span className="capitalize">{r.contract_type ?? '—'}</span> },
  { key: 'total_commission', label: 'Commission', render: (r) => (r.total_commission ? formatETB(r.total_commission) : '—'), csv: (r) => r.total_commission ?? '' },
  { key: 'verification_status', label: 'Status', render: (r) => <span className="capitalize">{humanize(r.verification_status)}</span> },
  { key: 'closed_at', label: 'Closed', render: (r) => fmtDate(r.closed_at), csv: (r) => new Date(r.closed_at).toISOString() },
  { key: 'verified_at', label: 'Verified', render: (r) => fmtDate(r.verified_at) },
];

export function DealsReportView({ initialRows, initialNextCursor }: { initialRows: DealsReportRow[]; initialNextCursor: string | null }) {
  return (
    <Report
      title="Deals report"
      description="Closed deals with closing price, commission and verification status."
      columns={DEALS_COLUMNS}
      filters={DEALS_FILTERS}
      action={getDealsReport}
      initialRows={initialRows}
      initialNextCursor={initialNextCursor}
      filename="Gezalink_deals_report"
    />
  );
}

// ── Commissions report ───────────────────────────────────────────────────────

const COMMISSIONS_FILTERS: FilterDef[] = [
  { key: 'payout_type', label: 'Recipient', type: 'select', options: ['broker', 'subcity_admin', 'city_admin', 'company'].map(opt) },
  { key: 'status', label: 'Status', type: 'select', options: ['pending', 'approved', 'payment_submitted', 'rejected', 'settled'].map(opt) },
  { key: 'date_from', label: 'From', type: 'date' },
  { key: 'date_to', label: 'To', type: 'date' },
];

const agingBadge = (days: number | null) => {
  if (days === null) return '—';
  const cls = days <= 7 ? 'text-emerald-500' : days <= 14 ? 'text-amber-500' : 'text-red-400';
  return <span className={cls}>{days}d</span>;
};

const COMMISSIONS_COLUMNS: ReportColumn<CommissionsReportRow>[] = [
  { key: 'recipient', label: 'Recipient', render: (r) => <span className="font-medium text-foreground">{r.recipient}</span> },
  { key: 'recipient_type', label: 'Type', render: (r) => <span className="capitalize">{humanize(r.recipient_type)}</span> },
  { key: 'amount', label: 'Amount', render: (r) => formatETB(r.amount), csv: (r) => r.amount },
  { key: 'status', label: 'Status', render: (r) => <span className="capitalize">{humanize(r.status)}</span> },
  { key: 'aging_days', label: 'Aging', render: (r) => agingBadge(r.aging_days), csv: (r) => String(r.aging_days ?? '') },
  { key: 'payment_reference', label: 'Reference', render: (r) => r.payment_reference ?? '—' },
  { key: 'payment_date', label: 'Paid', render: (r) => fmtDate(r.payment_date) },
];

export function CommissionsReportView({ initialRows, initialNextCursor }: { initialRows: CommissionsReportRow[]; initialNextCursor: string | null }) {
  return (
    <Report
      title="Commissions report"
      description="Commission payouts by recipient and status with aging."
      columns={COMMISSIONS_COLUMNS}
      filters={COMMISSIONS_FILTERS}
      action={getCommissionsReport}
      initialRows={initialRows}
      initialNextCursor={initialNextCursor}
      filename="Gezalink_commissions_report"
    />
  );
}

// ── Leakage indicators ───────────────────────────────────────────────────────

const LEAKAGE_COLUMNS: ReportColumn<LeakageReportRow>[] = [
  { key: 'title', label: 'Listing', render: (r) => <span className="font-medium text-foreground">{r.title}</span> },
  { key: 'city', label: 'City / Sub-city', render: (r) => `${r.city} · ${r.sub_city}`, csv: (r) => `${r.city} / ${r.sub_city}` },
  { key: 'status', label: 'Marked as', render: (r) => <Badge variant="secondary" className="text-red-400 capitalize">{humanize(r.status)}</Badge> },
  { key: 'showings', label: 'Showings', render: (r) => r.showings },
  { key: 'offers', label: 'Offers', render: (r) => r.offers },
  { key: 'requirements', label: 'Interested requirements', render: (r) => r.requirements },
  { key: 'marked_at', label: 'Marked at', render: (r) => fmtDate(r.marked_at), csv: (r) => new Date(r.marked_at).toISOString() },
];

export function LeakageReportView({ initialRows, initialNextCursor }: { initialRows: LeakageReportRow[]; initialNextCursor: string | null }) {
  return (
    <Report
      title="Leakage indicators"
      description="Listings marked rented/sold outside the platform after the platform had done real work on them — a showing held, a live or accepted offer, or a requirement that had marked it interested. A bypass signal."
      columns={LEAKAGE_COLUMNS}
      filters={[]}
      action={getLeakageReport}
      initialRows={initialRows}
      initialNextCursor={initialNextCursor}
      filename="Gezalink_leakage_report"
    />
  );
}
