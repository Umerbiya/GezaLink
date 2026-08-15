'use client';

import React, { useRef, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { closeListingDeal, uploadDealDocument, type CompanyPaymentAccountRow } from '@Gezalink/api';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import {
  CalendarDays, AlertTriangle, User, Banknote, FileText,
  Loader2, Paperclip, X, CreditCard, PieChart, KeyRound,
} from 'lucide-react';

// Formats a decimal string as ETB with commas
function formatETB(value: string | number): string {
  return Number(value).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

const PAYMENT_METHODS: { value: 'bank_transfer' | 'wallet' | 'cash'; label: string }[] = [
  { value: 'bank_transfer', label: 'Bank Transfer' },
  { value: 'wallet', label: 'Wallet' },
  { value: 'cash', label: 'Cash' },
];

/**
 * The effective versioned CommissionRule the server will freeze at close —
 * fractions of 1 (e.g. "0.0500" = 5%), same math as computeCommissionFromRule,
 * so this preview always matches the real split.
 */
export interface CommissionRuleShares {
  total_commission_pct: string;
  broker_pct: string;
  subcity_pct: string;
  city_pct: string;
  company_pct: string;
}

function computePreview(closingPrice: string, rule: CommissionRuleShares | null) {
  const price = Number(closingPrice);
  if (!rule || !closingPrice || isNaN(price) || price <= 0) return null;
  const total = Math.round(price * Number(rule.total_commission_pct) * 100) / 100;
  const share = (frac: string) => ({
    pct: (Number(frac) * 100).toFixed(2),
    amount: (Math.round(total * Number(frac) * 100) / 100).toFixed(2),
  });
  return {
    total: total.toFixed(2),
    totalPct: (Number(rule.total_commission_pct) * 100).toFixed(2),
    broker: share(rule.broker_pct),
    subcity_admin: share(rule.subcity_pct),
    city_admin: share(rule.city_pct),
    company: share(rule.company_pct),
  };
}

function CommissionRow({ label, pct, amount }: { label: string; pct: string; amount: string }) {
  return (
    <div className="flex items-center justify-between py-1.5 border-b border-border last:border-0">
      <div>
        <span className="text-sm text-muted-foreground">{label}</span>
        <span className="ml-2 text-xs text-muted-foreground">({pct}% of commission)</span>
      </div>
      <span className="text-sm font-mono font-medium text-foreground">ETB {formatETB(amount)}</span>
    </div>
  );
}

function FieldLabel({ children, required }: { children: React.ReactNode; required?: boolean }) {
  return (
    <label className="text-sm font-medium text-foreground">
      {children}
      {required && <span className="ml-0.5 text-red-400">*</span>}
    </label>
  );
}

interface DealDoc {
  key: string;
  name: string;
}

interface CloseListing {
  id: string;
  title: string;
  purpose: string;
  listing_source: string;
  price?: { toString(): string } | string | number | null;
  owner?: { full_name: string | null; phone_number: string | null } | null;
}

interface CompletedShowing {
  id: string;
  created_at: Date | string;
  client?: { full_name: string | null } | null;
}

export function DealClosedForm({
  listing,
  completedShowings,
  commissionRule,
  hasBroker,
  leadId,
  paymentAccounts,
}: {
  listing: CloseListing;
  completedShowings: CompletedShowing[];
  commissionRule: CommissionRuleShares | null;
  hasBroker?: boolean;
  /** Present when closure was initiated from a Lead (negotiation concluded manually). */
  leadId?: string;
  /** Active company bank/wallet accounts for this listing's city. */
  paymentAccounts: CompanyPaymentAccountRow[];
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  // Deal terms — negotiated manually by phone (Stage 8); recorded here (Stage 9).
  const [closingPrice, setClosingPrice] = useState(listing.price?.toString() ?? '');
  const [closedAt, setClosedAt] = useState(new Date().toISOString().split('T')[0]);
  const [showingId, setShowingId] = useState('none');
  const [leaseStart, setLeaseStart] = useState('');
  const [leaseEnd, setLeaseEnd] = useState('');

  // Parties + payment — the rep asks both sides directly and records what they say.
  const [buyerName, setBuyerName] = useState('');
  const [buyerPhone, setBuyerPhone] = useState('');
  const [sellerName, setSellerName] = useState(listing.owner?.full_name ?? '');
  const [sellerPhone, setSellerPhone] = useState(listing.owner?.phone_number ?? '');
  const [paymentChannel, setPaymentChannel] = useState<'bank_transfer' | 'wallet' | 'cash' | ''>('');
  const [paymentAccountId, setPaymentAccountId] = useState('');
  const [paymentReference, setPaymentReference] = useState('');
  const [remarks, setRemarks] = useState('');
  // §9 (Phase 2) — the serial from the physical signed paper. Close is rejected
  // without a valid, actor-allocated, unconsumed code backing a completed Agreement.
  const [agreementCode, setAgreementCode] = useState('');

  // Bank Transfer → kind 'bank'; Wallet → kind 'wallet'; Cash needs no account.
  const accountKind = paymentChannel === 'bank_transfer' ? 'bank' : paymentChannel === 'wallet' ? 'wallet' : null;
  const availableAccounts = accountKind ? paymentAccounts.filter((a) => a.kind === accountKind) : [];
  const selectedAccount = availableAccounts.find((a) => a.id === paymentAccountId) ?? null;

  // Supporting documents — signed agreement / payment receipt.
  const [documents, setDocuments] = useState<DealDoc[]>([]);
  const [uploading, setUploading] = useState(false);
  const [uploadError, setUploadError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Confirmation dialog
  const [open, setOpen] = useState(false);
  const [confirmTitle, setConfirmTitle] = useState('');
  const [error, setError] = useState<string | null>(null);

  const isRent = listing.purpose === 'rent';
  const isFormValid =
    closingPrice &&
    Number(closingPrice) > 0 &&
    closedAt &&
    buyerName.trim() &&
    buyerPhone.trim() &&
    sellerName.trim() &&
    sellerPhone.trim() &&
    paymentChannel &&
    paymentReference.trim() &&
    agreementCode.trim() &&
    (!accountKind || availableAccounts.length === 0 || !!paymentAccountId) &&
    (!isRent || (leaseStart && leaseEnd));
  const canConfirm = confirmTitle.trim() === listing.title.trim();

  const preview = computePreview(closingPrice, commissionRule);
  const hasBrokerRow = hasBroker && preview && Number(preview.broker.amount) > 0;

  const onPickFiles = async (files: FileList | null) => {
    if (!files?.length) return;
    setUploadError(null);
    setUploading(true);
    for (const file of Array.from(files).slice(0, 5 - documents.length)) {
      const fd = new FormData();
      fd.append('file', file);
      const res = await uploadDealDocument(fd);
      if (res.error || !res.data) {
        setUploadError(`${file.name}: ${res.error?.message ?? 'upload failed'}`);
        continue;
      }
      setDocuments((prev) => [...prev, res.data!]);
    }
    setUploading(false);
    if (fileInputRef.current) fileInputRef.current.value = '';
  };

  const handleSubmit = () => {
    if (!canConfirm) return;
    setError(null);
    startTransition(async () => {
      const res = await closeListingDeal({
        listingId: listing.id,
        // Pass as string — never parseFloat (spec §1)
        closingPrice: closingPrice.trim(),
        closedAt: new Date(closedAt),
        showingRequestId: showingId !== 'none' ? showingId : undefined,
        leaseStart: isRent && leaseStart ? new Date(leaseStart) : undefined,
        leaseEnd: isRent && leaseEnd ? new Date(leaseEnd) : undefined,
        contractType: isRent ? 'rental' : 'sale',
        buyerName: buyerName.trim(),
        buyerPhone: buyerPhone.trim(),
        sellerName: sellerName.trim(),
        sellerPhone: sellerPhone.trim(),
        paymentChannel: paymentChannel || undefined,
        paymentAccountId: paymentAccountId || undefined,
        paymentReference: paymentReference.trim(),
        remarks: remarks.trim() || undefined,
        documents: documents.length ? documents.map((d) => d.key) : undefined,
        leadId,
        agreementCode: agreementCode.trim(),
      });

      if (res?.error) {
        setError(res.error.message ?? 'An error occurred');
      } else if (res?.data) {
        setOpen(false);
        router.push(`/admin/transactions/${res.data.transactionId}/agreement`);
        router.refresh();
      }
    });
  };

  return (
    <div className="space-y-5">
      {/* ── 1. Deal terms ─────────────────────────────────────────────────── */}
      <Card className="bg-card border-border shadow-none">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-2">
            <Banknote className="h-4 w-4 text-indigo-400" /> Deal Terms
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <FieldLabel required>Negotiated / Closing Price (ETB)</FieldLabel>
              <Input
                type="number"
                min="1"
                step="any"
                value={closingPrice}
                onChange={(e) => setClosingPrice(e.target.value)}
                className="bg-background border-border text-foreground"
                placeholder="e.g. 2500000"
              />
              {closingPrice && Number(closingPrice) > 0 && (
                <p className="text-xs text-muted-foreground">ETB {formatETB(closingPrice)}</p>
              )}
            </div>
            <div className="space-y-2">
              <FieldLabel required>Closing Date</FieldLabel>
              <Input
                type="date"
                value={closedAt}
                onChange={(e) => setClosedAt(e.target.value)}
                className="bg-background border-border text-foreground"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <FieldLabel>Contract Type</FieldLabel>
              <div className="flex h-9 items-center rounded-md border border-border bg-muted/40 px-3 text-sm capitalize text-foreground">
                {isRent ? 'Rental' : 'Sale'}
                <span className="ml-2 text-xs text-muted-foreground">(from the listing purpose)</span>
              </div>
            </div>
            <div className="space-y-2">
              <FieldLabel>Attached Showing (Optional)</FieldLabel>
              <Select value={showingId} onValueChange={(val) => setShowingId(val || 'none')}>
                <SelectTrigger className="bg-background border-border text-foreground">
                  <SelectValue placeholder="Select a completed showing" />
                </SelectTrigger>
                <SelectContent className="bg-card border-border text-foreground">
                  <SelectItem value="none">No showing attached</SelectItem>
                  {completedShowings.map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.client?.full_name ?? 'Client'} &mdash; {new Date(s.created_at).toLocaleDateString('en-US')}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          {isRent && (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 border-t border-border">
              <div className="space-y-2">
                <FieldLabel required>
                  <span className="inline-flex items-center gap-1.5"><CalendarDays className="h-4 w-4" /> Lease Start Date</span>
                </FieldLabel>
                <Input
                  type="date"
                  value={leaseStart}
                  onChange={(e) => setLeaseStart(e.target.value)}
                  className="bg-background border-border text-foreground"
                />
              </div>
              <div className="space-y-2">
                <FieldLabel required>
                  <span className="inline-flex items-center gap-1.5"><CalendarDays className="h-4 w-4" /> Lease End Date</span>
                </FieldLabel>
                <Input
                  type="date"
                  value={leaseEnd}
                  onChange={(e) => setLeaseEnd(e.target.value)}
                  className="bg-background border-border text-foreground"
                />
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {/* ── 2. Parties ────────────────────────────────────────────────────── */}
      <Card className="bg-card border-border shadow-none">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-2">
            <User className="h-4 w-4 text-indigo-400" /> Parties to the Agreement
          </CardTitle>
          <p className="text-xs text-muted-foreground">
            Ask both parties directly — names appear on the legal agreement exactly as entered.
          </p>
        </CardHeader>
        <CardContent>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <FieldLabel required>Buyer / Tenant Full Name</FieldLabel>
              <Input
                value={buyerName}
                onChange={(e) => setBuyerName(e.target.value)}
                className="bg-background border-border text-foreground"
                placeholder="Full legal name"
              />
            </div>
            <div className="space-y-2">
              <FieldLabel required>Buyer / Tenant Phone</FieldLabel>
              <Input
                value={buyerPhone}
                onChange={(e) => setBuyerPhone(e.target.value)}
                className="bg-background border-border text-foreground"
                placeholder="09XXXXXXXX"
              />
            </div>
            <div className="space-y-2">
              <FieldLabel required>Seller / Owner Full Name</FieldLabel>
              <Input
                value={sellerName}
                onChange={(e) => setSellerName(e.target.value)}
                className="bg-background border-border text-foreground"
                placeholder="Full legal name"
              />
              {listing.owner?.full_name && (
                <p className="text-xs text-muted-foreground">Pre-filled from the listing owner — confirm with them.</p>
              )}
            </div>
            <div className="space-y-2">
              <FieldLabel required>Seller / Owner Phone</FieldLabel>
              <Input
                value={sellerPhone}
                onChange={(e) => setSellerPhone(e.target.value)}
                className="bg-background border-border text-foreground"
                placeholder="09XXXXXXXX"
              />
            </div>
          </div>
        </CardContent>
      </Card>

      {/* ── 3. Payment ────────────────────────────────────────────────────── */}
      <Card className="bg-card border-border shadow-none">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-2">
            <CreditCard className="h-4 w-4 text-indigo-400" /> Payment
          </CardTitle>
          <p className="text-xs text-muted-foreground">
            Their preferred method, asked by phone — City Finance verifies the reference against bank records.
          </p>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <FieldLabel required>Payment Method</FieldLabel>
              <Select
                value={paymentChannel}
                onValueChange={(v) => {
                  setPaymentChannel((v as typeof paymentChannel) || '');
                  setPaymentAccountId('');
                }}
              >
                <SelectTrigger className="bg-background border-border text-foreground">
                  <SelectValue placeholder="Select payment method" />
                </SelectTrigger>
                <SelectContent className="bg-card border-border text-foreground">
                  {PAYMENT_METHODS.map((m) => (
                    <SelectItem key={m.value} value={m.value}>{m.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <FieldLabel required>Payment / Transaction Reference</FieldLabel>
              <Input
                value={paymentReference}
                onChange={(e) => setPaymentReference(e.target.value)}
                className="bg-background border-border text-foreground"
                placeholder="Bank / Telebirr / Chapa reference"
              />
            </div>
          </div>

          {accountKind && availableAccounts.length > 0 && (
            <div className="space-y-2">
              <FieldLabel required>{accountKind === 'bank' ? 'Bank' : 'Wallet'}</FieldLabel>
              <Select value={paymentAccountId} onValueChange={(v) => setPaymentAccountId(v ?? '')}>
                <SelectTrigger className="bg-background border-border text-foreground">
                  <SelectValue placeholder={`Select a ${accountKind === 'bank' ? 'bank' : 'wallet'}`} />
                </SelectTrigger>
                <SelectContent className="bg-card border-border text-foreground">
                  {availableAccounts.map((a) => (
                    <SelectItem key={a.id} value={a.id}>{a.provider_name}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {selectedAccount && (
                <div className="rounded-md border border-border bg-background p-3 text-sm space-y-1">
                  <div className="flex justify-between"><span className="text-muted-foreground">Account name</span><span className="font-medium text-foreground">{selectedAccount.account_name}</span></div>
                  <div className="flex justify-between"><span className="text-muted-foreground">Account number</span><span className="font-mono font-medium text-foreground">{selectedAccount.account_number}</span></div>
                </div>
              )}
            </div>
          )}

          <div className="space-y-2">
            <FieldLabel>Remarks (Optional)</FieldLabel>
            <Textarea
              value={remarks}
              onChange={(e) => setRemarks(e.target.value)}
              rows={2}
              className="bg-background border-border text-foreground"
              placeholder="Anything City Finance should know when verifying"
            />
          </div>
        </CardContent>
      </Card>

      {/* ── 4. Agreement Code ─────────────────────────────────────────────── */}
      <Card className="bg-card border-border shadow-none">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-2">
            <KeyRound className="h-4 w-4 text-indigo-400" /> Agreement Code
          </CardTitle>
          <p className="text-xs text-muted-foreground">
            The serial number from the physical signed paper. Must be allocated to you and
            back a completed, photographed Agreement for this listing.
          </p>
        </CardHeader>
        <CardContent>
          <div className="space-y-2">
            <FieldLabel required>Code Serial</FieldLabel>
            <Input
              value={agreementCode}
              onChange={(e) => setAgreementCode(e.target.value.toUpperCase())}
              className="bg-background border-border text-foreground font-mono"
              placeholder="e.g. GZ-2026-000123"
            />
          </div>
        </CardContent>
      </Card>

      {/* ── 5. Supporting documents ───────────────────────────────────────── */}
      <Card className="bg-card border-border shadow-none">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-2">
            <FileText className="h-4 w-4 text-indigo-400" /> Supporting Documents
          </CardTitle>
          <p className="text-xs text-muted-foreground">
            Signed lease / sale agreement, payment receipt — PDF or photo, up to 5 files (10MB each).
          </p>
        </CardHeader>
        <CardContent className="space-y-3">
          {documents.map((d) => (
            <div key={d.key} className="flex items-center justify-between rounded-md border border-border bg-background px-3 py-2">
              <div className="flex items-center gap-2 min-w-0">
                <Paperclip className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                <span className="truncate text-sm text-foreground">{d.name}</span>
              </div>
              <button
                type="button"
                onClick={() => setDocuments((prev) => prev.filter((x) => x.key !== d.key))}
                className="text-muted-foreground hover:text-red-400"
                aria-label={`Remove ${d.name}`}
              >
                <X className="h-4 w-4" />
              </button>
            </div>
          ))}

          <input
            ref={fileInputRef}
            type="file"
            accept="application/pdf,image/jpeg,image/png,image/webp"
            multiple
            className="hidden"
            onChange={(e) => onPickFiles(e.target.files)}
          />
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={uploading || documents.length >= 5}
            onClick={() => fileInputRef.current?.click()}
          >
            {uploading ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Paperclip className="h-3.5 w-3.5" />}
            {uploading ? 'Uploading…' : 'Attach document'}
          </Button>
          {uploadError && <p className="text-xs text-red-400">{uploadError}</p>}
        </CardContent>
      </Card>

      {/* ── 6. Commission preview — read-only, computed by the system ─────── */}
      {preview ? (
        <Card className="bg-card border-border shadow-none">
          <CardHeader className="pb-3">
            <CardTitle className="text-sm font-semibold uppercase tracking-wider text-muted-foreground flex items-center gap-2">
              <PieChart className="h-4 w-4 text-indigo-400" /> Commission (auto-calculated)
            </CardTitle>
            <p className="text-xs text-muted-foreground">
              Computed from the effective commission rule ({preview.totalPct}% of the closing price). Read-only — you cannot edit these values.
            </p>
          </CardHeader>
          <CardContent>
            <div className="flex items-center justify-between pb-2 mb-1 border-b border-border">
              <span className="text-sm font-medium text-foreground">Total Commission</span>
              <span className="text-sm font-mono font-semibold text-indigo-400">ETB {formatETB(preview.total)}</span>
            </div>
            {hasBrokerRow && (
              <CommissionRow label="Broker" pct={preview.broker.pct} amount={preview.broker.amount} />
            )}
            <CommissionRow label="SubCity Admin" pct={preview.subcity_admin.pct} amount={preview.subcity_admin.amount} />
            <CommissionRow label="City Admin" pct={preview.city_admin.pct} amount={preview.city_admin.amount} />
            <CommissionRow label="Company" pct={preview.company.pct} amount={preview.company.amount} />
          </CardContent>
        </Card>
      ) : null}

      {!commissionRule && (
        <div className="rounded-lg border border-amber-500/30 bg-amber-500/10 p-3 flex items-start gap-2">
          <AlertTriangle className="h-4 w-4 text-amber-400 mt-0.5 shrink-0" />
          <p className="text-sm text-amber-300">
            No effective commission rule for {listing.purpose === 'rent' ? 'rental' : 'sale'} / {listing.listing_source}.
            The deal cannot be closed until a Super Admin configures the commission rule.
          </p>
        </div>
      )}

      <div className="pt-1 flex items-center justify-end gap-3">
        {!isFormValid && (
          <p className="text-xs text-muted-foreground">Fill all required fields (*) to continue.</p>
        )}
        <Button
          disabled={!isFormValid || !commissionRule || uploading}
          onClick={() => setOpen(true)}
          className="bg-indigo-600 hover:bg-indigo-700 text-white"
        >
          Review &amp; Close Deal
        </Button>
      </div>

      {/* Irreversible confirmation dialog */}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent className="bg-card border-border text-foreground max-w-md">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2 text-red-400">
              <AlertTriangle className="h-5 w-5" /> Confirm Deal Closure
            </DialogTitle>
            <DialogDescription className="text-muted-foreground">
              This locks the listing, records the financial ledger, notifies City Finance for verification,
              and generates the legal agreement for {buyerName || 'the buyer/tenant'} and {sellerName || 'the seller/owner'} to sign.
              {' '}<strong className="text-foreground">This cannot be undone.</strong>
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-4 py-2">
            {preview && (
              <div className="rounded-lg border border-border bg-background p-3">
                <div className="flex justify-between text-sm mb-2">
                  <span className="text-muted-foreground">Closing price</span>
                  <span className="font-mono font-medium">ETB {formatETB(closingPrice)}</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-muted-foreground">Total commission ({preview.totalPct}%)</span>
                  <span className="font-mono font-medium text-indigo-400">ETB {formatETB(preview.total)}</span>
                </div>
              </div>
            )}

            <div className="space-y-1.5">
              <label className="text-sm text-muted-foreground">Type the listing title to confirm:</label>
              <div className="bg-background p-2.5 rounded-md text-sm font-medium text-muted-foreground select-none border border-border">
                {listing.title}
              </div>
              <Input
                value={confirmTitle}
                onChange={(e) => setConfirmTitle(e.target.value)}
                placeholder={listing.title}
                className="bg-background border-border text-foreground"
                autoFocus
              />
            </div>
            {error && (
              <p className="text-sm text-red-400 bg-red-500/10 border border-red-500/20 rounded p-2">{error}</p>
            )}
          </div>

          <DialogFooter>
            <Button variant="ghost" onClick={() => setOpen(false)} className="text-muted-foreground hover:text-foreground">
              Cancel
            </Button>
            <Button
              onClick={handleSubmit}
              disabled={isPending || !canConfirm}
              className="bg-red-600 hover:bg-red-700 text-white"
            >
              {isPending && <Loader2 className="h-4 w-4 animate-spin" />}
              {isPending ? 'Closing deal…' : 'Confirm Closure'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
