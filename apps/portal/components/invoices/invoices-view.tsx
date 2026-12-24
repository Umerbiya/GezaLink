'use client';

import { useState, useTransition } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { Download, Loader2, ReceiptText } from 'lucide-react';
import { getInvoiceDownloadAction, saveBillingDetailsAction } from '@Gezalink/api/modules/billing/actions';
import type { BillingDetails, InvoiceView } from '@Gezalink/api/modules/billing';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Textarea } from '@/components/ui/textarea';
import { birr } from '@/lib/posting-fee';
import { DETAILS_LIMITS, detailsProblem, invoiceErrorKey } from '@/lib/invoices';

const LANGUAGES = ['en', 'am'] as const;

/**
 * "Invoices" (S4.7): the buyer's tax invoices with a PDF in each language, and the details printed on the next ones. A download asks
 * the server for a five-minute presigned link and opens it; an invoice whose PDF has not been rendered yet says so rather than failing.
 */
export function InvoicesView({ invoices, details }: { invoices: InvoiceView[]; details: BillingDetails }) {
  const t = useTranslations('invoices');
  const locale = useLocale();
  const [pending, start] = useTransition();
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [form, setForm] = useState({ legal_name: details.legal_name ?? '', tin: details.tin ?? '', address: details.address ?? '' });
  const [formError, setFormError] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);

  const say = (key: string) => (t.has(key as never) ? t(key as never) : t('errors.generic'));
  const date = (iso: string) => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'Africa/Addis_Ababa' }).format(new Date(iso));

  const download = (inv: InvoiceView, lang: (typeof LANGUAGES)[number]) =>
    start(async () => {
      setProblem(null);
      setBusy(`${inv.id}:${lang}`);
      const res = await getInvoiceDownloadAction({ id: inv.id, locale: lang });
      setBusy(null);
      if (res.error) return setProblem(say(invoiceErrorKey(res.error)));
      window.open(res.data.url, '_blank', 'noopener,noreferrer');
    });

  const save = () => {
    setSaved(false);
    const bad = detailsProblem(form);
    if (bad) return setFormError(say(`errors.${bad}`));
    setFormError(null);
    start(async () => {
      const res = await saveBillingDetailsAction(form);
      if (res.error) return setFormError(say(invoiceErrorKey(res.error)));
      setSaved(true);
    });
  };

  return (
    <div className="space-y-8">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">{t('title')}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t('subtitle')}</p>
      </header>

      <section aria-labelledby="invoice-list" className="space-y-3">
        <h2 id="invoice-list" className="text-base font-semibold">{t('list.title')}</h2>
        {problem ? (
          <Alert variant="destructive" role="alert">
            <AlertDescription>{problem}</AlertDescription>
          </Alert>
        ) : null}
        {invoices.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-border px-6 py-10 text-center">
            <ReceiptText className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden />
            <p className="mt-3 text-sm font-medium">{t('empty.title')}</p>
            <p className="mt-1 text-sm text-muted-foreground">{t('empty.body')}</p>
          </div>
        ) : (
          <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
            {invoices.map((inv) => (
              <li key={inv.id} id={`invoice-${inv.id}`} className="flex scroll-mt-24 flex-wrap items-center justify-between gap-3 p-4">
                <div className="min-w-0 space-y-0.5">
                  <p className="font-mono text-sm font-semibold">{inv.number}</p>
                  <p className="text-xs text-muted-foreground">
                    {t('list.issued', { date: date(inv.issued_at) })} · {t('list.order', { reference: inv.reference ?? '' })}
                  </p>
                  <p className="text-sm tabular-nums">
                    {t('list.total', { amount: birr(inv.total) })}
                    {inv.refunded_at ? <span className="ml-2 rounded-md bg-gold-bg px-1.5 py-0.5 text-xs font-medium text-gold-text">{t('list.refunded')}</span> : null}
                  </p>
                  {!inv.has_pdf ? <p className="text-xs text-muted-foreground">{t('list.preparing')}</p> : null}
                </div>
                <div className="flex gap-2">
                  {LANGUAGES.map((lang) => (
                    <Button
                      key={lang}
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={pending || !inv.has_pdf}
                      onClick={() => download(inv, lang)}
                      aria-label={t('list.downloadLabel', { number: inv.number, language: t(`list.language.${lang}`) })}
                    >
                      {busy === `${inv.id}:${lang}` ? <Loader2 className="animate-spin" aria-hidden /> : <Download aria-hidden />}
                      {t(`list.language.${lang}`)}
                    </Button>
                  ))}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section aria-labelledby="billing-details" className="rounded-2xl border border-border bg-card p-5">
        <h2 id="billing-details" className="text-base font-semibold">{t('details.title')}</h2>
        <p className="mt-1 text-sm text-muted-foreground">{t('details.intro')}</p>
        <div className="mt-4 grid gap-4 sm:max-w-xl">
          <label className="block space-y-1">
            <span className="text-sm font-medium">{t('details.name')}</span>
            <Input value={form.legal_name} maxLength={DETAILS_LIMITS.name} onChange={(e) => { setForm({ ...form, legal_name: e.target.value }); setSaved(false); }} aria-describedby="name-help" />
            <span id="name-help" className="block text-xs text-muted-foreground">{t('details.nameHelp')}</span>
          </label>
          <label className="block space-y-1">
            <span className="text-sm font-medium">{t('details.tin')}</span>
            <Input value={form.tin} maxLength={DETAILS_LIMITS.tin} onChange={(e) => { setForm({ ...form, tin: e.target.value }); setSaved(false); }} aria-describedby="tin-help" inputMode="text" autoComplete="off" />
            <span id="tin-help" className="block text-xs text-muted-foreground">{t('details.tinHelp')}</span>
          </label>
          <label className="block space-y-1">
            <span className="text-sm font-medium">{t('details.address')}</span>
            <Textarea value={form.address} maxLength={DETAILS_LIMITS.address} rows={3} className="resize-none" onChange={(e) => { setForm({ ...form, address: e.target.value }); setSaved(false); }} />
          </label>
          {formError ? <p role="alert" className="text-sm text-danger-text">{formError}</p> : null}
          <div className="flex items-center gap-3">
            <Button type="button" onClick={save} disabled={pending}>
              {pending && !busy ? <Loader2 className="animate-spin" aria-hidden /> : null}
              {pending && !busy ? t('details.saving') : t('details.save')}
            </Button>
            {saved ? <span role="status" className="text-sm text-muted-foreground">{t('details.saved')}</span> : null}
          </div>
        </div>
      </section>
    </div>
  );
}
