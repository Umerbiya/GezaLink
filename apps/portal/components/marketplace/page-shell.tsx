import type { LucideIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import { Empty, EmptyContent, EmptyDescription, EmptyHeader, EmptyMedia, EmptyTitle } from '@/components/ui/empty';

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
          <p className={cn('text-xs font-semibold uppercase tracking-[0.12em] text-brand-text', eyebrowClassName)}>
            {eyebrow}
          </p>
        ) : null}
        <h1 className={cn('text-2xl font-bold heading-1 text-foreground sm:text-3xl', eyebrow && 'mt-1.5')}>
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

/**
 * Built on shadcn `Empty`. `as` is the title's heading level: `h2` inside a page that already
 * has an `h1` (the default), `h1` when the empty state *is* the page (404, invalid link).
 */
export function EmptyState({
  icon: Icon,
  title,
  body,
  action,
  tone = 'brand',
  as = 'h2',
  className,
}: {
  icon: LucideIcon;
  title: React.ReactNode;
  body?: React.ReactNode;
  action?: React.ReactNode;
  tone?: 'brand' | 'danger' | 'muted';
  as?: 'h1' | 'h2' | 'h3';
  className?: string;
}) {
  return (
    <Empty className={cn('rounded-2xl border bg-card/60 px-6 py-16 sm:py-20', className)}>
      <EmptyHeader className="max-w-sm gap-1.5">
        <EmptyMedia
          className={cn(
            'mb-3.5 size-14 rounded-full',
            tone === 'brand' && 'bg-brand-light text-brand-text',
            tone === 'danger' && 'bg-danger-bg text-danger-text',
            tone === 'muted' && 'bg-muted text-muted-foreground',
          )}
          aria-hidden
        >
          <Icon className="size-6" />
        </EmptyMedia>
        <EmptyTitle as={as} className="text-lg font-semibold text-foreground">
          {title}
        </EmptyTitle>
        {body ? <EmptyDescription className="max-w-sm">{body}</EmptyDescription> : null}
      </EmptyHeader>
      {action ? (
        <EmptyContent className="max-w-none flex-row flex-wrap justify-center gap-3">{action}</EmptyContent>
      ) : null}
    </Empty>
  );
}
