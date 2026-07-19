'use client';

import Link from 'next/link';
import { Button } from '@/components/ui/button';
import { ArrowLeft, Printer, ReceiptText } from 'lucide-react';

function formatETB(value: string | number): string {
  return Number(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

const humanize = (s: string) => s.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());

const PAYMENT_LABELS: Record<string, string> = {
  bank_transfer: 'Bank Transfer',
  telebirr: 'Telebirr',
  chapa: 'Chapa',
  cash: 'Cash',
};

function fmtDate(d: Date | string) {
  return new Date(d).toLocaleDateString('en-US', { year: 'numeric', month: 'long', day: 'numeric' });
}

interface AgreementTransaction {
  id: string;
  closing_price: string;
  closed_at: Date | string;
  contract_type: string | null;
  buyer_name: string | null;
  buyer_phone: string | null;
  seller_name: string | null;
  seller_phone: string | null;
  payment_channel: string | null;
  payment_reference: string | null;
  executed_by: { full_name: string; role: string };
  listing: {
    title: string;
    property_type: string;
    purpose: string;
    sub_city: { name: string; city: { name: string } };
  };
  /** Present once City Finance verifies the deal (Stage 10). */
  invoice?: { invoice_number: string } | null;
}

/**
 * Printable legal-terms agreement (pr.md Stage 8/9) — the buyer/tenant and
 * seller/owner sign this in person (wet ink) confirming they agreed to the
 * price and terms the representative recorded at Deal Closure. Not
 * e-signed in-app; "Print" opens the browser's print dialog, which can
 * Save as PDF.
 */
export function AgreementDocument({ transaction: t, lease }: {
  transaction: AgreementTransaction;
  lease: { lease_start: Date | string; lease_end: Date | string } | null;
}) {
  const isRental = t.contract_type === 'rental';

  return (
    <div className="space-y-6">
      <style>{`
        @media print {
          body * { visibility: hidden; }
          .print-area, .print-area * { visibility: visible; }
          .print-area { position: absolute; left: 0; top: 0; width: 100%; padding: 0; }
        }
      `}</style>

      {/* Screen-only header */}
      <div className="print:hidden flex items-center justify-between gap-4">
        <div className="flex items-center gap-4">
          <Link href={`/dashboard/transactions/${t.id}`}>
            <Button variant="ghost" size="icon" className="text-muted-foreground hover:text-foreground">
              <ArrowLeft className="h-5 w-5" />
            </Button>
          </Link>
          <div>
            <h1 className="text-2xl font-bold tracking-tight text-foreground">Deal Agreement</h1>
            <p className="text-sm text-muted-foreground">{t.listing.title}</p>
          </div>
        </div>
        <div className="flex items-center gap-2">
          {t.invoice && (
            <Link href={`/dashboard/transactions/${t.id}/invoice`}>
              <Button variant="outline">
                <ReceiptText className="h-4 w-4" /> Invoice {t.invoice.invoice_number}
              </Button>
            </Link>
          )}
          <Button onClick={() => window.print()}>
            <Printer className="h-4 w-4" /> Print / Save as PDF
          </Button>
        </div>
      </div>

      {/* Printable document */}
      <div className="print-area rounded-xl border border-border bg-white text-black p-10 space-y-8 print:border-0 print:rounded-none print:p-0">
        <div className="text-center space-y-1 border-b border-black/20 pb-6">
          <p className="text-xs uppercase tracking-widest text-black/60">GezaLink</p>
          <h2 className="text-xl font-bold">
            Property {isRental ? 'Rental' : 'Sale'} Agreement
          </h2>
          <p className="text-xs text-black/60">Reference: {t.id}</p>
          <p className="text-xs text-black/60">Prepared {fmtDate(t.closed_at)}</p>
        </div>

        <section className="space-y-2">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-black/70">Property</h3>
          <div className="grid grid-cols-2 gap-x-6 gap-y-1.5 text-sm">
            <div><span className="text-black/60">Title:</span> {t.listing.title}</div>
            <div><span className="text-black/60">Type:</span> {humanize(t.listing.property_type)}</div>
            <div><span className="text-black/60">Location:</span> {t.listing.sub_city.name}, {t.listing.sub_city.city.name}</div>
            <div><span className="text-black/60">Purpose:</span> {humanize(t.listing.purpose)}</div>
            {isRental && lease && (
              <div className="col-span-2">
                <span className="text-black/60">Lease Term:</span> {fmtDate(lease.lease_start)} &ndash; {fmtDate(lease.lease_end)}
              </div>
            )}
          </div>
        </section>

        <section className="space-y-2">
          <h3 className="text-sm font-semibold uppercase tracking-wide text-black/70">Agreed Terms</h3>
          <div className="grid grid-cols-2 gap-x-6 gap-y-1.5 text-sm">
            <div><span className="text-black/60">{isRental ? 'Rental Price' : 'Sale Price'}:</span> <strong>ETB {formatETB(t.closing_price)}</strong></div>
            <div><span className="text-black/60">Payment Method:</span> {t.payment_channel ? PAYMENT_LABELS[t.payment_channel] ?? humanize(t.payment_channel) : '—'}</div>
            <div className="col-span-2"><span className="text-black/60">Payment Reference:</span> {t.payment_reference ?? '—'}</div>
          </div>
        </section>

        <section className="grid grid-cols-2 gap-6">
          <div className="space-y-1.5">
            <h3 className="text-sm font-semibold uppercase tracking-wide text-black/70">Buyer / Tenant</h3>
            <p className="text-sm">{t.buyer_name ?? '—'}</p>
            <p className="text-sm text-black/60">{t.buyer_phone ?? '—'}</p>
          </div>
          <div className="space-y-1.5">
            <h3 className="text-sm font-semibold uppercase tracking-wide text-black/70">Seller / Owner</h3>
            <p className="text-sm">{t.seller_name ?? '—'}</p>
            <p className="text-sm text-black/60">{t.seller_phone ?? '—'}</p>
          </div>
        </section>

        <p className="text-sm leading-relaxed text-black/80 border-t border-black/20 pt-6">
          The parties named above confirm they have agreed to {isRental ? 'lease' : 'sell/purchase'} the
          property described above at the price and on the terms stated in this document, negotiated
          directly between them and recorded by a GezaLink representative on their behalf. This document
          evidences that agreement for legal compliance purposes.
        </p>

        <section className="grid grid-cols-3 gap-8 pt-10">
          <SignatureBlock label="Buyer / Tenant Signature" />
          <SignatureBlock label="Seller / Owner Signature" />
          <SignatureBlock label="GezaLink Representative" name={t.executed_by.full_name} />
        </section>

        <p className="text-[11px] text-black/50 border-t border-black/20 pt-4">
          This document was generated by GezaLink from the details recorded at deal closure and is provided
          to support the transaction&rsquo;s legal record. It does not constitute legal advice; consult independent
          counsel for legal matters.
        </p>
      </div>
    </div>
  );
}

function SignatureBlock({ label, name }: { label: string; name?: string }) {
  return (
    <div className="space-y-8">
      <div className="border-b border-black/40 h-10" />
      <div className="space-y-0.5">
        <p className="text-xs text-black/60">{label}</p>
        {name && <p className="text-xs text-black/60">{name}</p>}
        <p className="text-xs text-black/60">Date: ______________</p>
      </div>
    </div>
  );
}
