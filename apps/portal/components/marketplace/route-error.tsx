'use client';

import { useEffect } from 'react';
import { useTranslations } from 'next-intl';
import { AlertTriangle, RotateCw } from 'lucide-react';
import * as Sentry from '@sentry/nextjs';
import { EmptyState, PageContainer } from '@/components/marketplace/page-shell';
import { Button, buttonVariants } from '@/components/ui/button';
import { Link } from '@/i18n/navigation';

/**
 * Shared body for every `(public)` `error.tsx`. Reports to Sentry and offers a
 * retry that calls Next 16's `unstable_retry()`, which re-fetches and re-renders
 * the failed segment. (`reset()` only clears the boundary and re-renders the
 * client tree, so a failed server fetch would just fail again from cache.)
 */
export function RouteError({
  error,
  retry,
  titleKey = 'globalError',
}: {
  error: Error & { digest?: string };
  retry: () => void;
  /** A key in the `errors` namespace. */
  titleKey?: 'globalError' | 'listingsErrorTitle' | 'discountsErrorTitle' | 'notificationsErrorTitle';
}) {
  const t = useTranslations('errors');

  useEffect(() => {
    Sentry.captureException(error);
  }, [error]);

  return (
    <PageContainer className="py-10 sm:py-14">
      <div role="alert">
        <EmptyState
          icon={AlertTriangle}
          tone="danger"
          as="h1"
          title={t(titleKey)}
          body={t('genericErrorBody')}
          action={
            <>
              <Button type="button" onClick={retry} size="md" shape="pill">
                <RotateCw /> {t('retry')}
              </Button>
              <Link href="/" className={buttonVariants({ variant: 'outline', size: 'md', shape: 'pill' })}>
                {t('goHome')}
              </Link>
            </>
          }
        />
      </div>
    </PageContainer>
  );
}
