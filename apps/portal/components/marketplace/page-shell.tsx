import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';

/**
 * Layout primitives shared by every `(public)` page, so container widths,
 * heading scale and empty states are one decision instead of one per page.
 * All are server-safe (no hooks), usable from server and client components.
 */

const CONTAINER_SIZES = {
  /** Browse surfaces: grids, map, listing detail. */
  default: 'max-w-7xl',
  /** Reading surfaces: legal, FAQ, contact, single-column flows. */
  narrow: 'max-w-3xl',
} as const;

export function PageContainer({
  children,
  size = 'default',
  className,
  as: Tag = 'div',
}: {
  children: React.ReactNode;
  size?: keyof typeof CONTAINER_SIZES;
  className?: string;
  as?: 'div' | 'section' | 'article';
}) {
  return (
    <Tag className={cn('mx-auto w-full px-4 sm:px-6 lg:px-8', CONTAINER_SIZES[size], className)}>
      {children}
    </Tag>
  );
}

export function PageHeader({
  title,
  description,
  eyebrow,
  actions,
  className,
  eyebrowClassName,
}: {
  title: React.ReactNode;
  description?: React.ReactNode;
  eyebrow?: React.ReactNode;
  actions?: React.ReactNode;
  className?: string;
  eyebrowClassName?: string;
}) {
  return (
    <header className={cn('flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between', className)}>
      <div className="min-w-0">
        {eyebrow ? (
          <p className={cn('text-xs font-semibold uppercase tracking-[0.12em] text-brand', eyebrowClassName)}>
            {eyebrow}
          </p>
        ) : null}
        <h1 className={cn('text-2xl font-bold tracking-[-0.02em] text-foreground sm:text-3xl', eyebrow && 'mt-1.5')}>
          {title}
        </h1>
        {description ? (
          <p className="mt-2 max-w-prose text-[0.9375rem] leading-relaxed text-muted-foreground">{description}</p>
        ) : null}
      </div>
      {actions ? <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div> : null}
    </header>
  );
}

export function EmptyState({
  icon: Icon,
  title,
  body,
  action,
  tone = 'brand',
  className,
}: {
  icon: LucideIcon;
  title: React.ReactNode;
  body?: React.ReactNode;
  action?: React.ReactNode;
  tone?: 'brand' | 'danger' | 'muted';
  className?: string;
}) {
  return (
    <div
      className={cn(
        'flex flex-col items-center rounded-2xl border border-dashed border-border bg-card/60 px-6 py-16 text-center sm:py-20',
        className,
      )}
    >
      <span
        className={cn(
          'grid size-14 place-items-center rounded-full',
          tone === 'brand' && 'bg-brand-light text-brand',
          tone === 'danger' && 'bg-danger-bg text-danger',
          tone === 'muted' && 'bg-muted text-muted-foreground',
        )}
        aria-hidden
      >
        <Icon className="size-6" />
      </span>
      <p className="mt-5 text-lg font-semibold text-foreground">{title}</p>
      {body ? <p className="mt-1.5 max-w-sm text-sm leading-relaxed text-muted-foreground">{body}</p> : null}
      {action ? <div className="mt-6 flex flex-wrap items-center justify-center gap-3">{action}</div> : null}
    </div>
  );
}
