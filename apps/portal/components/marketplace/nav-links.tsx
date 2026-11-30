import { Link } from '@/i18n/navigation';
import { buttonVariants } from '@/components/ui/button';
import { cn } from '@/lib/utils';

export type HeaderNavItem = {
  href: string;
  label: string;
  /** Locale-stripped pathname this item is "on". */
  pathname: string;
  /** When set, the item is only active for this `?purpose=` value. */
  purpose?: string;
};

export const navLinkClass = (active: boolean) =>
  cn(
    buttonVariants({ variant: 'ghost' }),
    'h-10 rounded-full px-3.5 text-sm',
    active
      ? 'bg-secondary text-brand-text hover:bg-secondary'
      : 'text-muted-foreground hover:text-foreground',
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
