import Link from 'next/link';

import { cn } from '@/lib/utils';

/** Scrollable filter tabs (server component — plain links preserve RSC data flow). */
export function FilterTabs({
  basePath,
  param = 'status',
  current,
  options,
}: {
  basePath: string;
  param?: string;
  current: string;
  options: { value: string; label: string }[];
}) {
  return (
    <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1">
      {options.map((o) => {
        const active = o.value === current;
        const href = o.value === options[0].value ? basePath : `${basePath}?${param}=${o.value}`;
        return (
          <Link
            key={o.value}
            href={href}
            className={cn(
              'flex h-9 shrink-0 items-center rounded-full border px-4 text-sm font-medium transition-colors',
              active ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card text-muted-foreground',
            )}
          >
            {o.label}
          </Link>
        );
      })}
    </div>
  );
}
