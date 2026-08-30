import { getTranslations } from 'next-intl/server';
import { Percent, ChevronRight } from 'lucide-react';
import { Link } from '@/i18n/navigation';

/**
 * Explore discounts banner (E9) — surfaces active price drops on the browse feed
 * and links to `/discounts`. Rendered only when `count > 0` (the caller passes the
 * live count from `getActiveDiscountCount`).
 */
export async function DiscountsBanner({ count }: { count: number }) {
  if (count <= 0) return null;
  const t = await getTranslations('common');

  return (
    <Link
      href="/discounts"
      className="flex items-center gap-3 rounded-2xl border border-[var(--danger)]/20 bg-[var(--danger)]/[0.06] p-4 transition-colors hover:bg-[var(--danger)]/10"
    >
      <span className="grid size-11 shrink-0 place-items-center rounded-full bg-[var(--danger)]/15">
        <Percent className="size-5 text-[var(--danger)]" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[11px] font-bold uppercase tracking-wider text-[var(--danger)]">
          {t('dealsBannerTitle')}
        </span>
        <span className="mt-0.5 block text-sm font-semibold text-foreground">
          {t('discountCount', { count })}
        </span>
      </span>
      <ChevronRight className="size-5 shrink-0 text-muted-foreground" />
    </Link>
  );
}
