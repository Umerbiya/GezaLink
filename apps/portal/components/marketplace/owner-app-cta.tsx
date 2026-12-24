'use client';

import { useTranslations } from 'next-intl';
import { ExternalLink, Smartphone } from 'lucide-react';
import { Link } from '@/i18n/navigation';
import { buttonVariants } from '@/components/ui/button';
import { StoreBadges, configuredStores } from '@/components/marketplace/store-badges';
import { useMobilePlatform } from '@/hooks/use-mobile-device';

/** The app's own entry (marketplace-app `owner/index`). */
export const OWNER_APP_HOME = 'gezalink://owner';

/**
 * The one call to action on the "become an owner" page. Listing happens in the GezaLink app, so
 * this routes the visitor to it:
 *
 * - on a phone: the platform's store page when one is published, otherwise the `gezalink://`
 *   link (it opens the app if it is installed);
 * - on a desktop: a `gezalink://` link does nothing (audit C-35), so show the store badges when
 *   they exist, and otherwise a line saying to open this page on a phone, with a way to ask us.
 *
 * The server HTML is the desktop variant (`useMobilePlatform` is `null` until hydration).
 */
export function OwnerAppCta({ canAskForLink = true }: { canAskForLink?: boolean }) {
  const t = useTranslations('owner');
  const platform = useMobilePlatform();
  const stores = configuredStores();

  if (platform) {
    const store = stores.find((s) => (platform === 'ios' ? s.key === 'appStore' : s.key === 'googlePlay'));
    const href = store?.href ?? OWNER_APP_HOME;
    return (
      <a
        href={href}
        {...(store ? { target: '_blank', rel: 'noopener noreferrer' } : {})}
        className={buttonVariants({ size: 'touch', shape: 'pill', className: 'w-full sm:w-auto' })}
      >
        <Smartphone aria-hidden /> {t('getApp')}
        {store ? <ExternalLink aria-hidden /> : null}
      </a>
    );
  }

  if (stores.length > 0) {
    return (
      <div className="flex flex-col items-center gap-3">
        <p className="text-sm font-semibold text-foreground">{t('getApp')}</p>
        <StoreBadges className="justify-center" />
      </div>
    );
  }

  return (
    <div className="flex flex-col items-center gap-3">
      <p className="max-w-prose text-sm leading-relaxed text-muted-foreground">{t(canAskForLink ? 'desktopHint' : 'desktopHintNoLink')}</p>
      {canAskForLink && (
        <Link href="/company/contact" className={buttonVariants({ size: 'touch', shape: 'pill' })}>
          {t('askForLink')}
        </Link>
      )}
    </div>
  );
}
