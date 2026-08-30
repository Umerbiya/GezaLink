'use client';

import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { CircleAlert, Headset, Home, RotateCw, Tag } from 'lucide-react';
import { getMyOffers } from '@Gezalink/api/public/offers';
import type { MyOffer, OffersCursor } from '@Gezalink/api/public/offers-core';
import { Link } from '@/i18n/navigation';
import { Button } from '@/components/ui/button';
import { useSessionRecovery } from '@/hooks/use-session-recovery';
import { cn, timeAgo } from '@/lib/utils';
import { myOfferStatusPill, groupThousands } from '@/lib/offer-status';

/**
 * "My offers" list (plan W52, O9) — web parity with mobile `offers/index.tsx`.
 * Keyset ("load more") pagination, cover/title/amount/status-pill/relative-time/
 * advisor row, and distinct error vs empty states (a failed fetch must never read
 * as "no offers yet"). Seeded with a server-fetched first page; further pages load
 * client-side via the `getMyOffers` action.
 */
export function MyOffersList({
  initialItems,
  initialCursor,
  initialError,
}: {
  initialItems: MyOffer[];
  initialCursor: OffersCursor | null;
  initialError: boolean;
}) {
  const t = useTranslations('offers');
  const recoverSession = useSessionRecovery();
  const [items, setItems] = useState<MyOffer[]>(initialItems);
  const [cursor, setCursor] = useState<OffersCursor | null>(initialCursor);
  const [error, setError] = useState(initialError);
  const [loadingMore, setLoadingMore] = useState(false);
  const [retrying, setRetrying] = useState(false);

  const retry = async () => {
    setRetrying(true);
    const res = await getMyOffers();
    // A page rendered before the session expired: sign back in, then reload it.
    if (recoverSession(res, () => void retry())) {
      setRetrying(false);
      return;
    }
    if (res.error || !res.data) {
      setError(true);
    } else {
      setItems(res.data.items);
      setCursor(res.data.nextCursor);
      setError(false);
    }
    setRetrying(false);
  };

  const loadMore = async () => {
    if (loadingMore || !cursor) return;
    setLoadingMore(true);
    const res = await getMyOffers(cursor);
    if (recoverSession(res, () => void loadMore())) {
      setLoadingMore(false);
      return;
    }
    if (res.data) {
      setItems((prev) => [...prev, ...res.data!.items]);
      setCursor(res.data.nextCursor);
    }
    setLoadingMore(false);
  };

  if (error && items.length === 0) {
    return (
      <div className="mt-6 grid place-items-center gap-3 rounded-xl border border-dashed border-border py-16 text-center">
        <span className="grid size-14 place-items-center rounded-full bg-brand-light text-brand">
          <CircleAlert className="size-7" />
        </span>
        <p className="text-lg font-medium">{t('errorTitle')}</p>
        <p className="max-w-sm text-sm text-muted-foreground">{t('errorBody')}</p>
        <Button className="mt-1 gap-2" disabled={retrying} onClick={retry}>
          <RotateCw className="size-4" /> {retrying ? t('retrying') : t('retry')}
        </Button>
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="mt-6 grid place-items-center gap-3 rounded-xl border border-dashed border-border py-16 text-center">
        <span className="grid size-14 place-items-center rounded-full bg-brand-light text-brand">
          <Tag className="size-7" />
        </span>
        <p className="text-lg font-medium">{t('emptyTitle')}</p>
        <p className="max-w-sm text-sm text-muted-foreground">{t('emptyBody')}</p>
        <Link href="/listings" className="mt-1 text-sm font-medium text-primary hover:underline">
          {t('browse')}
        </Link>
      </div>
    );
  }

  return (
    <div className="mt-6 space-y-3">
      {items.map((offer) => {
        const pill = myOfferStatusPill(offer.status);
        const advisor = offer.advisorName?.trim().split(/\s+/)[0];
        return (
          <Link
            key={offer.id}
            href={`/offers/${offer.id}`}
            className="flex gap-3 rounded-xl border border-border p-3 transition-shadow hover:shadow-md"
          >
            {offer.coverUrl ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img
                src={offer.coverUrl}
                alt=""
                className="size-[72px] shrink-0 rounded-lg object-cover"
              />
            ) : (
              <span className="grid size-[72px] shrink-0 place-items-center rounded-lg bg-brand-light text-brand">
                <Home className="size-6" />
              </span>
            )}
            <div className="flex min-w-0 flex-1 flex-col justify-between py-0.5">
              <p className="truncate text-sm font-semibold">{offer.listingTitle}</p>
              <p className="text-sm font-bold text-brand">
                {t('amountEtb', { amount: groupThousands(offer.currentAmount) })}
              </p>
              <div className="flex items-center gap-2">
                <span className={cn('rounded-full px-2.5 py-0.5 text-xs font-semibold', pill.className)}>
                  {t(pill.labelKey)}
                </span>
                <span className="text-xs text-muted-foreground">{timeAgo(offer.updatedAt)}</span>
              </div>
              {advisor && (
                <span className="flex items-center gap-1 text-xs text-brand">
                  <Headset className="size-3" /> {t('advisor', { name: advisor })}
                </span>
              )}
            </div>
          </Link>
        );
      })}

      {cursor && (
        <div className="pt-2 text-center">
          <Button variant="outline" disabled={loadingMore} onClick={loadMore}>
            {loadingMore ? t('loading') : t('loadMore')}
          </Button>
        </div>
      )}
    </div>
  );
}
