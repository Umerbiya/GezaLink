'use client';

import { useEffect, useRef } from 'react';
import type { ListingEventSource } from '@Gezalink/core-sdk/contact';
import { flushListingEvents, trackImpression, trackView } from '@/lib/listing-events';

/**
 * Renders nothing. Dropped into the listing card: when the card (its parent element) is at least half on screen, one impression is queued
 * (S5.4). Cards in a rail the visitor never scrolls to are never counted.
 */
export function ImpressionMark({ listingId, source = 'organic' }: { listingId: string; source?: ListingEventSource }) {
  const ref = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const card = ref.current?.parentElement;
    if (!card || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(
      ([entry]) => {
        if (entry?.isIntersecting) {
          trackImpression(listingId, source);
          io.disconnect();
        }
      },
      { threshold: 0.5 },
    );
    io.observe(card);
    return () => io.disconnect();
  }, [listingId, source]);

  return <span ref={ref} hidden aria-hidden="true" />;
}

/** Renders nothing. On the listing detail page: one view when it opens, and a flush when the visitor leaves. */
export function ListingViewBeacon({ listingId }: { listingId: string }) {
  useEffect(() => {
    trackView(listingId);
    const onHide = () => {
      if (document.visibilityState === 'hidden') flushListingEvents();
    };
    document.addEventListener('visibilitychange', onHide);
    return () => document.removeEventListener('visibilitychange', onHide);
  }, [listingId]);
  return null;
}
