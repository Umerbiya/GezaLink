import { cn } from '@/lib/utils';

/** A property reference in a list or a header: one click selects all of it. Renders nothing without one. */
export function ListingRefText({ value, className }: { value: string | null | undefined; className?: string }) {
  if (!value) return null;
  return <span className={cn('select-all whitespace-nowrap font-mono text-xs tabular-nums text-muted-foreground', className)}>{value}</span>;
}
