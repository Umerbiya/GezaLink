'use client';

import { useState, useTransition } from 'react';
import { useLocale, useTranslations } from 'next-intl';
import { toast } from 'sonner';
import { AlertTriangle, Check, CheckCircle2, Clock, Copy, Hourglass, Landmark, Upload } from 'lucide-react';
import { cancelOrderAction, uploadReceiptAction, type getPaymentInstructionsAction } from '@Gezalink/api/modules/billing/actions';
import { cancelSubmissionAction } from '@Gezalink/api/modules/listings/actions';
import { Link, useRouter } from '@/i18n/navigation';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button, buttonVariants } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { orderSubject } from '@/lib/orders';
import { birr, errorCopyKey, PAYABLE_STATUSES, RECEIPT_ACCEPT, RECEIPT_MAX_BYTES } from '@/lib/posting-fee';
import { cn } from '@/lib/utils';

type Result = Awaited<ReturnType<typeof getPaymentInstructionsAction>>;
export type PaymentData = Extract<Result, { error: null }>['data'];

/** A copy button that says so out loud (a toast and a changed label), because a copy nobody can see happen is a copy nobody trusts. */
function CopyButton({ value, label }: { value: string; label: string }) {
  const t = useTranslations('payment');
  const [done, setDone] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(value);
      setDone(true);
      setTimeout(() => setDone(false), 2000);
    } catch {
      toast.error(t('copyFailed'));
    }
  };
  return (
    <Button type="button" variant="outline" size="md" onClick={() => void copy()} aria-label={label}>
      {done ? <Check aria-hidden className="text-brand-text" /> : <Copy aria-hidden />} {done ? t('copied') : t('copy')}
    </Button>
  );
}

/**
 * The payment screen (S4.4): what to pay, the reference to put in the transfer, the accounts, and the receipt upload. It adapts to
 * where the order is (waiting for a receipt, with Finance, rejected with a reason, confirmed, closed), and a buyer can replace
 * their receipt until Finance acts. The reference is the whole matching mechanism, so it is large and copyable.
 */
export function PaymentView({ data, plansOpen }: { data: PaymentData; plansOpen: boolean }) {
  const t = useTranslations('payment');
  const locale = useLocale();
  const router = useRouter();
  const [pending, start] = useTransition();
  const [problem, setProblem] = useState<string | null>(null);
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const { order, accounts, listing } = data;
  const payable = (PAYABLE_STATUSES as readonly string[]).includes(order.status);
  const subject = orderSubject(order.items);
  // a plan order belongs to My plan; while plans are closed that page is a 404, so it goes to the orders instead
  const back =
    subject !== 'plan'
      ? ({ href: '/dashboard', label: 'toDashboard' } as const)
      : plansOpen
        ? ({ href: '/dashboard/plan', label: 'toPlan' } as const)
        : ({ href: '/dashboard/orders', label: 'toOrders' } as const);
  // only a posting fee takes its listing back to a draft when it is cancelled
  const holdsListing = listing?.status === 'pending_payment' && subject === 'posting';
  const statusBody = () => {
    const own = `status.${order.status}.${subject === 'plan' ? 'bodyPlan' : subject === 'boost' ? 'bodyBoost' : 'body'}`;
    return t((t.has(own as never) ? own : `status.${order.status}.body`) as never);
  };
  const fmt = (iso: string) => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));

  const problemText = (error: { code?: string; message?: string } | null | undefined) => {
    const key = errorCopyKey('payment', error);
    return t.has(key as never) ? t(key as never) : t('errors.generic');
  };

  const onSubmit = (form: HTMLFormElement) =>
    start(async () => {
      setProblem(null);
      const body = new FormData(form);
      body.set('order_id', order.id);
      const file = body.get('file');
      if (file instanceof File && file.size > RECEIPT_MAX_BYTES) return setProblem(t('errors.file_too_large'));
      // `datetime-local` has no zone: it is the buyer's own clock, so it is sent as the instant it names
      const paid = String(body.get('paid_at') ?? '');
      if (paid) body.set('paid_at', new Date(paid).toISOString());
      const res = await uploadReceiptAction(body);
      if (res.error) return setProblem(problemText(res.error));
      toast.success(t('receipt.sent'));
      router.refresh();
    });

  const onCancel = () =>
    start(async () => {
      setProblem(null);
      // a posting fee goes back to a draft with its listing; any other order is cancelled on its own
      const res = holdsListing ? await cancelSubmissionAction(listing!.id) : await cancelOrderAction(order.id);
      if (res.error) return setProblem(problemText(res.error));
      toast.success(t('cancelled'));
      router.push(back.href);
    });

  const statusIcon = order.status === 'confirmed' ? CheckCircle2 : order.status === 'payment_submitted' ? Hourglass : order.status === 'rejected' ? AlertTriangle : Clock;
  const StatusIcon = statusIcon;
  const rejectionKey = order.rejection_reason ? `rejectedReason.${order.rejection_reason}` : null;

  return (
    <div className="mx-auto max-w-2xl space-y-5">
      <header>
        <h1 className="text-2xl font-bold heading-1 sm:text-3xl">{t(`heading.${subject}`)}</h1>
        {listing && <p className="mt-1 text-sm text-muted-foreground">{t(subject === 'boost' ? 'forBoost' : 'forListing', { title: listing.title })}</p>}
      </header>

      <Alert variant={order.status === 'rejected' ? 'destructive' : undefined} role="status">
        <StatusIcon aria-hidden />
        <AlertTitle>{t(`status.${order.status}.title` as never)}</AlertTitle>
        <AlertDescription>
          <p>{statusBody()}</p>
          {order.status === 'rejected' && rejectionKey && (
            <p className="mt-1 font-medium">{t.has(rejectionKey as never) ? t(rejectionKey as never) : t('rejectedReason.other')}</p>
          )}
          {order.status === 'awaiting_payment' && <p className="mt-1">{t('payBefore', { date: fmt(order.expires_at) })}</p>}
          {order.status === 'confirmed' && (
            <p className="mt-1"><Link href="/dashboard/invoices" className="font-medium underline underline-offset-4">{t('invoiceLink')}</Link></p>
          )}
        </AlertDescription>
      </Alert>

      <section aria-labelledby="ref-h" className="rounded-2xl border border-border bg-card p-5 shadow-sm">
        <h2 id="ref-h" className="text-sm font-semibold">{t('reference.label')}</h2>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
          <p className="font-mono text-4xl font-bold tracking-[0.2em]" aria-label={t('reference.spoken', { reference: data.reference.split('').join(' ') })}>{data.reference}</p>
          <CopyButton value={data.reference} label={t('reference.copyLabel')} />
        </div>
        <p className="mt-2 text-sm text-muted-foreground">{t('reference.hint')}</p>
        <dl className="mt-4 grid gap-1 border-t border-border pt-3 text-sm sm:grid-cols-2">
          <div><dt className="text-xs text-muted-foreground">{t('amount')}</dt><dd className="text-lg font-semibold">{t('price', { amount: birr(order.total) })}</dd></div>
          <div><dt className="text-xs text-muted-foreground">{t('vat')}</dt><dd>{t('price', { amount: birr(order.vat_amount) })}</dd></div>
        </dl>
      </section>

      {payable && (
        <section aria-labelledby="acc-h" className="rounded-2xl border border-border bg-card p-5 shadow-sm">
          <h2 id="acc-h" className="flex items-center gap-2 text-sm font-semibold"><Landmark className="size-4" aria-hidden /> {t('accounts.title')}</h2>
          {accounts.length === 0 ? (
            <p className="mt-2 text-sm text-muted-foreground">{t('accounts.none')}</p>
          ) : (
            <ul className="mt-3 space-y-3">
              {accounts.map((a) => (
                <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border p-3">
                  <div className="min-w-0">
                    <p className="font-medium">{a.bank_name}</p>
                    <p className="text-sm text-muted-foreground">{t('accounts.holder', { name: a.account_name })}</p>
                    <p className="mt-0.5 font-mono text-base">{a.account_number}</p>
                  </div>
                  <CopyButton value={a.account_number} label={t('accounts.copyLabel', { bank: a.bank_name })} />
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      {payable && (
        <section aria-labelledby="rec-h" className="rounded-2xl border border-border bg-card p-5 shadow-sm">
          <h2 id="rec-h" className="flex items-center gap-2 text-sm font-semibold"><Upload className="size-4" aria-hidden /> {data.receipt_uploaded ? t('receipt.replaceTitle') : t('receipt.title')}</h2>
          <p className="mt-1 text-sm text-muted-foreground">{t('receipt.hint')}</p>
          <form
            className="mt-4 space-y-4"
            onSubmit={(e) => { e.preventDefault(); onSubmit(e.currentTarget); }}
          >
            <div>
              <Label htmlFor="r-file">{t('receipt.file')}</Label>
              <Input id="r-file" name="file" type="file" required accept={RECEIPT_ACCEPT} controlSize="md" className="mt-1.5" />
              <p className="mt-1 text-xs text-muted-foreground">{t('receipt.fileHint')}</p>
            </div>
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <Label htmlFor="r-payer">{t('receipt.payerName')}</Label>
                <Input id="r-payer" name="payer_name" required maxLength={160} controlSize="md" className="mt-1.5" autoComplete="name" />
              </div>
              <div>
                <Label htmlFor="r-bank">{t('receipt.payerBank')}</Label>
                <Input id="r-bank" name="payer_bank" maxLength={120} controlSize="md" className="mt-1.5" />
              </div>
              <div>
                <Label htmlFor="r-paid">{t('receipt.paidAt')}</Label>
                <Input id="r-paid" name="paid_at" type="datetime-local" required controlSize="md" className="mt-1.5" />
              </div>
              <div>
                <Label htmlFor="r-ref">{t('receipt.bankReference')}</Label>
                <Input id="r-ref" name="bank_reference" maxLength={120} controlSize="md" className="mt-1.5" />
              </div>
            </div>
            {problem && <Alert variant="destructive" role="alert"><AlertDescription>{problem}</AlertDescription></Alert>}
            <Button type="submit" size="touch" disabled={pending}>
              {pending ? t('receipt.submitting') : data.receipt_uploaded ? t('receipt.replace') : t('receipt.submit')}
            </Button>
          </form>
        </section>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Link href={back.href} className={buttonVariants({ variant: 'outline', size: 'md' })}>{t(back.label)}</Link>
        {order.status === 'awaiting_payment' && (
          confirmingCancel ? (
            <span className={cn('flex flex-wrap items-center gap-2 rounded-xl border border-border p-2')}>
              <span className="text-sm">{holdsListing ? t('cancelConfirmListing') : t('cancelConfirm')}</span>
              <Button variant="destructive" size="md" disabled={pending} onClick={onCancel}>{t('cancelYes')}</Button>
              <Button variant="outline" size="md" onClick={() => setConfirmingCancel(false)}>{t('cancelNo')}</Button>
            </span>
          ) : (
            <Button variant="ghost" size="md" onClick={() => setConfirmingCancel(true)}>{t('cancel')}</Button>
          )
        )}
        {order.status === 'payment_submitted' && <p className="text-sm text-muted-foreground">{t('cancelBlocked')}</p>}
      </div>
    </div>
  );
}
