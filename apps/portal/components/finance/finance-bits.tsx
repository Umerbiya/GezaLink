import Link from 'next/link';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import type { OrderStatusValue, SlaState } from '@Gezalink/api/modules/billing';

import { ORDER_STATUS_LABEL, ORDER_STATUS_TONE, SLA_LABEL, SLA_TONE, waitingText, type Tone } from '@/lib/finance';
import { cn } from '@/lib/utils';

const TONE: Record<Tone, string> = {
  neutral: 'bg-muted text-muted-foreground',
  info: 'bg-sky-500/10 text-sky-700 dark:text-sky-300',
  success: 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-300',
  warning: 'bg-amber-500/10 text-amber-700 dark:text-amber-300',
  danger: 'bg-red-500/10 text-red-700 dark:text-red-300',
};

export function Pill({ tone, children, title }: { tone: Tone; children: React.ReactNode; title?: string }) {
  return (
    <span title={title} className={cn('inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-xs font-medium whitespace-nowrap', TONE[tone])}>
      {children}
    </span>
  );
}

export function OrderStatusPill({ status }: { status: OrderStatusValue }) {
  return <Pill tone={ORDER_STATUS_TONE[status]}>{ORDER_STATUS_LABEL[status]}</Pill>;
}

/** How long a receipt has waited and where that stands against the SLA. The state is a word, never only a colour. */
export function SlaPill({ minutes, sla }: { minutes: number; sla: SlaState }) {
  return (
    <Pill tone={SLA_TONE[sla]} title={SLA_LABEL[sla]}>
      {waitingText(minutes)}
      <span className="sr-only"> · {SLA_LABEL[sla]}</span>
      {sla !== 'ok' ? <span aria-hidden> · {SLA_LABEL[sla].toLowerCase()}</span> : null}
    </Pill>
  );
}

export function Empty({ title, body }: { title: string; body: string }) {
  return (
    <div className="rounded-xl border border-dashed border-border px-6 py-12 text-center">
      <p className="text-sm font-medium text-foreground">{title}</p>
      <p className="mt-1 text-sm text-muted-foreground">{body}</p>
    </div>
  );
}

/** Previous / next with the range shown, links built by `hrefFor(page)`. */
export function Pager({ page, pageSize, total, hrefFor }: { page: number; pageSize: number; total: number; hrefFor: (page: number) => string }) {
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (total <= pageSize) return null;
  const first = (page - 1) * pageSize + 1;
  const last = Math.min(total, page * pageSize);
  const btn = 'inline-flex h-8 items-center gap-1 rounded-md border border-border px-2.5 text-sm hover:bg-muted';
  return (
    <nav className="flex items-center justify-between gap-3 text-sm text-muted-foreground" aria-label="Pages">
      <span>
        {first}–{last} of {total}
      </span>
      <span className="flex gap-2">
        {page > 1 ? (
          <Link className={btn} href={hrefFor(page - 1)}>
            <ChevronLeft className="h-4 w-4" aria-hidden /> Previous
          </Link>
        ) : null}
        {page < pages ? (
          <Link className={btn} href={hrefFor(page + 1)}>
            Next <ChevronRight className="h-4 w-4" aria-hidden />
          </Link>
        ) : null}
      </span>
    </nav>
  );
}

export function Stat({ label, value, hint, tone = 'neutral' }: { label: string; value: React.ReactNode; hint?: string; tone?: Tone }) {
  return (
    <div className="rounded-xl border border-border bg-card p-4">
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className={cn('mt-1 text-2xl font-semibold tabular-nums', tone === 'danger' ? 'text-red-600 dark:text-red-400' : 'text-foreground')}>{value}</p>
      {hint ? <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p> : null}
    </div>
  );
}

export const inputClass =
  'h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-[3px] focus-visible:ring-ring/50';
