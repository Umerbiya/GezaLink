'use client';

import { closeListingDeal } from '@Gezalink/api';
import { createBrowserClient } from '@supabase/ssr';
import { CheckCircle2, Loader2, Upload } from 'lucide-react';
import { useRouter } from 'next/navigation';
import { useRef, useState, useTransition } from 'react';

import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';

const PAYMENTS = [
  { value: 'bank_transfer', label: 'Bank Transfer' },
  { value: 'telebirr', label: 'Telebirr' },
  { value: 'chapa', label: 'Chapa' },
  { value: 'cash', label: 'Cash' },
] as const;

type Payment = (typeof PAYMENTS)[number]['value'];

export function DealCloseForm({ listingId, listingTitle, showingId }: { listingId: string; listingTitle: string | null; showingId?: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const fileRef = useRef<HTMLInputElement>(null);

  const [closingPrice, setClosingPrice] = useState('');
  const [contractType, setContractType] = useState<'rental' | 'sale'>('rental');
  const [buyerName, setBuyerName] = useState('');
  const [buyerPhone, setBuyerPhone] = useState('');
  const [payment, setPayment] = useState<Payment>('bank_transfer');
  const [reference, setReference] = useState('');
  const [remarks, setRemarks] = useState('');
  const [docs, setDocs] = useState<string[]>([]);
  const [uploading, setUploading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reference_id, setReferenceId] = useState<string | null>(null);

  const valid = Number(closingPrice) > 0 && buyerName.trim() && buyerPhone.trim().length >= 9 && reference.trim();

  const upload = async (files: FileList | null) => {
    if (!files?.length) return;
    setUploading(true);
    setError(null);
    try {
      const supabase = createBrowserClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!);
      const keys: string[] = [];
      for (const file of Array.from(files)) {
        const ext = file.name.split('.').pop() ?? 'jpg';
        const key = `deals/${listingId}/${Date.now()}-${Math.random().toString(36).slice(2, 7)}.${ext}`;
        const { error: upErr } = await supabase.storage.from('media').upload(key, file, { contentType: file.type });
        if (upErr) throw upErr;
        keys.push(key);
      }
      setDocs((d) => [...d, ...keys]);
    } catch {
      setError('Document upload failed. You can still submit without it.');
    } finally {
      setUploading(false);
    }
  };

  const submit = () => {
    setError(null);
    startTransition(async () => {
      const res = await closeListingDeal({
        listingId,
        closingPrice: closingPrice,
        showingRequestId: showingId,
        contractType,
        buyerName: buyerName.trim(),
        buyerPhone: buyerPhone.trim(),
        paymentChannel: payment,
        paymentReference: reference.trim(),
        remarks: remarks.trim() || undefined,
        documents: docs,
      });
      if (res.error) return setError(res.error.message);
      setReferenceId(res.data?.transactionId ?? 'submitted');
    });
  };

  if (reference_id) {
    return (
      <Card className="flex flex-col items-center gap-3 py-10 text-center">
        <CheckCircle2 className="h-12 w-12 text-emerald-600" />
        <p className="text-lg font-bold text-foreground">Deal submitted successfully</p>
        <p className="text-sm text-muted-foreground">
          Reference: {reference_id}. City Finance will verify and activate commissions.
        </p>
        <Button className="mt-2" onClick={() => router.replace('/dashboard/subcity')}>
          Done
        </Button>
      </Card>
    );
  }

  return (
    <div className="space-y-4 pb-8">
      {listingTitle ? <p className="text-sm text-muted-foreground">Closing: <span className="font-medium text-foreground">{listingTitle}</span></p> : null}

      <Field label="Closing Price (ETB)" required>
        <Input inputMode="numeric" value={closingPrice} onChange={(e) => setClosingPrice(e.target.value.replace(/[^0-9.]/g, ''))} className="h-11" />
      </Field>

      <Field label="Contract Type" required>
        <Segmented options={[{ value: 'rental', label: 'Rental' }, { value: 'sale', label: 'Sale' }]} value={contractType} onChange={(v) => setContractType(v as 'rental' | 'sale')} />
      </Field>

      <Field label="Buyer / Tenant Name" required>
        <Input value={buyerName} onChange={(e) => setBuyerName(e.target.value)} className="h-11" />
      </Field>
      <Field label="Buyer / Tenant Phone" required>
        <Input inputMode="tel" value={buyerPhone} onChange={(e) => setBuyerPhone(e.target.value)} className="h-11" />
      </Field>

      <Field label="Payment Method" required>
        <Segmented options={PAYMENTS as unknown as { value: string; label: string }[]} value={payment} onChange={(v) => setPayment(v as Payment)} />
      </Field>

      <Field label="Payment Transaction Reference" required>
        <Input value={reference} onChange={(e) => setReference(e.target.value)} className="h-11" />
      </Field>

      <Field label="Supporting Documents">
        <input ref={fileRef} type="file" accept="image/*,application/pdf" multiple hidden onChange={(e) => upload(e.target.files)} />
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="flex h-11 w-full items-center justify-center gap-2 rounded-lg border border-dashed border-border text-sm text-muted-foreground"
        >
          {uploading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Upload className="h-4 w-4" />}
          {docs.length ? `${docs.length} file(s) attached — add more` : 'Signed agreement / payment receipt'}
        </button>
      </Field>

      <Field label="Remarks">
        <Textarea value={remarks} onChange={(e) => setRemarks(e.target.value)} rows={3} />
      </Field>

      <Card className="bg-muted/40 p-3 text-xs text-muted-foreground">
        Commission (Total, Company, City, SubCity, Broker) is calculated automatically — you never enter it.
      </Card>

      {error ? <p className="text-sm text-destructive">{error}</p> : null}

      <div className="sticky bottom-0 -mx-4 border-t border-border bg-background/95 p-4 backdrop-blur">
        <Button className="h-12 w-full" disabled={!valid || pending || uploading} onClick={submit}>
          {pending ? <Loader2 className="h-5 w-5 animate-spin" /> : 'Submit Deal'}
        </Button>
      </div>
    </div>
  );
}

function Field({ label, required, children }: { label: string; required?: boolean; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label className="text-sm font-medium text-muted-foreground">
        {label}
        {required ? <span className="text-primary"> *</span> : null}
      </label>
      {children}
    </div>
  );
}

function Segmented({ options, value, onChange }: { options: { value: string; label: string }[]; value: string; onChange: (v: string) => void }) {
  return (
    <div className="grid grid-flow-col gap-2">
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          onClick={() => onChange(o.value)}
          className={cn('h-11 rounded-lg border text-sm font-medium', value === o.value ? 'border-primary bg-primary text-primary-foreground' : 'border-border')}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
