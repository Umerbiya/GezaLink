'use client';

import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import { MapPin } from 'lucide-react';
import { MapLoading } from '@/components/marketplace/map-loading';
import { Button } from '@/components/ui/button';

const View = dynamic(() => import('@/components/listing-wizard/pin-picker-view'), { ssr: false, loading: () => <MapLoading /> });

export function PinPicker({
  lat,
  lng,
  onChange,
  onClear,
}: {
  lat: number | null;
  lng: number | null;
  onChange: (lat: number, lng: number) => void;
  onClear: () => void;
}) {
  const t = useTranslations('wizard.map');
  return (
    <div>
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium">{t('label')} <span className="font-normal text-muted-foreground">({t('optional')})</span></p>
        {lat !== null && (
          <Button type="button" variant="ghost" size="sm" onClick={onClear}>{t('clear')}</Button>
        )}
      </div>
      <div className="mt-2 h-72 overflow-hidden rounded-xl border border-border bg-muted">
        <View lat={lat} lng={lng} onChange={onChange} />
      </div>
      <p className="mt-2 flex items-start gap-1.5 text-xs text-muted-foreground">
        <MapPin className="mt-0.5 size-3.5 shrink-0 text-brand-text" aria-hidden />
        {lat !== null ? t('approx') : t('hint')}
      </p>
    </div>
  );
}
