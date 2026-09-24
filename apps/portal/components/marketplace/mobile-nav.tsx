'use client';

import { useTranslations } from 'next-intl';

import { useState } from 'react';
import { Menu } from 'lucide-react';
import {
  Sheet,
  SheetContent,
  SheetHeader,
  SheetTitle,
  SheetTrigger,
} from '@/components/ui/sheet';
import { Link } from '@/i18n/navigation';
import { BrandIcon } from '@/components/brand/brand-icon';

/**
 * Slide-in navigation drawer for small screens. Links close the drawer on tap.
 */
export function MobileNav({ items }: { items: { href: string; label: string }[] }) {
  const t = useTranslations('common');
  const [open, setOpen] = useState(false);

  return (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger
        aria-label={t('openMenu')}
        className="grid size-10 place-items-center rounded-full text-foreground hover:bg-muted md:hidden"
      >
        <Menu className="size-5" />
      </SheetTrigger>
      <SheetContent side="left" className="w-72 p-0">
        <SheetHeader className="border-b border-border px-5 py-4 text-left">
          <SheetTitle className="flex items-center gap-2 text-lg font-bold tracking-tight">
            <BrandIcon variant="light" className="size-6 shrink-0 dark:hidden" />
            <BrandIcon variant="dark" className="size-6 shrink-0 hidden dark:block" />
            <span>Geza<span className="text-brand">link</span></span>
          </SheetTitle>
        </SheetHeader>
        <nav className="flex flex-col p-3">
          {items.map((item) => (
            <Link
              key={item.href}
              href={item.href}
              onClick={() => setOpen(false)}
              className="rounded-lg px-3 py-3 text-base font-medium text-foreground hover:bg-muted"
            >
              {item.label}
            </Link>
          ))}
        </nav>
      </SheetContent>
    </Sheet>
  );
}
