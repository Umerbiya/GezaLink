import { useLocale, useTranslations } from 'next-intl';
import { ReceiptText } from 'lucide-react';
import type { MyOrderRow } from '@Gezalink/api/modules/billing';
import { Link } from '@/i18n/navigation';
import { orderSubject, sortOrders } from '@/lib/orders';
import { birr } from '@/lib/posting-fee';
import { cn } from '@/lib/utils';

/**
 * "Orders" (dec-23 4.1): every order the member has opened, unpaid first, so a purchase left half way can be found again and paid.
 * A confirmed order also links to its invoice.
 */
export function OrdersView({ orders }: { orders: MyOrderRow[] }) {
  const t = useTranslations('orders');
  const locale = useLocale();
  const date = (iso: string) => new Intl.DateTimeFormat(locale, { dateStyle: 'medium', timeZone: 'Africa/Addis_Ababa' }).format(new Date(iso));

  const about = (o: MyOrderRow) => {
    const subject = orderSubject(o.items);
    if (subject === 'plan') {
      const name = locale === 'am' ? o.plan_name_am : o.plan_name_en;
      return name ? t('for.planNamed', { name }) : t('for.plan');
    }
    return o.listing_title ? t(`for.${subject}Named`, { title: `${o.listing_title} (${o.listing_reference})` }) : t(`for.${subject}`);
  };

  return (
    <div className="space-y-6">
      <header>
        <h1 className="text-2xl font-bold tracking-tight">{t('title')}</h1>
        <p className="mt-1 text-sm text-muted-foreground">{t('subtitle')}</p>
      </header>

      {orders.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-border px-6 py-10 text-center">
          <ReceiptText className="mx-auto h-8 w-8 text-muted-foreground" aria-hidden />
          <p className="mt-3 text-sm font-medium">{t('empty.title')}</p>
          <p className="mt-1 text-sm text-muted-foreground">{t('empty.body')}</p>
        </div>
      ) : (
        <ul className="divide-y divide-border rounded-2xl border border-border bg-card">
          {sortOrders(orders).map((o) => {
            const unpaid = o.status === 'awaiting_payment' || o.status === 'rejected';
            return (
              <li key={o.id} className="space-y-1 p-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="min-w-0 break-words text-sm font-medium">{about(o)}</p>
                  <span
                    className={cn(
                      'rounded-md px-1.5 py-0.5 text-xs font-medium',
                      unpaid ? 'bg-gold-bg text-gold-text' : 'bg-muted text-muted-foreground',
                    )}
                  >
                    {t(`status.${o.status}` as never)}
                  </span>
                </div>
                <p className="text-sm tabular-nums">{t('total', { amount: birr(o.total) })}</p>
                <p className="text-xs text-muted-foreground">
                  {t('opened', { date: date(o.created_at) })}
                  {o.status === 'awaiting_payment' ? ` · ${t('payBefore', { date: date(o.expires_at) })}` : null}
                </p>
                <p className="flex flex-wrap gap-x-4 gap-y-1 pt-1 text-sm">
                  <Link href={`/dashboard/orders/${o.id}`} className="font-medium text-brand-text underline underline-offset-4">
                    {t(unpaid ? 'pay' : 'open', { reference: o.reference })}
                  </Link>
                  {o.invoice ? (
                    <Link href={`/dashboard/invoices#invoice-${o.invoice.id}`} className="font-medium text-brand-text underline underline-offset-4">
                      {t('invoice', { number: o.invoice.number })}
                    </Link>
                  ) : null}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
