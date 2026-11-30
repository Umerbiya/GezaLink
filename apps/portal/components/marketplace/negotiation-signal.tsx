'use client';

import { useEffect, useState } from 'react';
import { useTranslations } from 'next-intl';
import { Handshake } from 'lucide-react';
import { getActiveOfferCounts } from '@Gezalink/api/public/offers';

/**
 * "N people negotiating right now" social-proof signal (plan W51, O8). Mirrors the
 * mobile `listing/[id].tsx` block: only rendered for negotiable listings, and only
 * when there is at least one live offer. Fetched client-side so the ISR-cached
 * detail page stays static while the count stays fresh (no PII — a safe aggregate).
 */
export function NegotiationSignal({ listingId }: { listingId: string }) {
  const t = useTranslations('offers');
  const [count, setCount] = useState<number | null>(null);

  useEffect(() => {
    let active = true;
    getActiveOfferCounts([listingId])
      .then((counts) => {
        if (active) setCount(counts[listingId] ?? 0);
      })
      .catch(() => {
        /* social proof is non-critical — silently show nothing */
      });
    return () => {
      active = false;
    };
  }, [listingId]);

  if (!count || count <= 0) return null;

  return (
    <p className="mt-2 flex items-center gap-1.5 text-sm font-semibold text-brand-text">
      <Handshake className="size-4 shrink-0" />
      {t('negotiating', { count })}
    </p>
  );
}
