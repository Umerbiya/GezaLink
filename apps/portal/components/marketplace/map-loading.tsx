'use client';

import { useTranslations } from 'next-intl';
import { Loader2 } from 'lucide-react';

/** Placeholder while a Leaflet/MapLibre bundle loads (`next/dynamic` fallback). */
export function MapLoading() {
  const t = useTranslations('map');
  return (
    <div className="grid size-full place-items-center bg-muted text-sm text-muted-foreground" role="status">
      <span className="inline-flex items-center gap-2">
        <Loader2 className="size-4 animate-spin motion-reduce:animate-none" aria-hidden /> {t('loadingMap')}
      </span>
    </div>
  );
}
