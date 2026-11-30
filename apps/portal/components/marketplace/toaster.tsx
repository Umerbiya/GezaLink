'use client';

import { useTranslations } from 'next-intl';

import { Toaster } from '@/components/ui/sonner';

/**
 * The one toast host for the public site (mounted in the `(public)` layout, inside
 * `.marketplace`, so it picks up the brand tokens). Sonner renders an
 * `aria-live="polite"` region, so toasts are announced without extra work. The offset keeps
 * them clear of the fixed mobile action bar on a listing (<= 80 px plus the safe area).
 */
export function MarketplaceToaster() {
  const t = useTranslations('common');
  return (
    <Toaster
      position="bottom-center"
      containerAriaLabel={t('notificationsRegion')}
      offset={24}
      mobileOffset={{ bottom: 'calc(env(safe-area-inset-bottom) + 6rem)', left: 16, right: 16 }}
    />
  );
}
