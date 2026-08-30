'use client';

import { useTranslations } from 'next-intl';

import { useState } from 'react';
import { Flag, Check } from 'lucide-react';

/**
 * Low-emphasis "Report listing" control.
 *
 * NOTE (needs backend): there is no report endpoint yet. This records intent
 * locally and confirms; wire it to a server action + a moderation queue
 * (e.g. a `ListingReport` row) before relying on it.
 */
export function ReportListing({ listingId }: { listingId: string }) {
  const t = useTranslations('common');
  const [sent, setSent] = useState(false);

  if (sent) {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs text-muted-foreground">
        <Check className="size-3.5 text-primary" /> Thanks — our team will review this listing.
      </span>
    );
  }

  return (
    <button
      type="button"
      onClick={() => {
        // TODO: POST to a reportListing server action ({ listingId, reason }).
        void listingId;
        setSent(true);
      }}
      className="inline-flex items-center gap-1.5 text-xs text-muted-foreground transition-colors hover:text-destructive"
    >
      <Flag className="size-3.5" /> {t('reportListing')}
    </button>
  );
}
