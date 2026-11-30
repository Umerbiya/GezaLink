'use client';

import { useTranslations } from 'next-intl';
import { Percent, ChevronRight } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '@/components/ui/item';

/**
 * Explore discounts item (E9): surfaces active price drops on the browse feed and links to
 * `/discounts`. The caller passes the live count from `getActiveDiscountCount` and renders it
 * only when positive.
 */
export function DiscountsItem({ count }: { count: number }) {
  const t = useTranslations('common');
  return (
    <Item
      variant="outline"
      className="border-danger/25 bg-danger/[0.06] hover:bg-danger/10"
      render={<Link href="/discounts" />}
    >
      <ItemMedia variant="icon" className="size-10 rounded-full bg-danger/15 text-danger-text">
        <Percent aria-hidden />
      </ItemMedia>
      <ItemContent>
        <ItemDescription className="text-[11px] font-bold uppercase tracking-wider text-danger-text">
          {t('dealsBannerTitle')}
        </ItemDescription>
        <ItemTitle className="text-foreground">{t('discountCount', { count })}</ItemTitle>
      </ItemContent>
      <ItemActions>
        <ChevronRight className="size-5 text-muted-foreground" aria-hidden />
      </ItemActions>
    </Item>
  );
}
