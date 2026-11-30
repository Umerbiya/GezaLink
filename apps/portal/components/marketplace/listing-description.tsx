'use client';

import { useTranslations } from 'next-intl';

import { useState } from 'react';
import { ChevronDown } from 'lucide-react';
import { buttonVariants } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { cn } from '@/lib/utils';

const BODY = 'whitespace-pre-line text-base leading-relaxed text-foreground/90';
const TRIGGER = cn(buttonVariants({ variant: 'brand-link', size: 'md' }), 'mt-1 h-auto gap-1 px-0 py-1 font-semibold');

/**
 * Property description with a "Show more/less" toggle when the copy is long.
 * Collapsed it shows a 4-line clamp; the full text lives in the collapsible panel, so the
 * trigger carries `aria-expanded` / `aria-controls` and the copy is never in the DOM twice.
 * Short descriptions render in full with no control.
 */
export function ListingDescription({ text }: { text: string }) {
  const t = useTranslations('common');
  const [open, setOpen] = useState(false);

  if (text.length <= 320) return <p className={BODY}>{text}</p>;

  return (
    <Collapsible open={open} onOpenChange={setOpen}>
      {!open && <p className={cn(BODY, 'line-clamp-4')}>{text}</p>}
      <CollapsibleContent>
        <p className={BODY}>{text}</p>
      </CollapsibleContent>
      <CollapsibleTrigger className={TRIGGER}>
        {open ? t('showLess') : t('showMore')}
        <ChevronDown className={cn('size-4 transition-transform', open && 'rotate-180')} aria-hidden />
      </CollapsibleTrigger>
    </Collapsible>
  );
}
