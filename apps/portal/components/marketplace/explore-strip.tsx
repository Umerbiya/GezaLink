'use client';

import { useSyncExternalStore } from 'react';
import { useTranslations } from 'next-intl';
import { X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { NextViewingItem, useNextViewing } from '@/components/marketplace/next-viewing-banner';
import { GUEST_KEYS, readGuest, writeGuest } from '@/lib/guest-storage';

const STRIP_ID = 'explore';
/** A dismissed strip comes back after a day: deals and viewings are time-limited, not permanent clutter. */
const DISMISS_MS = 24 * 60 * 60 * 1000;

const listeners = new Set<() => void>();
const subscribe = (cb: () => void) => {
  listeners.add(cb);
  return () => listeners.delete(cb);
};
const isDismissed = () => {
  const at = Date.parse(readGuest<Record<string, string>>(GUEST_KEYS.dismissed, {})[STRIP_ID] ?? '');
  return Number.isFinite(at) && Date.now() - at < DISMISS_MS;
};

/**
 * One dismissible strip for the one thing worth interrupting a search with: a viewing in the next
 * 24 h (the price-drop item is hidden since v2 S1.1). Renders nothing without one. The server render shows the
 * strip; a dismissal read from local storage hides it after hydration.
 */
export function ExploreStrip() {
  const t = useTranslations('listings');
  const viewing = useNextViewing();
  const dismissed = useSyncExternalStore(subscribe, isDismissed, () => false);

  if (dismissed || !viewing) return null;

  const dismiss = () => {
    writeGuest(GUEST_KEYS.dismissed, {
      ...readGuest<Record<string, string>>(GUEST_KEYS.dismissed, {}),
      [STRIP_ID]: new Date().toISOString(),
    });
    listeners.forEach((cb) => cb());
  };

  return (
    <section aria-label={t('exploreStripAria')} className="relative mt-4">
      <div className="grid gap-3 pr-10 sm:grid-cols-2">
        {viewing && <NextViewingItem viewing={viewing.viewing} now={viewing.now} />}
      </div>
      <Button
        type="button"
        variant="ghost"
        size="icon-md"
        shape="pill"
        onClick={dismiss}
        aria-label={t('dismiss')}
        className="absolute top-0 right-0"
      >
        <X aria-hidden />
      </Button>
    </section>
  );
}
