'use client';

import { useState, useTransition } from 'react';
import { Download, Loader2 } from 'lucide-react';
import { getInvoiceDownloadAction } from '@Gezalink/api/modules/billing/actions';

import { Button } from '@/components/ui/button';
import { billingErrorText } from '@/lib/billing';

const LANGUAGES = [
  { locale: 'en', label: 'English' },
  { locale: 'am', label: 'አማርኛ' },
] as const;

/** One button per language; each asks for a five-minute presigned link and opens it. The PDF may still be rendering: the refusal says so. */
export function InvoiceDownloadButtons({ invoiceId, number, disabled }: { invoiceId: string; number: string; disabled?: boolean }) {
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  const open = (locale: string) =>
    start(async () => {
      setProblem(null);
      setBusy(locale);
      const res = await getInvoiceDownloadAction({ id: invoiceId, locale });
      setBusy(null);
      if (res.error) {
        setProblem(billingErrorText(res.error));
        return;
      }
      window.open(res.data.url, '_blank', 'noopener,noreferrer');
    });

  return (
    <div className="flex flex-col items-start gap-1">
      <div className="flex gap-2">
        {LANGUAGES.map((l) => (
          <Button
            key={l.locale}
            type="button"
            size="sm"
            variant="outline"
            disabled={disabled || pending}
            onClick={() => open(l.locale)}
            aria-label={`Download invoice ${number} in ${l.label}`}
          >
            {busy === l.locale ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden /> : <Download className="h-3.5 w-3.5" aria-hidden />}
            {l.label}
          </Button>
        ))}
      </div>
      {problem ? (
        <p role="alert" className="text-xs text-red-600 dark:text-red-400">
          {problem}
        </p>
      ) : null}
    </div>
  );
}
