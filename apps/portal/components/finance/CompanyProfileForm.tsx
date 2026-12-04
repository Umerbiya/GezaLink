'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { updateCompanyProfileAction } from '@Gezalink/api/modules/billing/actions';
import type { InvoiceSeller } from '@Gezalink/api/modules/billing';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { billingErrorText } from '@/lib/billing';
import { inputClass } from './finance-bits';

/** The seller printed on every new invoice. Admin edits it; Finance reads it. An invoice already issued keeps the copy it made. */
export function CompanyProfileForm({ seller, canEdit }: { seller: InvoiceSeller; canEdit: boolean }) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [draft, setDraft] = useState({
    legal_name: seller.legal_name,
    tin: seller.tin ?? '',
    address: seller.address ?? '',
    email: seller.email ?? '',
    phone: seller.phone ?? '',
  });
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const set = (k: keyof typeof draft, v: string) => {
    setDraft((d) => ({ ...d, [k]: v }));
    setSaved(false);
  };

  const save = () =>
    start(async () => {
      setError(null);
      const res = await updateCompanyProfileAction(draft);
      if (res.error) return setError(billingErrorText(res.error));
      setSaved(true);
      router.refresh();
    });

  const fields: { key: keyof typeof draft; label: string; max: number }[] = [
    { key: 'legal_name', label: 'Company name', max: 160 },
    { key: 'tin', label: 'TIN (optional)', max: 20 },
    { key: 'address', label: 'Address (optional)', max: 300 },
    { key: 'email', label: 'Billing email (optional)', max: 120 },
    { key: 'phone', label: 'Phone (optional)', max: 40 },
  ];

  return (
    <Card>
      <CardHeader>
        <CardTitle>Seller details on invoices</CardTitle>
        <CardDescription>Printed at the top of every new invoice. Invoices already issued keep what they had.</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          {fields.map((f) => (
            <label key={f.key} className="block space-y-1">
              <span className="text-xs font-medium text-muted-foreground">{f.label}</span>
              <input value={draft[f.key]} onChange={(e) => set(f.key, e.target.value)} maxLength={f.max} disabled={!canEdit || pending} className={inputClass} />
            </label>
          ))}
        </div>
        {error ? <p role="alert" className="text-sm text-red-600 dark:text-red-400">{error}</p> : null}
        {canEdit ? (
          <div className="flex items-center gap-3">
            <Button type="button" onClick={save} disabled={pending}>
              {pending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null} Save
            </Button>
            {saved ? <span role="status" className="text-sm text-muted-foreground">Saved.</span> : null}
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">Only an administrator can change these.</p>
        )}
      </CardContent>
    </Card>
  );
}
