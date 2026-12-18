import { Link } from '@/i18n/navigation';
import { cn } from '@/lib/utils';

export type HeaderNavItem = {
  href: string;
  label: string;
  /** Locale-stripped pathname this item is "on". */
  pathname: string;
  /** When set, the item is only active for this `?purpose=` value. */
  purpose?: string;
};

/**
 * A quiet text link; the current page gets a 2px brand underline that sits on the header's bottom
 * border (the header is `--header-h` tall and the link 36px, so the underline is offset by half the
 * difference).
 */
export const navLinkClass = (active: boolean) =>
  cn(
    'relative inline-flex h-9 items-center rounded-md px-3 text-sm font-medium outline-none transition-colors focus-visible:ring-3 focus-visible:ring-ring/50',
    'after:absolute after:inset-x-3 after:-bottom-[10px] after:h-0.5 after:rounded-full after:bg-primary after:transition-opacity',
    active
      ? 'text-foreground after:opacity-100'
      : 'text-muted-foreground after:opacity-0 hover:bg-muted hover:text-foreground',
  );

/** The links themselves. No hooks: renders on the server and inside the client island alike. */
export function NavLinks({ items, activeHref }: { items: HeaderNavItem[]; activeHref?: string }) {
  return (
    <>
      {items.map((item) => (
        <Link
          key={item.href}
          href={item.href}
          aria-current={item.href === activeHref ? 'page' : undefined}
          className={navLinkClass(item.href === activeHref)}
        >
          {item.label}
        </Link>
      ))}
    </>
  );
}
