'use client';

import { useTranslations } from 'next-intl';
import { ExternalLink } from 'lucide-react';
import { buttonVariants } from '@/components/ui/button';
import { useMobilePlatform } from '@/hooks/use-mobile-device';
import { ownerAppLink } from '@/lib/owner-listing-status';

/**
 * "Manage in the app" for one listing. A `gezalink://` link only opens something on a phone
 * (audit C-35), so a desktop visitor gets no link: the page header already says where editing
 * happens.
 */
export function ManageInAppLink({ listingId }: { listingId: string }) {
  const t = useTranslations('owner');
  const platform = useMobilePlatform();
  if (!platform) return null;
  return (
    // Plain anchor: gezalink:// is an external scheme, not a portal route.
    <a href={ownerAppLink(listingId)} className={buttonVariants({ variant: 'brand-link', size: 'md' })}>
      {t('manageInApp')} <ExternalLink aria-hidden />
    </a>
  );
}
