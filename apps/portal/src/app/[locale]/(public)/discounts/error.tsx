'use client';

import { RouteError } from '@/components/marketplace/route-error';

export default function DiscountsError({
  error,
  unstable_retry,
}: {
  error: Error & { digest?: string };
  unstable_retry: () => void;
}) {
  return <RouteError error={error} retry={unstable_retry} titleKey="discountsErrorTitle" />;
}
