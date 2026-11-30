'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { Car, Zap, Droplets, MoveVertical, ShieldCheck, Sun, Sofa, Plus, Minus, type LucideIcon } from 'lucide-react';
import { buttonVariants } from '@/components/ui/button';
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible';
import { cn } from '@/lib/utils';

type AmenityFlags = {
  has_parking?: boolean;
  has_generator?: boolean;
  has_water_tank?: boolean;
  has_elevator?: boolean;
  has_security_guard?: boolean;
  has_balcony_terrace?: boolean;
  is_furnished?: boolean;
};

const CONFIG: { key: keyof AmenityFlags; labelKey: string; icon: LucideIcon }[] = [
  { key: 'has_parking', labelKey: 'parking', icon: Car },
  { key: 'has_generator', labelKey: 'generator', icon: Zap },
  { key: 'has_water_tank', labelKey: 'waterTank', icon: Droplets },
  { key: 'has_elevator', labelKey: 'elevator', icon: MoveVertical },
  { key: 'has_security_guard', labelKey: 'securityGuard', icon: ShieldCheck },
  { key: 'has_balcony_terrace', labelKey: 'balconyTerrace', icon: Sun },
  { key: 'is_furnished', labelKey: 'furnished', icon: Sofa },
];

const LIMIT = 6;
/** Hiding one or two items behind "+N more" costs a tap and saves nothing: show up to this many outright. */
const SHOW_ALL_UP_TO = 8;

const TRIGGER = cn(buttonVariants({ variant: 'brand-link', size: 'md' }), 'mt-3 h-auto gap-1 px-0 py-1 font-semibold');
const LIST = 'grid grid-cols-2 gap-3 sm:grid-cols-3';

function AmenityItem({ icon: Icon, label }: { icon: LucideIcon; label: string }) {
  return (
    <li className="flex items-center gap-2.5 rounded-xl border border-border bg-card px-3.5 py-3 text-sm font-medium">
      <span className="grid size-8 shrink-0 place-items-center rounded-lg bg-brand-light text-brand-text">
        <Icon className="size-4" aria-hidden />
      </span>
      {label}
    </li>
  );
}

/** Icon grid of the listing's amenities, with a "+N more" expander past a few items. */
export function AmenitiesGrid({ flags }: { flags: AmenityFlags }) {
  const t = useTranslations('amenities');
  const tc = useTranslations('common');
  const [open, setOpen] = useState(false);
  const items = CONFIG.filter((c) => flags[c.key]);
  if (items.length === 0) return null;

  const limit = items.length <= SHOW_ALL_UP_TO ? items.length : LIMIT;
  const head = items.slice(0, limit);
  const rest = items.slice(limit);

  return (
    <section>
      <h2 className="mb-4 text-xl font-semibold heading-2">{t('title')}</h2>
      <Collapsible open={open} onOpenChange={setOpen}>
        <ul className={LIST}>
          {head.map((a) => (
            <AmenityItem key={a.labelKey} icon={a.icon} label={t(a.labelKey)} />
          ))}
        </ul>
        {rest.length > 0 && (
          <>
            <CollapsibleContent>
              <ul className={cn(LIST, 'mt-3')}>
                {rest.map((a) => (
                  <AmenityItem key={a.labelKey} icon={a.icon} label={t(a.labelKey)} />
                ))}
              </ul>
            </CollapsibleContent>
            <CollapsibleTrigger className={TRIGGER}>
              {open ? (
                <>
                  <Minus className="size-4" aria-hidden /> {tc('showLess')}
                </>
              ) : (
                <>
                  <Plus className="size-4" aria-hidden /> {t('moreCount', { count: rest.length })}
                </>
              )}
            </CollapsibleTrigger>
          </>
        )}
      </Collapsible>
    </section>
  );
}
